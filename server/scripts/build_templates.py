#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
多抬头多版式模板构建脚本
================================
将四套业务参考文件（发票 xlsx / 合同 doc(x) / 承诺书 doc(x) / 确认书 docx / 提单 xlsx / 装箱单 docx）
转换为带 {{placeholder}} 的模板源文件，并写入 data/templates/<template_code>/<doc_type>.<ext>。
- 造谊收款-个人模板默认继承造谊公司版式，只替换承诺书/确认书的个人措辞（预留模板）。
- 承诺书、款项性质确认书按四种抬头 + 公司/个人措辞从版式引擎生成，统一加入签字真实性条款。
- 所有模板的实际套填由 server/scripts/fill_templates.py 完成。
"""
import os, re, json, shutil, hashlib, sys
from pathlib import Path
from docx import Document
from docx.shared import Pt, Cm
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml.ns import qn
from docx.oxml import OxmlElement
import openpyxl

ROOT = Path(__file__).resolve().parents[2]
REF_BASE = Path(r"E:\结汇资料\参考数据")
REF_RENDERED = ROOT / "reference-rendered"
OUT = ROOT / "data" / "templates"
SOURCES = ROOT / "data" / "source-samples"
SEED = json.loads((ROOT / "seeds" / "businesses.json").read_text(encoding="utf-8"))
TPL_META = {t["code"]: t for t in SEED["meta"]["templates"]}

TEMPLATE_SOURCE_FOLDER = {
    "zaoyi_company": "1.造谊收款为公司模版",
    "zaoyi_personal": "1.造谊收款为公司模版",  # 继承造谊公司版式（预留）
    "global_personal": "4.环球收款为个人模版",
    "global_company": "4.环球收款为公司模版",
}
SEED_BY_TPL = {
    "zaoyi_company": "leila_2054",
    "zaoyi_personal": "leila_2054",
    "global_personal": "luna_1976",
    "global_company": "jean_2892",
}
DOC_TYPES = ["invoice", "contract", "commitment", "confirmation", "bill_of_lading", "packing_list"]
DOC_LABELS = {
    "invoice": ["PI", "发票"],
    "contract": ["合同"],
    "commitment": ["承诺书"],
    "confirmation": ["款项性质确认书"],
    "bill_of_lading": ["提单"],
    "packing_list": ["装箱单"],
}
PLACEHOLDER_RE = re.compile(r"\{\{([a-zA-Z0-9_]+)\}\}")


def seed_for_template(code):
    return next(b for b in SEED["businesses"] if b["key"] == SEED_BY_TPL[code])


# ---------------------------------------------------------------------------
# DOCX helpers
# ---------------------------------------------------------------------------
def iter_paras(container, _seen_cells=None):
    if _seen_cells is None:
        _seen_cells = []
    for p in container.paragraphs:
        yield p
    for t in container.tables:
        for row in t.rows:
            for cell in row.cells:
                if cell._tc in _seen_cells:
                    continue
                _seen_cells.append(cell._tc)
                yield from iter_paras(cell, _seen_cells)


def all_story_paras(doc):
    seen = []
    for p in iter_paras(doc):
        if p._p in seen:
            continue
        seen.append(p._p)
        yield p
    for sec in doc.sections:
        for part in (sec.header, sec.footer):
            for p in iter_paras(part):
                if p._p in seen:
                    continue
                seen.append(p._p)
                yield p


def normalize_nbsp(doc):
    for p in all_story_paras(doc):
        for r in p.runs:
            if "\xa0" in r.text:
                r.text = r.text.replace("\xa0", " ")


def _replace_once(p, old, new):
    if not old:
        return False
    full = "".join(r.text for r in p.runs)
    idx = full.find(old)
    if idx < 0:
        return False
    end = idx + len(old)
    pos = 0
    started = False
    for r in p.runs:
        t = r.text
        rs, re_ = pos, pos + len(t)
        pos = re_
        if re_ <= idx or rs >= end:
            continue
        if not started:
            ls = idx - rs
            le = min(len(t), end - rs)
            r.text = t[:ls] + new + t[le:]
            started = True
        else:
            le = max(0, min(len(t), end - rs))
            r.text = t[le:]
    return True


def replace_in_para(p, old, new, count=0):
    done = 0
    while True:
        if not _replace_once(p, old, new):
            break
        done += 1
        if count and done >= count:
            break
    return done


def replace_everywhere(doc, old, new, count=0):
    total = 0
    for p in all_story_paras(doc):
        total += replace_in_para(p, old, new, count=0 if not count else max(0, count - total))
        if count and total >= count:
            break
    return total


def para_set(p, old, new):
    for pp in all_story_paras(doc_ref[0]):
        if old in pp.text:
            return replace_in_para(pp, old, new)
    return 0


def set_para_text(p, text, keep_first=True):
    """保留首个 run 的字体格式，将整段替换为 text（支持 \\n 换行）。"""
    if not p.runs:
        p.add_run(text)
        return
    first = p.runs[0]
    first.text = text
    for r in p.runs[1:]:
        r._element.getparent().remove(r._element)


def set_para_by_prefix(doc, prefix, new_text, occurrence=0):
    n = 0
    for p in all_story_paras(doc):
        if p.text.strip().startswith(prefix):
            if n == occurrence:
                set_para_text(p, new_text)
                return True
            n += 1
    return False


def set_cell_text(cell, text):
    for extra in cell.paragraphs[1:]:
        extra._element.getparent().remove(extra._element)
    set_para_text(cell.paragraphs[0], text)


def set_cell_if(doc, row_idx, col_idx, value, table_idx=0):
    """仅在单元格当前文本与 source 不完全一致时也直接覆盖（用于确定性模板注入）。"""
    t = doc.tables[table_idx]
    cell = t.rows[row_idx].cells[col_idx]
    set_cell_text(cell, value)


# ---------------------------------------------------------------------------
# Contract template
# ---------------------------------------------------------------------------
def build_contract(code, src_docx, out_docx):
    seed = seed_for_template(code)
    f = seed["fields"]
    family = TPL_META[code]["collection_entity"]
    doc = Document(str(src_docx))
    normalize_nbsp(doc)

    set_para_by_prefix(doc, "Contract NO", "Contract NO :{{contract_no}}")
    set_para_by_prefix(doc, "Date:", "Date:{{contract_date_slash}}")
    set_para_by_prefix(doc, "Part A (the buyer)", "Part A (the buyer)：{{buyer_name}}")
    set_para_by_prefix(doc, "Part B (the seller)", "Part B (the seller)： {{seller_name_en}}（{{seller_name_cn}}）")

    # 适用法律（中英文）随买方国家联动
    for p in doc.paragraphs:
        t = p.text
        if "本合同在买卖双方自愿基础上" in t and f["country_cn"] in t:
            replace_in_para(p, f["country_cn"], "{{buyer_country_cn}}")
        if "This contact is based on" in t:
            for cand in (f["country_en"], f["country_en"].capitalize()):
                if cand and cand in t:
                    replace_in_para(p, cand, "{{buyer_country_en}}")
                    break

    if family == "global":
        set_para_by_prefix(doc, "Account Name", "Account Name：{{account_name}}")
        set_para_by_prefix(doc, "Account:", "Account: {{contract_account_no}}")
        set_para_by_prefix(doc, "Bank Name", "Bank Name：{{bank_name}}")
        set_para_by_prefix(doc, "Bank address", "Bank address : {{bank_address}}")
        set_para_by_prefix(doc, "Swiftcode", "Swiftcode ：{{swift_code}}")
        set_para_by_prefix(doc, "CNAPS", "CNAPS :{{cnaps}}")
        set_para_by_prefix(doc, "Post code", "Post code: {{postcode}}")
    else:
        set_para_by_prefix(doc, "Company Name", "Company Name: {{seller_name_en}}")
        set_para_by_prefix(doc, "Account:", "Account: {{contract_account_no}}")
        set_para_by_prefix(doc, "Bank Name", "Bank Name：{{bank_name}}")
        # 原始造谊合同把银行地址与 swiftcode 写在同一段
        for p in doc.paragraphs:
            if p.text.strip().startswith("Bankaddress"):
                set_para_text(p, "Bankaddress:{{bank_address}} swiftcode：{{swift_code}}")
                break
        set_para_by_prefix(doc, "CNAPS", "CNAPS:{{cnaps}}")

    # 落款
    for p in doc.paragraphs:
        s = p.text.strip()
        if s.startswith("Part A:") or s.startswith("Part A："):
            set_para_text(p, "Part A: {{buyer_name}}")
        elif s.startswith("Part B:") or s.startswith("Part B："):
            set_para_text(p, "Part B：{{seller_name_en}}")
        elif s.startswith("Time:"):
            set_para_text(p, "Time:{{contract_date_dot}}\tTime:{{contract_date_dot}}")

    # 合同明细表
    t = doc.tables[0]
    for row in t.rows:
        cells = row.cells
        txt = [c.text.strip() for c in cells]
        if len(cells) >= 6 and txt[2].startswith("N/A") and txt[3].startswith("N/A") and any(ch.isdigit() for ch in txt[4]):
            set_cell_text(cells[0], "{{goods_description}}")
            set_cell_text(cells[4], "{{contract_total}}")
            set_cell_text(cells[5], "{{destination_label}}")
        if len(cells) >= 6 and txt[0].startswith("Total USD"):
            set_cell_text(cells[4], "{{contract_total}}")

    doc.save(str(out_docx))


# ---------------------------------------------------------------------------
# Invoice template (xlsx)
# ---------------------------------------------------------------------------
def source_xlsx(folder, doc_type):
    for f in (REF_BASE / folder).glob("*.xlsx"):
        if any(k in f.name.upper() for k in [k.upper() for k in DOC_LABELS[doc_type]]):
            return f
    raise FileNotFoundError(f"{folder} {doc_type}")


def build_invoice(code, src_xlsx, out_xlsx):
    family = TPL_META[code]["collection_entity"]
    wb = openpyxl.load_workbook(str(src_xlsx))
    ws = wb["发票"] if "发票" in wb.sheetnames else wb.worksheets[0]
    if family == "global":
        ws["F2"] = " INVOICE NO:{{invoice_no}}"
        ws["F3"] = "INVOICE DATE: {{invoice_date_slash}}"
        ws["A5"] = "COMPANY：{{seller_name_en}}"
        ws["F5"] = "COMPANY:{{buyer_name}}"
        ws["A6"] = "ADD:{{seller_address}}"
        ws["F6"] = "ADD:{{buyer_address}}"
        ws["A7"] = "ATTN:{{sales_name_en}}"
        ws["F7"] = "ATTN:{{buyer_contact}}"
        ws["A8"] = "TEL:{{sales_phone}}"
        ws["F8"] = "Tel:{{buyer_phone}}"
        ws["A12"] = ("Account Name：{{invoice_account_name}}\n"
                     "Account Number：{{invoice_account_no}}\n"
                     "Bank Name：{{invoice_bank_name}}\n"
                     "Bank Address：{{invoice_bank_address}}")
    else:
        ws["F2"] = " INVOICE NO:{{invoice_no}}"
        ws["F3"] = "INVOICE DATE:{{invoice_date_slash}}"
        ws["A5"] = "COMPANY：{{seller_name_en}}"
        ws["F5"] = "COMPANY：{{buyer_name}}"
        ws["A6"] = "ADD: {{seller_address}}"
        ws["F6"] = "ADD:{{buyer_address}}"
        ws["A7"] = "ATTN: {{sales_name_en}}"
        ws["F7"] = "ATTN:{{buyer_contact}}"
        ws["A8"] = "TEL:{{sales_phone}}"
        ws["F8"] = "TEL:{{buyer_phone}}"
        ws["A12"] = ("Company name：{{invoice_account_name}}\n"
                     "Account：{{invoice_account_no}}\n"
                     "swiftcode：{{invoice_swift}}\n"
                     "Bank name：{{invoice_bank_name}}\n"
                     "Bank address：{{invoice_bank_address}}")
    ws["A10"] = "{{package_qty}}"
    ws["B10"] = "{{goods_description}}"
    ws["E10"] = "{{currency}}"
    ws["I10"] = "{{invoice_amount}}"
    ws["I11"] = "{{invoice_amount}}"
    ws["A9"] = "NUMBER OF PACKAGES"
    # 保证 A12 账户信息完整显示（原文件中行高不足/未合并导致银行信息被裁剪），并让签章行进入打印区域
    merged_a12 = any(str(m) == "A12:I12" for m in ws.merged_cells.ranges)
    if not merged_a12:
        try: ws.merge_cells("A12:I12")
        except Exception: pass
    ws.row_dimensions[6].height = max(ws.row_dimensions[6].height or 0, 64)
    ws.row_dimensions[12].height = max(ws.row_dimensions[12].height or 0, 88)
    ws.row_dimensions[14].height = max(ws.row_dimensions[14].height or 0, 28)
    ws.print_area = f"'{ws.title}'!$A$1:$I$14"
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 1
    wb.save(str(out_xlsx))


# ---------------------------------------------------------------------------
# Bill of lading template (xlsx)
# ---------------------------------------------------------------------------
def build_bl(code, src_xlsx, out_xlsx):
    family = TPL_META[code]["collection_entity"]
    wb = openpyxl.load_workbook(str(src_xlsx))
    ws = wb.worksheets[0]
    if family == "global":
        ws["A1"] = ("SHIPPER                                                                                                                               "
                    "BILL OF LADING NO.:{{bl_no}}\n{{seller_name_en}}\n ")
    else:
        ws["A1"] = ("SHIPPER  \n{{seller_name_en}}                                                                                               "
                    "BILL OF LADING NO.:{{bl_no}}")
    ws["A2"] = "CONSIGNEE\n{{buyer_name}}\n{{buyer_address}}\n{{buyer_phone}}"
    ws["A3"] = ("\nNOTIFY\nSAME AS CONSIGNEE\n* Pre-carriage by                     * Place of receipt\n"
                "{{vessel_voyage}}            {{pol}}\n\n"
                "* Port of discharge                 * Final destination (if on-carriage)\n"
                "  {{pod}}               {{bl_final_destination}}\n\n"
                "                         ")
    a5 = ws["A5"].value or ""
    # 先替换货描/重量/体积/件数/唛头（只替换第一个匹配，避免误伤其它数字）
    seed = seed_for_template(code)
    f = seed["fields"]
    compact = lambda s: re.sub(r"\s+", "", s or "")
    replacements = [
        (f["marks"], "{{marks}}"),
        (compact(f["package_qty"]), "{{bl_package_qty}}"),
        (f["goods_description"], "{{goods_description}}"),
        (compact(f["gross_weight"]), "{{bl_gross_weight}}"),
        (compact(f["volume"]), "{{bl_volume}}"),
    ]
    for old, new in replacements:
        if old and old in a5:
            a5 = a5.replace(old, new, 1)
    a5 = re.sub(r"(Shipped on Board the Vessel Date )\d{4}-\d{2}-\d{2}", r"\1{{shipment_date}}", a5)
    a5 = re.sub(r"(Place and Date of Issue )\d{4}-\d{2}-\d{2}", r"\1{{bill_issue_date}}", a5)
    # 如果没有匹配到日期（极少数模板），兜底替换源日期字符串
    for token, val in (("{{shipment_date}}", f["shipment_date"]), ("{{bill_issue_date}}", f["bill_issue_date"])):
        if token not in a5 and val:
            a5 = a5.replace(val, token)
    ws["A5"] = a5
    wb.save(str(out_xlsx))


# ---------------------------------------------------------------------------
# Packing list template (docx)
# ---------------------------------------------------------------------------
def build_packing_list(code, src_docx, out_docx):
    doc = Document(str(src_docx))
    normalize_nbsp(doc)
    t = doc.tables[0]
    rows = t.rows
    set_cell_text(rows[1].cells[0], "{{seller_name_en}}\n{{seller_address}}\n{{seller_phone}}")
    set_cell_text(rows[3].cells[0], "{{buyer_name}}\n{{buyer_address}}\n{{buyer_phone}}")
    set_cell_text(rows[5].cells[6], "{{packing_date_slash}}")
    set_cell_text(rows[6].cells[6], "{{invoice_no}}")
    set_cell_text(rows[7].cells[6], "{{invoice_date_slash}}")
    set_cell_text(rows[8].cells[6], "{{bl_no}}")
    set_cell_text(rows[9].cells[1], "{{packing_pol}}")
    set_cell_text(rows[9].cells[5], "{{packing_pod_upper}}")
    # 货物行 (11) 与合计行 (12)
    for r_idx in (11, 12):
        cells = rows[r_idx].cells
        set_cell_text(cells[0], "{{marks}}" if r_idx == 11 else "Total amount:")
        if r_idx == 11:
            set_cell_text(cells[1], "{{goods_description}}")
        set_cell_text(cells[4], "{{packing_package_qty}}")
        set_cell_text(cells[5], "{{packing_gross_weight}}")
        set_cell_text(cells[6], "{{packing_net_weight}}")
        set_cell_text(cells[7], "{{packing_volume}}")
        # 部分源模板 G.W 列较窄（1.65cm）；收紧左右内边距并缩小字号，避免 "4470KGS"/"91.15KGS" 被折成两行
        tcPr = cells[5]._tc.get_or_add_tcPr()
        tcMar = tcPr.find(qn("w:tcMar"))
        if tcMar is None:
            tcMar = OxmlElement("w:tcMar")
            tcPr.append(tcMar)
        for side in ("left", "right"):
            el = OxmlElement(f"w:{side}")
            el.set(qn("w:w"), "18")
            el.set(qn("w:type"), "dxa")
            tcMar.append(el)
        for p in cells[5].paragraphs:
            for r in p.runs:
                r.font.size = Pt(8)
                r.font.name = "Times New Roman"
    doc.save(str(out_docx))


# ---------------------------------------------------------------------------
# Commitment & Confirmation (generated with a consistent, editable letter layout)
# ---------------------------------------------------------------------------
def _style_runs(p, size=12, bold=False, cn_font="宋体"):
    for r in p.runs:
        r.font.name = "Times New Roman"
        r.font.size = Pt(size)
        r.bold = bold
        r._element.rPr.rFonts.set(qn("w:eastAsia"), cn_font)


def build_letter(code, doc_type, out_docx):
    meta = TPL_META[code]
    wording = meta["wording"]
    doc = Document()
    sec = doc.sections[0]
    sec.page_width, sec.page_height = Cm(21.0), Cm(29.7)
    sec.top_margin, sec.bottom_margin = Cm(2.35), Cm(2.2)
    sec.left_margin, sec.right_margin = Cm(2.65), Cm(2.65)

    normal = doc.styles["Normal"]
    normal.font.name = "Times New Roman"
    normal.font.size = Pt(12)
    normal._element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")

    def title(text):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.CENTER
        p.paragraph_format.space_after = Pt(20)
        r = p.add_run(text)
        r.bold = True
        r.font.name = "Times New Roman"; r.font.size = Pt(20)
        r._element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")

    def body(text, indent=True, after=8, spacing=1.65):
        p = doc.add_paragraph()
        pf = p.paragraph_format
        pf.space_after = Pt(after)
        pf.line_spacing = spacing
        if indent:
            pf.first_line_indent = Pt(24)
        r = p.add_run(text)
        r.font.name = "Times New Roman"; r.font.size = Pt(12)
        r._element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")
        return p

    def sign(text):
        p = doc.add_paragraph()
        p.alignment = WD_ALIGN_PARAGRAPH.RIGHT
        p.paragraph_format.space_after = Pt(6)
        p.paragraph_format.right_indent = Pt(12)
        r = p.add_run(text)
        r.font.name = "Times New Roman"; r.font.size = Pt(12)
        r._element.rPr.rFonts.set(qn("w:eastAsia"), "宋体")

    if doc_type == "commitment":
        title("承诺书")
        body("{{seller_name_cn}}收到{{buyer_name}}于{{payment_date_cn}}付的一笔款项{{received_currency_amount}}，是一笔货物出口海运运输款项。")
        if wording == "company":
            body("因付款公司没有公章，特由该公司负责人{{responsible_person}}签字，签字后该合同具有法律效力。我司保证此笔交易的真实性。")
            body("该公司负责人{{responsible_person}}已签字确认上述款项及交易真实，签字与公司公章具有同等法律效力，我司已核验其身份及授权，如后续因此笔交易产生任何纠纷，皆由我司及业务员{{sales_name}}（身份证号码{{sales_id_no}}）共同承担。")
        else:
            body("由付款人{{responsible_person}}签字确认该笔款项及交易真实。我司保证此笔交易的真实性。")
            body("付款人{{responsible_person}}已签字确认上述款项及交易真实，签字与公司公章具有同等法律效力，我司已核验其身份及授权，如后续因此笔交易产生任何纠纷，皆由我司及业务员{{sales_name}}（身份证号码{{sales_id_no}}）共同承担。")
        body("如后续因此笔交易而给{{commitment_recipient}}带来的任何纠纷，亦由我司及业务员{{sales_name}}（身份证号码{{sales_id_no}}）共同承担。谢谢！")
        for _ in range(3):
            body("", indent=False, after=0)
        sign("{{seller_name_cn}}")
        sign("{{issue_date_cn}}")
    else:
        title("款项性质确认书")
        body("{{confirm_recipient}}：", indent=False, after=4)
        if wording == "company":
            body("本公司于 {{payment_date_ymd_cn}} 收到下列款项：")
        else:
            body("本人于 {{payment_date_ymd_cn}} 收到下列款项：")
        body("币种/金额：{{received_currency_amount}}", indent=False, after=4)
        body("汇款人：{{payer_name}}", indent=False, after=4)
        if wording == "company":
            body("该笔款项{{received_currency_amount}}，是一笔货物出口海运运输款项。货物从中国运输到{{country_cn}}。我司与{{confirmation_counterparty}}签订了合同及开了形式发票金额为{{confirmation_invoice_amount}}。此交易成本费用 元，付了运输代理费共计 元。")
            body("本公司（本人）确认该笔款项为出口海运费，并确认：")
        else:
            body("该笔款项{{received_currency_amount}}，是一笔货物出口海运运输款项。货物从中国运输到{{country_cn}}。本人与{{confirmation_counterparty}}签订了合同及开了形式发票金额为{{confirmation_invoice_amount}}。此交易成本费用 元，付了运输代理费共计 元。")
            body("本人确认该笔款项为出口海运费，并确认：")
        body("{{check_yes}}该笔资金与本公司经营情况一致", indent=False, after=4)
        body("{{check_no}}该笔资金与本公司经营情况不一致，具体说明如下：{{confirmation_note}}", indent=False, after=10)
        for _ in range(4):
            body("", indent=False, after=0)
        sign("{{seller_name_cn}}")
        sign("{{issue_date_cn}}")
    doc.save(str(out_docx))


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------
def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def find_rendered(folder, doc_type):
    """在 WPS 转出的 reference-rendered/{source}/ 里找对应的 docx 源。"""
    d = REF_RENDERED / folder
    if not d.exists():
        return None
    cands = []
    for f in d.glob("*.docx"):
        if any(k in f.name for k in DOC_LABELS[doc_type]):
            cands.append(f)
    if not cands:
        return None
    # 优先含金额的稳定顺序
    cands.sort(key=lambda p: p.name)
    return cands[0]


def main():
    if not REF_RENDERED.exists():
        raise SystemExit("找不到 reference-rendered，请先由转换脚本生成参考文件 PDF/DOCX")
    OUT.mkdir(parents=True, exist_ok=True)
    SOURCES.mkdir(parents=True, exist_ok=True)
    manifest = []

    for code, folder in TEMPLATE_SOURCE_FOLDER.items():
        meta = TPL_META[code]
        tdir = OUT / code
        if tdir.exists():
            shutil.rmtree(tdir)
        tdir.mkdir(parents=True)
        sdir = SOURCES / code
        if sdir.exists():
            shutil.rmtree(sdir)
        sdir.mkdir(parents=True)

        # 复制原始源文件（作为 template_files.source_file_path 的可移植副本）
        for raw in sorted((REF_BASE / folder).iterdir()):
            if raw.is_file():
                shutil.copy2(raw, sdir / raw.name)

        for doc_type in DOC_TYPES:
            raw_matches = [f for f in (REF_BASE / folder).iterdir()
                           if f.is_file() and any(k in f.name for k in DOC_LABELS[doc_type])]
            raw_src = raw_matches[0] if raw_matches else None
            source_name = raw_src.name if raw_src else f"{doc_type}_generated_by_engine"
            source_rel = f"data/source-samples/{code}/{source_name}" if raw_src else ""
            # 造谊个人模板整体为预留模板：六份单证全部继承造谊公司版式，仅承诺书/确认书切换个人措辞与落款
            inherited = 1 if code == "zaoyi_personal" else 0
            actual_code = code

            if doc_type in ("invoice", "contract", "bill_of_lading", "packing_list"):
                # 预留的造谊个人模板继承造谊公司版式
                actual_code = "zaoyi_company" if code == "zaoyi_personal" else code
                actual_folder = TEMPLATE_SOURCE_FOLDER[actual_code]
                ext = ".xlsx" if doc_type in ("invoice", "bill_of_lading") else ".docx"
                out_file = tdir / f"{doc_type}{ext}"
                if doc_type == "invoice":
                    build_invoice(actual_code, source_xlsx(actual_folder, doc_type), out_file)
                elif doc_type == "bill_of_lading":
                    build_bl(actual_code, source_xlsx(actual_folder, doc_type), out_file)
                elif doc_type == "contract":
                    build_contract(actual_code, find_rendered(actual_code, doc_type), out_file)
                else:
                    build_packing_list(actual_code, find_rendered(actual_code, doc_type), out_file)
            else:
                out_file = tdir / f"{doc_type}.docx"
                build_letter(code, doc_type, out_file)

            # 提取占位符
            placeholders = set()
            if out_file.suffix == ".docx":
                d = Document(str(out_file))
                for p in all_story_paras(d):
                    placeholders.update(PLACEHOLDER_RE.findall(p.text))
            else:
                wb = openpyxl.load_workbook(str(out_file), data_only=False)
                for ws in wb.worksheets:
                    for row in ws.iter_rows():
                        for c in row:
                            if isinstance(c.value, str):
                                placeholders.update(PLACEHOLDER_RE.findall(c.value))
            manifest.append({
                "finance_template": code,
                "doc_type": doc_type,
                "file": f"data/templates/{code}/{out_file.name}",
                "format": out_file.suffix.lstrip("."),
                "source_file_name": source_name,
                "source_file_path": source_rel,
                "layout_version": "1.0" + ("-inherited" if inherited else ""),
                "is_active": 1,
                "is_reserved": int(meta.get("is_reserved", 0)),
                "is_inherited": inherited,
                "wording": meta["wording"],
                "placeholder_map": sorted(placeholders),
                "sha256": sha256(out_file),
            })
            print(f"  built {code}/{out_file.name}: {len(placeholders)} placeholders")

    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
    print("Manifest ->", OUT / "manifest.json")


if __name__ == "__main__":
    main()
