#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Independent output verification against the four reference archives.

Reads the generated QA files (Office Open XML) and checks:
  * every invoice/contract/commitment/confirmation/BL/packing list renders
    with the expected fields and the correct seller / account / recipient;
  * no placeholder, no mojibake / replacement character, no wrong-company title;
  * template accounts are consistent with the reference archives;
  * the known wrong account name in the global invoice reference is corrected;
  * the Excel template has the four work sheets, four receipt titles and 40 columns.
"""
from __future__ import annotations

import json
import re
import sys
import warnings
from pathlib import Path
from zipfile import ZipFile

warnings.filterwarnings("ignore")

import openpyxl
from docx import Document

ROOT = Path(__file__).resolve().parents[1]
CFG = json.loads((ROOT / "shared/config.json").read_text(encoding="utf-8"))
FAMILIES = CFG["families"]
TEMPLATES = CFG["templates"]
REF_ROOT = Path(r"E:\结汇资料\参考数据")
PROJECT_OLD = ROOT.parent / "settlement-docs"
RENDERED = PROJECT_OLD / "reference-rendered"
DOC_CODES = ["invoice", "contract", "commitment", "confirmation", "bill_of_lading", "packing_list"]
FILE_LABELS = {
    "invoice": "形式发票PI", "contract": "销售合同", "commitment": "承诺书",
    "confirmation": "款项性质确认书", "bill_of_lading": "提单", "packing_list": "装箱单",
}
REF_FOLDERS = {
    "zaoyi_company": "1.造谊收款为公司模版",
    "zaoyi_personal": "2.造谊收款为个人模版",
    "global_personal": "4.环球收款为个人模版",
    "global_company": "4.环球收款为公司模版",
}
MOJIBAKE = ["锟斤拷", "Ã", "â€", "ï¿½", "\ufffd"]

errors: list[str] = []
checks = 0


def check(cond: bool, message: str) -> None:
    global checks
    checks += 1
    if not cond:
        errors.append(message)
        print("FAIL:", message)


def text_xlsx(path: Path) -> str:
    wb = openpyxl.load_workbook(path, data_only=True)
    out = []
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if c.value is not None:
                    out.append(str(c.value))
    return "\n".join(out)


def text_docx(path: Path) -> str:
    doc = Document(str(path))
    out = [p.text for p in doc.paragraphs]
    for t in doc.tables:
        for row in t.rows:
            for cell in row.cells:
                out.extend(p.text for p in cell.paragraphs)
    for sec in doc.sections:
        for part in (sec.header, sec.footer):
            out.extend(p.text for p in part.paragraphs)
    return "\n".join(out)


def text_of(path: Path) -> str:
    return text_xlsx(path) if path.suffix.lower() == ".xlsx" else text_docx(path)


def clean(s: str) -> str:
    return re.sub(r"\s+", " ", s or "").strip()


def contains(hay: str, needle: str, label: str) -> None:
    check(clean(needle).lower() in clean(hay).lower(), f"{label}: missing“{needle}”")


def not_contains(hay: str, needle: str, label: str) -> None:
    check(clean(needle).lower() not in clean(hay).lower(), f"{label}: 不应出现“{needle}”")


# ---------------------------------------------------------------------------
# 1. Reference-archive title/account self-check
# ---------------------------------------------------------------------------
def reference_text(template_code: str) -> str:
    folder = REF_FOLDERS[template_code]
    base = REF_ROOT / folder
    parts = []
    for f in sorted(base.iterdir()):
        if f.suffix.lower() == ".xlsx":
            parts.append(text_xlsx(f))
        elif f.suffix.lower() == ".docx":
            parts.append(text_docx(f))
        elif f.suffix.lower() == ".doc":
            # .doc files were converted to .docx under reference-rendered/
            rendered_dir = RENDERED / template_code
            stems = [x.name for x in rendered_dir.glob("*.docx")] if rendered_dir.exists() else []
            stem_keys = [k for k in ("合同", "承诺书") if k in f.name]
            cand = next((rendered_dir / x for x in stems if any(k in x for k in stem_keys)), None)
            if cand and cand.exists():
                parts.append(text_docx(cand))
    return "\n".join(parts)


def verify_reference(template_code: str) -> None:
    fam = FAMILIES[next(t["family"] for t in TEMPLATES if t["code"] == template_code)]
    txt = reference_text(template_code)
    check(len(txt) > 500, f"reference text missing for {template_code}")
    contains(txt, fam["seller_name_cn"], f"reference {template_code} seller_cn")
    contains(txt, fam["seller_name_en"], f"reference {template_code} seller_en")
    contains(txt, fam["contract_account"], f"reference {template_code} contract_account")
    contains(txt, fam["invoice_account"], f"reference {template_code} invoice_account")
    contains(txt, fam["confirmation_recipient"], f"reference {template_code} confirmation recipient")
    contains(txt, fam["commitment_recipient"], f"reference {template_code} commitment recipient")
    if template_code.startswith("zaoyi"):
        not_contains(txt, "Global Walker", f"reference {template_code} wrong seller")
    print(f"reference {template_code}: title/accounts OK")


for t in TEMPLATES:
    verify_reference(t["code"])

# The 2892 reference invoice has a wrong account name; the generated docs must fix it.
ref_global_invoice = REF_ROOT / REF_FOLDERS["global_company"] / "2892USD 发票.xlsx"
ref_global_text = text_xlsx(ref_global_invoice)
check("CHANGSHA ZAOYI" in ref_global_text, "expected to detect the known wrong account name in reference 2892 invoice")
print("reference self-check: known 2892 invoice account-name typo detected (will be corrected in generated docs)")

# ---------------------------------------------------------------------------
# 2. Generated document verification
# ---------------------------------------------------------------------------
samples = json.loads((ROOT / "shared/samples.json").read_text(encoding="utf-8"))
batch_samples = json.loads((ROOT / "qa-input/batch-9.json").read_text(encoding="utf-8"))


def find_docs(base: Path) -> list[Path]:
    return [p for p in base.rglob("*") if p.suffix.lower() in (".docx", ".xlsx")]


def verify_order(sample: dict, base: Path, label: str) -> None:
    contract = sample["contract_no"]
    tpl = next(t for t in TEMPLATES if t["name"] == sample["finance_template"])
    fam = FAMILIES[tpl["family"]]
    paths = {p for p in find_docs(base) if p.name.startswith(contract + "_")}
    check(len(paths) == 6, f"{label}/{contract}: expected 6 docs, got {len(paths)}")
    docs = {}
    for code in DOC_CODES:
        hit = [p for p in paths if f"_{FILE_LABELS[code]}_" in p.name]
        check(len(hit) == 1, f"{label}/{contract}: {code} file count {len(hit)}")
        if hit:
            docs[code] = hit[0]
    info_hit = [p for p in base.rglob("单证信息.txt") if f"单证编号：{contract}" not in p.read_text(encoding="utf-8-sig", errors="replace")]
    info_all = "\n".join(p.read_text(encoding="utf-8-sig", errors="replace") for p in base.rglob("单证信息.txt"))
    check(f"合同号：{contract}" in info_all, f"{label}/{contract}: 单证信息.txt missing")
    contains(info_all, tpl["name"], f"{label}/{contract} info template")
    contains(info_all, fam["seller_name_cn"], f"{label}/{contract} info seller_cn")
    contains(info_all, fam["seller_name_en"], f"{label}/{contract} info seller_en")
    contains(info_all, fam["contract_account"], f"{label}/{contract} info contract account")
    contains(info_all, fam["invoice_account"], f"{label}/{contract} info invoice account")

    is_global = tpl["family"] == "global"
    currency = sample["currency"]
    buyer_is_company = sample["buyer_is_person"] == "公司"
    for code, path in docs.items():
        txt = text_of(path)
        check("{{" not in txt and "}}" not in txt, f"{label}/{contract}/{code}: leftover placeholder")
        for bad in MOJIBAKE:
            check(bad not in txt, f"{label}/{contract}/{code}: mojibake token {bad!r}")
        contains(txt, sample["buyer_name"], f"{label}/{contract}/{code} buyer")
        # The wrong seller must never appear in a generated document.
        # Note: global invoice reference has the typo; our output must not.
        if is_global:
            not_contains(txt, "CHANGSHA ZAOYI", f"{label}/{contract}/{code} wrong ZAOYI title")
            not_contains(txt, "长沙造谊", f"{label}/{contract}/{code} wrong ZAOYI CN title")
        else:
            not_contains(txt, "Global Walker", f"{label}/{contract}/{code} wrong Global Walker title")
            not_contains(txt, "环球沃客", f"{label}/{contract}/{code} wrong Global CN title")
        if code in ("invoice", "contract", "commitment", "confirmation", "bill_of_lading", "packing_list"):
            if code == "invoice":
                contains(txt, fam["seller_name_en"], f"{label}/{contract}/invoice seller_en")
                contains(txt, fam["invoice_account_name"] if "invoice_account_name" in fam else fam["seller_name_en"], f"{label}/{contract}/invoice account name")
                contains(txt, fam["invoice_account"], f"{label}/{contract}/invoice account number")
                contains(txt, fam["invoice_account"], f"{label}/{contract}/invoice account expected")
                contains(txt, sample["invoice_no"], f"{label}/{contract}/invoice no")
                contains(txt, sample["buyer_name"], f"{label}/{contract}/invoice buyer")
                contains(txt, sample["goods_description"], f"{label}/{contract}/invoice goods")
                contains(txt, f"{currency}", f"{label}/{contract}/invoice currency")
                contains(txt, f"({currency})", f"{label}/{contract}/invoice freight currency label")
                not_contains(txt, "Freight Fee\n(USD)" if currency != "USD" else "__no_such_label__", f"{label}/{contract}/invoice hard-coded USD")
            elif code == "contract":
                contains(txt, fam["seller_name_en"], f"{label}/{contract}/contract seller_en")
                contains(txt, fam["seller_name_cn"], f"{label}/{contract}/contract seller_cn")
                contains(txt, fam["contract_account"], f"{label}/{contract}/contract account")
                contains(txt, sample["goods_description"], f"{label}/{contract}/contract goods")
                contains(txt, sample["destination_label"], f"{label}/{contract}/contract destination")
                contains(txt, sample["contract_no"], f"{label}/{contract}/contract no")
            elif code == "commitment":
                contains(txt, fam["seller_name_cn"], f"{label}/{contract}/commitment seller_cn")
                contains(txt, sample["sales_name"], f"{label}/{contract}/commitment sales")
                contains(txt, sample["sales_id_no"], f"{label}/{contract}/commitment sales_id")
                contains(txt, fam["commitment_recipient"], f"{label}/{contract}/commitment recipient")
                contains(txt, f"{currency}{sample['received_amount']}", f"{label}/{contract}/commitment received")
                pay_m = int(sample["payment_date"][5:7])
                pay_d = int(sample["payment_date"][8:10])
                contains(txt, f"{pay_m}月{pay_d}日", f"{label}/{contract}/commitment payment date")
                if buyer_is_company:
                    contains(txt, "没有公章", f"{label}/{contract}/commitment company clause")
                    contains(txt, sample["responsible_person"], f"{label}/{contract}/commitment responsible")
                else:
                    not_contains(txt, "没有公章", f"{label}/{contract}/commitment personal clause")
                contains(txt, "身份证号码", f"{label}/{contract}/commitment ID label")
            elif code == "confirmation":
                contains(txt, fam["seller_name_cn"], f"{label}/{contract}/confirmation seller_cn")
                contains(txt, fam["confirmation_recipient"], f"{label}/{contract}/confirmation recipient")
                contains(txt, sample["payer_name"], f"{label}/{contract}/confirmation payer")
                contains(txt, f"{currency}{sample['received_amount']}", f"{label}/{contract}/confirmation received")
                contains(txt, f"{currency}{sample['business_amount']}", f"{label}/{contract}/confirmation invoice amount")
                contains(txt, sample["country_cn"], f"{label}/{contract}/confirmation country")
                contains(txt, sample["confirmation_counterparty"], f"{label}/{contract}/confirmation counterparty")
                contains(txt, "☑" if sample.get("confirm_check", "一致") == "一致" else "□", f"{label}/{contract}/confirmation check state")
            elif code == "bill_of_lading":
                contains(txt, fam["seller_name_en"], f"{label}/{contract}/BL seller_en")
                contains(txt, sample["bl_no"], f"{label}/{contract}/BL no")
                contains(txt, sample["vessel_voyage"], f"{label}/{contract}/BL vessel")
                contains(txt, sample["pol"], f"{label}/{contract}/BL pol")
                contains(txt, sample["pod"], f"{label}/{contract}/BL pod")
                contains(txt, sample["goods_description"], f"{label}/{contract}/BL goods")
            elif code == "packing_list":
                contains(txt, fam["seller_name_en"], f"{label}/{contract}/packing seller_en")
                contains(txt, sample["buyer_name"], f"{label}/{contract}/packing buyer")
                contains(txt, sample["invoice_no"], f"{label}/{contract}/packing invoice no")
                contains(txt, sample["bl_no"], f"{label}/{contract}/packing bl no")
                contains(txt, sample["goods_description"], f"{label}/{contract}/packing goods")
                contains(txt, sample["pol"].upper(), f"{label}/{contract}/packing pol")


for sample in samples:
    verify_order(sample, ROOT / "qa-output", "four")

for sample in batch_samples:
    verify_order(sample, ROOT / "qa-batch-out", "batch9")

print(f"generated docs checked: 4+9 orders, {checks} assertions so far")

# ---------------------------------------------------------------------------
# 3. Excel template structure
# ---------------------------------------------------------------------------
wb = openpyxl.load_workbook(ROOT / "public/template.xlsx")
check(wb.sheetnames == ["使用说明", "造谊-公司", "造谊-个人", "环球-个人", "环球-公司", "填写选项"], f"sheet names: {wb.sheetnames}")
for t in TEMPLATES:
    ws = wb[t["sheet"]]
    headers = [ws.cell(13, c).value for c in range(1, 41)]
    check(len([h for h in headers if h]) == 40, f"{t['sheet']}: 40 headers")
    check(headers[0] == "收款抬头*", f"{t['sheet']}: first header is 收款抬头")
    check(ws.max_row == 213, f"{t['sheet']}: 200 data rows expected, max_row={ws.max_row}")
    # prefilled title rows all point to this sheet's template
    titles = {ws.cell(r, 1).value for r in range(14, 214)}
    check(titles == {t["name"]}, f"{t['sheet']}: prefilled 收款抬头 wrong: {titles}")
    # data validation / dropdowns exist
    check(len(ws.data_validations.dataValidation) >= 8, f"{t['sheet']}: dropdown validations missing")
# text fields are text-formatted (protect 18-digit IDs)
ws = wb["造谊-公司"]
id_col = next(c for c in range(1, 41) if ws.cell(13, c).value == "业务员身份证号*")
check(ws.cell(14, id_col).number_format == "@", "sales id column must be text format")
print("Excel template structure OK")

if errors:
    print("\nFAILED", len(errors), "of", checks)
    for e in errors[:40]:
        print(" -", e)
    sys.exit(1)
print(f"\nALL CHECKS PASSED ({checks} assertions)")
