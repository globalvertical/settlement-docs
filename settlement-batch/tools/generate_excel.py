#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Generate the tracker-style Excel template and example workbooks.

Layout follows the user's 《美金结汇资料推进（收款一组）.xlsx》 order with the
internal channel-freight estimate column removed on request (A:T columns,
tab-per-month style is replaced by our four receipt-title sheets).  Columns
U:AN are the additional fields that are required to generate the six original
settlement documents, the CNY statement and multi-receipt details.

The same single config (shared/config.json) drives the web parser and this
generator.  No formulas/macros are written; all input is plain cell text.
"""
from __future__ import annotations

import json
from copy import copy
from datetime import datetime
from pathlib import Path

from openpyxl import Workbook, load_workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
DELIVERABLES = ROOT.parent / "deliverables"
CFG = json.loads((ROOT / "shared" / "config.json").read_text(encoding="utf-8"))
SAMPLES = json.loads((ROOT / "shared" / "samples.json").read_text(encoding="utf-8"))
SAMPLES_CNY = json.loads((ROOT / "shared" / "samples-cny.json").read_text(encoding="utf-8"))
FIELDS = CFG["fields"]
FIELD_BY_KEY = {f["key"]: f for f in FIELDS}
EXCEL_COLUMNS = CFG["excel_columns"]
TEMPLATES = CFG["templates"]
FAMILIES = CFG["families"]
COUNTRY_MAP = CFG["country_map"]
CNY_CONFIG = CFG.get("cny_statement", {})
PAYMENT_SHEET = CFG.get("payment_sheet", {})
PAYMENT_COLUMNS = PAYMENT_SHEET.get("columns", [])
NCOLS = len(EXCEL_COLUMNS)
HEADER_ROW = 2
DATA_START = 3
NROWS = 200
END_ROW = DATA_START + NROWS - 1
PAYMENT_NAME = PAYMENT_SHEET.get("name", "收款明细")
WEB_URL = "https://globalvertical.github.io/settlement-docs/batch/"
VERSION = "v1.5 · 2026-12-24"

NAVY = "17324D"
NAVY_2 = "254A6B"
COPPER = "A46B2A"
BROWN = "76573A"
CREAM = "FBF7EF"
CREAM_2 = "F4EBDD"
INK = "22313F"
MUTED = "62707E"
LINE = "D9D0C1"
WHITE = "FFFFFF"
FONT = "Microsoft YaHei"

thin = Side(style="thin", color=LINE)
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
LEFT_TOP = Alignment(horizontal="left", vertical="top", wrap_text=True)

BASE_WIDTHS = {
    "register_date": 12, "sales_name": 12, "contract_no": 19, "buyer_name": 29,
    "buyer_address": 32, "country": 16, "buyer_phone": 17, "received_amount": 16,
    "currency": 9, "payment_date": 16, "responsible_person": 16, "transport_mode": 11,
    "channel_name": 14, "goods_description": 24,
    "package_qty": 13, "gross_weight": 13, "volume": 13, "vessel_voyage": 23,
    "pol": 18, "pod": 18,
}
BASE_HINTS = {
    "register_date": "业务登记日期，选填；不进入单证正文。",
    "sales_name": "同原台账“姓名（业务）”；用于按业务员分组/批量导出。",
    "contract_no": "发票号、提单号留空时自动使用此合同订单号。",
    "buyer_name": "银行水单上的客户付款名称；也是默认买方名称。",
    "buyer_address": "客户付款地址，与合同/发票/提单/装箱单一致。",
    "country": "以银行水单/真实运输地为准，可填 澳大利亚 / Australia / AUS / AU 等；系统自动换算中英文国名和目的地代码。",
    "buyer_phone": "客户电话。",
    "received_amount": "第 1 笔收款金额，银行水单实际入账（不含手续费）；第 2 笔及以后填《收款明细》。手续费另填补充区“手续费（第1笔）”；到账合计由系统汇总。",
    "currency": "人民币收款请填写 CNY（也识别 RMB / 人民币）；系统会额外生成《跨境业务人民币结算收款说明》。",
    "payment_date": "第 1 笔收款日期。第 2 笔及以后填《收款明细》。承诺书/确认书会逐笔列出并写合计。",
    "responsible_person": "客户为公司的，填对方公司负责人；承诺书会使用。留空时自动用客户联系人/客户名称。",
    "transport_mode": "必须填 海运 或 空运。海运生成海运提单 B/L；空运生成 Air Waybill 空运提单（版式不同）。同时决定人民币收款说明的国际收支编码：海运 222011，空运 222021。",
    "channel_name": "物流渠道名称（预报），选填，仅业务跟踪。",
    "goods_description": "货品名称，进入发票、合同、提单、装箱单；请填英文。若含中文，必须在补充区“英文品名”填英文。",
    "package_qty": "即包装数量/单证的件数，建议写 62 CTNS、3 PACKS 这类带单位格式。",
    "gross_weight": "可只填数字（按 kg），系统自动换算为 xxx KGS。",
    "volume": "可只填数字（按 CBM），系统自动换算为 xxx CBM。",
    "vessel_voyage": "海运填船名船次，空运填航班号/日期（如 CZ 3101 / 24DEC）；空运提单带入 Flight/Date。",
    "pol": "装货港口（国内）。",
    "pod": "卸货港口（国外）；最终目的地留空时也使用此值。",
    "finance_template": "每行实际收款抬头；默认已按本工作表模板预填，改选其他模板时按行内抬头生成。",
    "sales_name_en": "留空时自动使用业务员姓名。",
    "sales_phone": "业务员电话。",
    "sales_id_no": "业务员身份证号（文本格式，避免变成科学计数法）。",
    "contract_date": "合同日期。",
    "invoice_date": "发票日期；装箱单日期也引用此日期。",
    "shipment_date": "开船日期/航班日期；进入提单。",
    "bill_issue_date": "提单签发日期；进入提单。",
    "issue_date": "承诺书、款项性质确认书落款日期，也影响 ZIP 命名。",
    "invoice_no": "留空时自动使用合同订单号。",
    "bl_no": "留空时自动使用合同订单号。",
    "buyer_is_person": "公司：承诺书含“负责人签字”条款；个人：不含该条款。",
    "buyer_contact": "用于发票 ATTN；留空时自动使用客户名称。",
    "business_amount": "合同/发票金额（数字），不是实收合计。",
    "bl_final_destination": "提单最终目的地；留空时自动使用卸货港口。",
    "marks": "唛头；留空时 N/M。",
    "net_weight": "装箱单 N.W；可只填数字，系统自动加 KGS。",
    "confirmation_counterparty": "款项性质确认书“我司与…签订了合同”的相对方；留空时用客户名称。",
    "confirm_check": "一致 / 不一致；对应确认书勾选项。",
    "confirmation_note": "确认书勾选为“不一致”时必填。",
    "payer_name": "款项性质确认书中的汇款人；留空时用客户付款名称。",
}
DEPRECATED_DEFAULT_KEYS = ("payment_date", "received_amount")  # handled via payments but still appear as H/J


def fill(color: str) -> PatternFill:
    return PatternFill("solid", fgColor=color)


def font(size=10, bold=False, color=INK, name=FONT):
    return Font(name=name, size=size, bold=bold, color=color)


def put(ws, row, col, value, *, font_obj=None, fill_obj=None, align=None, border=None, number_format=None):
    c = ws.cell(row=row, column=col, value=value)
    if font_obj is not None:
        c.font = font_obj
    if fill_obj is not None:
        c.fill = fill_obj
    if align is not None:
        c.alignment = align
    if border is not None:
        c.border = border
    if number_format:
        c.number_format = number_format
    return c


def section_title(ws, row, text, ncols=7):
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=ncols)
    put(ws, row, 1, text, font_obj=font(12, True, NAVY), fill_obj=fill(CREAM_2), align=Alignment(horizontal="left", vertical="center"), border=BORDER)
    ws.row_dimensions[row].height = 26


def template_by_sheet(sheet: str):
    return next(t for t in TEMPLATES if t["sheet"] == sheet)


def sample_payments(sample: dict):
    if isinstance(sample.get("payments"), list) and sample["payments"]:
        return sample["payments"]
    return [{"date": sample.get("payment_date", ""), "amount": sample.get("received_amount", "")}]


def sample_cell(sample: dict, col: dict):
    key = col["key"]
    field = FIELD_BY_KEY[key]
    payments = sample_payments(sample)
    if key == "received_amount":
        value = payments[0].get("amount", "") if payments else ""
    elif key == "payment_date":
        value = payments[0].get("date", "") if payments else ""
    elif key == "first_payment_fee":
        value = payments[0].get("fee", "") if payments else ""
    else:
        value = sample.get(key, "")
    if value is None or value == "":
        return None
    ftype = field.get("type", "text")
    if ftype == "date":
        if isinstance(value, datetime):
            return value
        try:
            return datetime.strptime(str(value), "%Y-%m-%d")
        except ValueError:
            return value
    if ftype == "number":
        try:
            return float(value)
        except (TypeError, ValueError):
            return value
    return value


# ---------------------------------------------------------------------------
# Order sheets (A:T reference + U:AN supplement)
# ---------------------------------------------------------------------------
def build_order_sheet(wb, template, samples=None):
    samples = samples or []
    ws = wb.create_sheet(template["sheet"])
    ws.sheet_view.showGridLines = False
    fam = FAMILIES[template["family"]]
    last_col = get_column_letter(NCOLS)

    ws.merge_cells(f"A1:{last_col}1")
    note = (
        f"Global Vertical  ｜  结汇资料业务信息表 · {template['sheet']}  ｜  默认收款抬头：{template['name']}  ｜  "
        f"合同账户：{fam['contract_account']}  ｜  发票账户：{fam['invoice_account']}\n"
        "注意：一笔款对应多个单号时，只填写金额最大的那个单号作为确认单号，并在交给财务时说明各单号对应金额。\n"
        "填写规则：① A:T 沿用收款台账列顺序（已按要求删除“渠道发生运费（预估）”列），U 列起为生成单证所需补充项（带 * 必填）。"
        "② 第 1 笔收款填 H 列金额 / J 列日期 + 首笔手续费；同一合同第 2 笔及以后填《收款明细》（含手续费）。"
        "③ H 列金额为银行水单实际入账（不含手续费）；合同/承诺书金额=收款金额+手续费，发票/确认书金额=收款金额。"
        "④ 海运生成海运提单 B/L，空运生成 Air Waybill 空运提单；运输方式在 L 列必选。"
        "⑤ 人民币收款（币种 CNY / RMB / 人民币）自动多生成《跨境业务人民币结算收款说明》：海运 222011、空运 222021。"
    )
    put(ws, 1, 1, note, font_obj=font(9.5, False, "4A3C2B"), fill_obj=fill(CREAM), align=LEFT_TOP)
    ws.row_dimensions[1].height = 64

    # Header row
    for i, col in enumerate(EXCEL_COLUMNS, start=1):
        base = col.get("section") == "reference"
        label = col["label"]
        c = put(ws, HEADER_ROW, i, label,
                font_obj=font(9.5, True, WHITE),
                fill_obj=fill(NAVY if base else BROWN),
                align=CENTER, border=BORDER)
        hint = BASE_HINTS.get(col["key"]) or FIELD_BY_KEY[col["key"]].get("hint") or ""
        if hint:
            cm = Comment(hint, "Global Vertical")
            cm.width = 300
            cm.height = 110
            c.comment = cm
        field = FIELD_BY_KEY[col["key"]]
        if base:
            width = BASE_WIDTHS.get(col["key"], 16)
        else:
            width = max(10, min(field.get("width", 16), 42))
        ws.column_dimensions[get_column_letter(i)].width = width
    ws.row_dimensions[HEADER_ROW].height = 56
    # Visual boundary before the supplemental block (U column)
    first_supp = next((i for i, c in enumerate(EXCEL_COLUMNS, start=1) if c.get("section") != "reference"), None)
    if first_supp:
        medium = Side(style="medium", color=COPPER)
        for r in range(1, END_ROW + 1):
            cell = ws.cell(r, first_supp)
            b = copy(cell.border)
            cell.border = Border(left=medium, right=b.right, top=b.top, bottom=b.bottom)

    # Data rows: styles, defaults, validations
    for i, col in enumerate(EXCEL_COLUMNS, start=1):
        key = col["key"]
        field = FIELD_BY_KEY[key]
        ftype = field.get("type", "text")
        for r in range(DATA_START, END_ROW + 1):
            c = ws.cell(r, i)
            c.border = BORDER
            c.font = font(9.5, False, INK)
            c.alignment = LEFT
            if ftype == "date":
                c.number_format = "yyyy-mm-dd"
            elif ftype == "number":
                c.number_format = "#,##0.00"
            else:
                c.number_format = "@"
            # H/J highlighted as the first receipt (the rest go to 收款明细)
            if key in ("received_amount", "payment_date"):
                c.fill = fill("FFF8E8")

    # Defaults for every row: receipt title and customer type. Transport mode
    # is left blank so sea/air (and therefore the B/L form) is an explicit choice.
    # 运输方式 deliberately NOT prefilled: the sea/air choice changes both the
    # B/L form and the CNY BOP code, so the business must select it per row.
    prefill = {
        "finance_template": template["name"],
        "buyer_is_person": "公司" if template["wording"] == "company" else "个人",
    }
    for key, value in prefill.items():
        ci = next(i for i, c in enumerate(EXCEL_COLUMNS, start=1) if c["key"] == key)
        for r in range(DATA_START, END_ROW + 1):
            cell = ws.cell(r, ci, value)
            cell.font = font(9.5, False, "4D5C69")
            cell.fill = fill("EEF2F5")

    # Data validations
    ranges = {
        "finance_template": f"'填写选项'!$A$2:$A${1 + len(TEMPLATES)}",
        "buyer_is_person": "'填写选项'!$B$2:$B$3",
        "currency": "'填写选项'!$C$2:$C$11",
        "country": f"'填写选项'!$D$2:$D${1 + len(COUNTRY_MAP)}",
        "transport_mode": "'填写选项'!$E$2:$E$3",
        "confirm_check": "'填写选项'!$F$2:$F$3",
    }
    for key, formula in ranges.items():
        ci = next(i for i, c in enumerate(EXCEL_COLUMNS, start=1) if c["key"] == key)
        dv = DataValidation(type="list", formula1=formula, allow_blank=True, showErrorMessage=True)
        dv.error = "请从下拉列表中选择。"
        dv.errorTitle = "请选择有效值"
        dv.showInputMessage = False
        if key == "country":
            dv.error = "建议从下拉选择国家；也可保留银行水单上的中文/英文/代码（如 AUS、AU、Australia）。"
            dv.errorStyle = "warning"
        else:
            dv.errorStyle = "stop"
        ws.add_data_validation(dv)
        letter = get_column_letter(ci)
        dv.add(f"{letter}{DATA_START}:{letter}{END_ROW}")

    for r in range(DATA_START, END_ROW + 1):
        ws.row_dimensions[r].height = 21

    # Sample rows
    for idx, sample in enumerate(samples):
        r = DATA_START + idx
        for ci, col in enumerate(EXCEL_COLUMNS, start=1):
            val = sample_cell(sample, col)
            if val is None:
                continue
            cell = ws.cell(r, ci, val)
            if isinstance(val, datetime):
                cell.number_format = "yyyy-mm-dd"
            elif isinstance(val, float):
                cell.number_format = "#,##0.00"
            cell.font = font(9.5, False, INK)
            cell.fill = fill("FFFFFF")

    ws.freeze_panes = "A3"
    ws.auto_filter.ref = f"A{HEADER_ROW}:{last_col}{END_ROW}"
    ws.sheet_view.zoomScale = 75
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:2"
    try:
        ws.sheet_properties.tabColor = template["accent"]
    except Exception:
        pass
    return ws


# ---------------------------------------------------------------------------
# Extra receipts sheet (2nd onward)
# ---------------------------------------------------------------------------
def build_payment_sheet(wb, samples=None):
    samples = samples or []
    ws = wb.create_sheet(PAYMENT_NAME)
    ws.sheet_view.showGridLines = False
    note = (
        f"{PAYMENT_NAME}  ｜  {PAYMENT_SHEET.get('note', '')}  ｜  "
        "每行一笔；合同订单号必须与主表完全一致。承诺书/确认书和人民币收款说明会逐笔列出日期与金额并显示合计。"
    )
    ws.merge_cells("A1:F1")
    put(ws, 1, 1, note, font_obj=font(9.5, False, "4A3C2B"), fill_obj=fill(CREAM), align=LEFT_TOP)
    ws.row_dimensions[1].height = 32
    for i, col in enumerate(PAYMENT_COLUMNS, start=1):
        put(ws, HEADER_ROW, i, col["label"], font_obj=font(10, True, WHITE), fill_obj=fill(NAVY), align=CENTER, border=BORDER)
        ws.column_dimensions[get_column_letter(i)].width = [24, 30, 26, 30][i - 1] if i <= 4 else 16
        hint = {
            "contract_no": "必须与主表 C 列合同订单号一致。",
            "payment_date": "第 2 笔及以后收款的到账日期（银行水单日期）。",
            "received_amount": "第 2 笔及以后收款的金额（银行水单实际入账，不含手续费）。",
            "first_payment_fee": "第 2 笔及以后收款对应的手续费；合同/承诺书金额=收款金额+手续费。",
        }.get(col["key"], "")
        if hint:
            cm = Comment(hint, "Global Vertical")
            cm.width = 280
            cm.height = 90
            ws.cell(HEADER_ROW, i).comment = cm
    ws.row_dimensions[HEADER_ROW].height = 42
    for r in range(DATA_START, END_ROW + 1):
        for i, col in enumerate(PAYMENT_COLUMNS, start=1):
            c = ws.cell(r, i)
            c.border = BORDER
            c.font = font(9.5, False, INK)
            c.alignment = LEFT
            if col["key"] == "payment_date":
                c.number_format = "yyyy-mm-dd"
            elif col["key"] in ("received_amount", "first_payment_fee"):
                c.number_format = "#,##0.00"
            else:
                c.number_format = "@"
        ws.row_dimensions[r].height = 21

    # sample extra payments, in order
    r = DATA_START
    for sample in samples:
        for p in sample_payments(sample)[1:]:
            if not p.get("date") and (p.get("amount") in ("", None)):
                continue
            ws.cell(r, 1, sample.get("contract_no", ""))
            try:
                ws.cell(r, 2, datetime.strptime(str(p["date"]), "%Y-%m-%d"))
            except (KeyError, ValueError):
                ws.cell(r, 2, p.get("date", ""))
            try:
                ws.cell(r, 3, float(p["amount"]))
            except (KeyError, TypeError, ValueError):
                ws.cell(r, 3, p.get("amount", ""))
            if len(PAYMENT_COLUMNS) >= 4:
                try:
                    ws.cell(r, 4, float(p.get("fee", 0) or 0))
                except (TypeError, ValueError):
                    ws.cell(r, 4, p.get("fee", 0) or 0)
            r += 1

    ws.freeze_panes = "A3"
    ws.auto_filter.ref = f"A{HEADER_ROW}:C{END_ROW}"
    ws.sheet_view.zoomScale = 100
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = "1:2"
    return ws


# ---------------------------------------------------------------------------
# Options sheet
# ---------------------------------------------------------------------------
def build_options_sheet(wb):
    ws = wb.create_sheet("填写选项")
    ws.sheet_view.showGridLines = False
    headers = ["收款抬头", "客户类型", "币种", "国家（银行水单为准）", "运输方式", "确认书勾选"]
    widths = [28, 15, 12, 22, 12, 16]
    for i, h in enumerate(headers, start=1):
        put(ws, 1, i, h, font_obj=font(10, True, WHITE), fill_obj=fill(NAVY), align=CENTER, border=BORDER)
        ws.column_dimensions[get_column_letter(i)].width = widths[i - 1]
    for i, t in enumerate(TEMPLATES, start=2):
        put(ws, i, 1, t["name"], font_obj=font(10), border=BORDER)
    for i, v in enumerate(["公司", "个人"], start=2):
        put(ws, i, 2, v, font_obj=font(10), border=BORDER)
    currencies = FIELD_BY_KEY["currency"]["options"]
    for i, v in enumerate(currencies, start=2):
        put(ws, i, 3, v, font_obj=font(10), border=BORDER)
    for i, m in enumerate(COUNTRY_MAP, start=2):
        put(ws, i, 4, m["cn"], font_obj=font(10), border=BORDER)
    for i, v in enumerate(FIELD_BY_KEY["transport_mode"]["options"], start=2):
        put(ws, i, 5, v, font_obj=font(10), border=BORDER)
    for i, v in enumerate(["一致", "不一致"], start=2):
        put(ws, i, 6, v, font_obj=font(10), border=BORDER)

    ws.merge_cells("H1:I1")
    put(ws, 1, 8, "说明", font_obj=font(10, True, NAVY), fill_obj=fill(CREAM_2), align=LEFT, border=BORDER)
    ws.merge_cells("H2:I12")
    put(
        ws, 2, 8,
        "此表仅作为主表下拉选项的数据源，不需要填写业务数据。\n\n"
        "• 国家可用中文名、英文名或 ISO 代码（如 澳大利亚 / Australia / AUS / AU），系统会自动换算。\n"
        "• 客户类型决定承诺书写法：公司→带负责人签字条款；个人→不带该条款。\n"
        "• 运输方式对应人民币收款说明的国际收支编码：海运 222011，空运 222021。\n"
        "• 币种选 CNY（或直接填 人民币 / RMB）会额外生成《跨境业务人民币结算收款说明》。\n"
        "• 收款抬头决定整行使用哪一套我司卖方抬头、合同/发票账户和统一社会信用代码。\n"
        "• 请勿删除/重命名本工作表，否则主表下拉列表会失效。",
        font_obj=font(9, False, MUTED), align=LEFT_TOP, border=BORDER, fill_obj=fill(CREAM),
    )
    ws.column_dimensions["H"].width = 22
    ws.column_dimensions["I"].width = 36
    ws.row_dimensions[1].height = 26
    for r in range(2, 15):
        ws.row_dimensions[r].height = 22
    return ws


# ---------------------------------------------------------------------------
# Instructions
# ---------------------------------------------------------------------------
def build_instructions_sheet(wb):
    ws = wb.create_sheet("使用说明", 0)
    ws.sheet_view.showGridLines = False
    widths = [13, 24, 29, 22, 22, 22, 58]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w
    NC = 7

    ws.merge_cells(f"A1:{get_column_letter(NC)}1")
    put(ws, 1, 1, "Global Vertical · 结汇资料业务信息表（收款台账版）", font_obj=font(20, True, WHITE), fill_obj=fill(NAVY), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[1].height = 44
    ws.merge_cells(f"A2:{get_column_letter(NC)}2")
    put(ws, 2, 1, "A:T 按你提供的《美金结汇资料推进（收款一组）》列顺序（已按要求删除“渠道发生运费（预估）”列）；U 列起补齐生成结汇单证所需内容；多笔收款与人民币收款说明已内置。", font_obj=font(10.5, True, COPPER), fill_obj=fill(CREAM), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[2].height = 26
    ws.merge_cells(f"A3:{get_column_letter(NC)}3")
    put(ws, 3, 1, f"网页地址：{WEB_URL}      版本：{VERSION}", font_obj=font(9.5, False, MUTED), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[3].height = 21

    r = 5
    section_title(ws, r, "一、使用流程（业务只需填写 Excel；财务只用一个网页）", NC); r += 1
    steps = [
        ("1", "业务填写", "在四张收款抬头工作表中按单号逐行填写；A:T 按原收款台账顺序（已去掉“渠道发生运费（预估）”），U 列起为单证补充项（带 * 必填）。"),
        ("2", "多笔收款", "每单第 1 笔款填主表 H 列（金额，不含手续费）、J 列（日期）、补充区“手续费（第1笔）”；同一合同第 2 笔及以后填《收款明细》（合同订单号必须一致，金额不含手续费，手续费另填）。"),
        ("3", "交给财务", "业务只把填好的 Excel 交给财务；一张或多张业务工作表都可一次交给财务。"),
        ("4", "财务上传", "财务打开网页，拖入一个或多个 Excel；系统自动按工作表 + 每行收款抬头识别、合并所有单号与多笔收款。"),
        ("5", "核对导出", "逐单预览六份单证（人民币多一份收款说明），可修改保存新版本；按业务员批量导出 ZIP。"),
    ]
    for num, title_txt, desc in steps:
        put(ws, r, 1, num, font_obj=font(12, True, WHITE), fill_obj=fill(COPPER), align=CENTER, border=BORDER)
        put(ws, r, 2, title_txt, font_obj=font(10, True, NAVY), fill_obj=fill(CREAM), align=LEFT, border=BORDER)
        ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=NC)
        put(ws, r, 3, desc, font_obj=font(10, False, INK), align=LEFT, border=BORDER)
        ws.row_dimensions[r].height = 32
        r += 1

    r += 1
    section_title(ws, r, "二、四套收款抬头与收款账户（系统内置，生成时自动带入；业务无需填写）", NC); r += 1
    head = ["工作表", "收款抬头（下拉值）", "卖方抬头", "合同收款账号", "发票收款账号", "统一社会信用代码", "银行信息（自动带入）"]
    for i, h in enumerate(head, start=1):
        put(ws, r, i, h, font_obj=font(9.5, True, WHITE), fill_obj=fill(NAVY_2), align=CENTER, border=BORDER)
    r += 1
    for t in TEMPLATES:
        fam = FAMILIES[t["family"]]
        put(ws, r, 1, t["sheet"], font_obj=font(10, True, COPPER), fill_obj=fill(CREAM), align=CENTER, border=BORDER)
        put(ws, r, 2, t["name"], font_obj=font(10, True, NAVY), border=BORDER, align=LEFT)
        put(ws, r, 3, f"{fam['seller_name_cn']}\n{fam['seller_name_en']}", font_obj=font(9), border=BORDER, align=LEFT)
        put(ws, r, 4, fam["contract_account"], font_obj=font(9, True), border=BORDER, align=LEFT)
        put(ws, r, 5, fam["invoice_account"], font_obj=font(9, True), border=BORDER, align=LEFT)
        put(ws, r, 6, fam.get("unified_social_credit_code", ""), font_obj=font(9, True), border=BORDER, align=LEFT)
        put(ws, r, 7, f"{fam['bank_name']}\nSWIFT: {fam['swift_code']}  CNAPS: {fam['cnaps']}  邮编: {fam['postcode']}\n确认书: {fam['confirmation_recipient']}；承诺书: {fam['commitment_recipient']}", font_obj=font(9), border=BORDER, align=LEFT)
        ws.row_dimensions[r].height = 64
        r += 1
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=NC)
    put(ws, r, 1,
        "自查说明：卖方/账户按四个参考压缩包核对；环球合同账户 431302888013002600913、发票账户 431899991010004221226，"
        "参考样例环球发票账户名误印为 CHANGSHA ZAOYI...，生成时强制按实际收款主体纠正为 Changsha Global Walker...。"
        "统一社会信用代码：造谊 91430105MA4L18LP9E 来自你给的人民币收款说明样例；环球 91430105MADBD6TW45 来自公开工商信息，请财务复核。",
        font_obj=font(9, False, COPPER), fill_obj=fill(CREAM), align=LEFT, border=BORDER)
    ws.row_dimensions[r].height = 44
    r += 2

    section_title(ws, r, "三、每个工作表怎么填（必读）", NC); r += 1
    rules = [
        "每行 = 一笔订单/合同；同一合同多笔收款不要复制整行。第 1 笔填主表 H 列金额（银行水单实际入账，不含手续费）、J 列日期和补充区“手续费（第1笔）”；第 2 笔及以后统一填《收款明细》工作表，系统把所有行按合同订单号、填写顺序合并。",
        "《收款明细》每行一笔：合同订单号必须与主表 C 列完全一致，填第 2 笔及以后的收款日期、收款金额和手续费。第 1 笔不要重复填进《收款明细》，否则会重复计算。",
        "【一笔款多个单号】按业务确认：只填写金额最大的那个单号作为确认单号；业务交给财务时说明各单号对应金额。系统只按填写的单号生成资料，不会拆分一笔款。",
        "【手续费】H 列 /《收款明细》的“收款金额”均为银行水单实际入账、不含手续费。手续费填在“手续费（第1笔）”或明细行“手续费”列：合同/承诺书用含手续费金额 = 收款金额 + 手续费；发票/确认书用不含手续费金额 = 收款金额；人民币收款说明按不含手续费金额合计。没有手续费可留空。",
        "【多笔收款】承诺书会写“收到 XX 于 12月18日付的一笔款 RMB19219 和于 12月18日付的一笔款 RMB49935，合计 RMB69154”（有手续费时为含手续费金额）；款项性质确认书逐笔列明日期/不含手续费金额/汇款人，并显示合计；人民币收款说明在备注逐笔列示。",
        "【自动金额】H 列只是第 1 笔，不是合计。到账合计由系统汇总所有收款；合同/承诺书金额自动=收款+手续费，发票/确认书金额自动=收款。无需另填合同/发票金额。",
        "【结汇单据里的运费】发票 Freight Fee、空运提单 Rate/Charge 和合同/确认书的出口海运费表述都是结汇单证内容，必须保留；系统自动取实际收款（不含手续费，与发票金额一致），不需要业务另填独立的运费预估。",
        "币种：人民币收款在 I 列填 CNY（或 RMB / 人民币）；系统按“收款币种=人民币”额外生成《跨境业务人民币结算收款说明》，单证中人民币显示 RMB。其他币种不生成该说明。",
        "运输方式（L 列）必选：海运生成海运提单 B/L；空运生成 Air Waybill 空运提单（版式自动切换）。人民币收款说明国际收支编码：海运 222011 / 空运 222021。旧版没有 L 列的 Excel 自动默认海运。",
        "国家（F 列）可填中文名、英文名或国家代码（如 澳大利亚 / Australia / AUS / AU），系统自动换算合同/确认书/目的地代码；下拉只作建议。",
        "数量（O 列）就是单证里的包装数量，建议写 62 CTNS；毛重（P 列）、体积（Q 列）可只填数字或带单位，系统统一为 KGS / CBM。箱单 N.W 按你的要求留空，不填。",
        "【英文发票】合同/发票为英文单证：货品名称建议直接填英文；如 N 列含中文，必须在补充区“英文品名”填英文。业务员英文名可留空，系统把中文姓名自动转拼音；发票 SHIPPER ATTN 与承诺书负责人均为 K 列负责人（中文自动转拼音）。款项性质确认书的汇款人取水单付款人（补充区“付款人名称”，留空=客户付款名称），不取发票 ATTN。",
        "【承诺书】正文不再分段；负责人=发票 ATTN；因付款公司没有公章时只写“付款公司没有公章”，不再写具体付款公司名称；承诺书落款日期=上传/处理当天（不是“确认书出具日期”）。确认书落款日期仍用“确认书出具日期”。",
        "带 * 的列必填；无 * 列可留空自动：发票号/提单号=合同订单号；业务员英文名=业务员拼音；负责人=客户付款名称；付款人=客户付款名称；确认书相对方=客户名称；最终目的地=目的港；唛头=N/M；确认书勾选=一致。",
        "U 列“收款抬头”默认已预填本表模板；若要同一张表里混用其他抬头，可在该行下拉改用其他抬头，系统按该行抬头切换卖方、账户和统一社会信用代码（网页会提示核对）。",
        "请不要修改第 2 行表头、工作表名称；如需新增月度文件，复制整个工作簿，保持四个收款抬头工作表名称不变。不要合并数据行；不要另存为 .xls / .csv。",
        "网页生成和导出的都是参考包原本的 Word / Excel 格式（xlsx / docx），不生成 PDF；不带公司 Logo、不带页眉，便于后续修改和盖章。ZIP 中每个单号一个文件夹。",
    ]
    for i, rule in enumerate(rules, start=1):
        put(ws, r, 1, i, font_obj=font(9.5, True, COPPER), align=Alignment(horizontal="center", vertical="top"), border=BORDER)
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=NC)
        put(ws, r, 2, rule, font_obj=font(9.5, False, INK), align=LEFT_TOP, border=BORDER)
        # two-column merged region is ~177 character-units wide; Chinese takes ~2 units
        lines = max(1, (len(rule) + 78) // 79)
        ws.row_dimensions[r].height = max(28, lines * 16 + 8)
        r += 1
    r += 1

    section_title(ws, r, "四、字段清单（按工作表示列顺序，共 " + str(NCOLS) + " 列）", NC); r += 1
    for i, h in enumerate(["列", "列名", "是否必填", "填写说明 / 自动规则"], start=1):
        put(ws, r, i, h, font_obj=font(9.5, True, WHITE), fill_obj=fill(NAVY_2), align=CENTER, border=BORDER)
    ws.merge_cells(start_row=r, start_column=4, end_row=r, end_column=NC)
    r += 1
    for idx, col in enumerate(EXCEL_COLUMNS, start=1):
        key = col["key"]
        hint = BASE_HINTS.get(key) or FIELD_BY_KEY[key].get("hint") or ("必填。" if col.get("required") else "选填。")
        put(ws, r, 1, f"{get_column_letter(idx)} 列", font_obj=font(9, False, MUTED), align=CENTER, border=BORDER)
        put(ws, r, 2, col["label"], font_obj=font(9, True, NAVY), align=LEFT, border=BORDER)
        put(ws, r, 3, "必填" if col.get("required") else "选填/自动", font_obj=font(9, True, COPPER if col.get("required") else MUTED), align=CENTER, border=BORDER)
        ws.merge_cells(start_row=r, start_column=4, end_row=r, end_column=NC)
        put(ws, r, 4, hint, font_obj=font(9, False, INK), align=LEFT, border=BORDER)
        lines = max(1, (len(hint) + 55) // 56)
        ws.row_dimensions[r].height = max(26, lines * 14 + 8)
        r += 1
    r += 1

    section_title(ws, r, "五、导出的 ZIP 里有什么", NC); r += 1
    zip_items = [
        ("文件夹", "每个单号一个文件夹：业务员姓名 / 合同订单号_客户名称 /（单号导出时直接是 合同订单号_客户名称 /）。"),
        ("六份基本单证", "形式发票 PI（xlsx）、销售合同（docx）、承诺书（docx）、款项性质确认书（docx）、装箱单（docx）、提单——海运为海运提单 B/L（xlsx），空运为 Air Waybill 空运提单（xlsx，按参考 51USD 空运提单版式）。全部保持 Office 格式，不生成 PDF。"),
        ("版本/金额口径", "合同与承诺书用含手续费金额；发票、确认书、提单、装箱单用不含手续费金额。承诺书正文为单段；承诺书日期=上传当天；确认书日期=确认书出具日期。所有单证均不带公司 Logo 和页眉。"),
        ("人民币补充单证", "收款币种为人民币时，另加《跨境业务人民币结算收款说明》（docx）：收款日期=第1笔收款日期；收款金额合计/无货物报关/服务贸易金额=不含手续费合计；国际收支编码 海运 222011 / 空运 222021；多笔款在备注逐笔列明。"),
        ("命名规则", "合同订单号_单证名称_金额币种_v1.扩展名；合同/承诺书金额含手续费，其余按不含手续费。例如 WKCNY26122401_承诺书_69154RMB_v1.docx。"),
        ("单证信息", "单证信息.txt：逐项列出全部字段；有人民币补丁、手续费或多笔收款时，会另列不含手续费/手续费/含手续费金额、收款明细、运输方式、国际收支编码等。"),
        ("批量导出", "按业务员筛选后导出该业务员全部单号；可一次拖入多个 Excel 合并后按业务员导出。"),
    ]
    for k, v in zip_items:
        put(ws, r, 1, "", align=CENTER, border=BORDER)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        put(ws, r, 1, k, font_obj=font(10, True, NAVY), fill_obj=fill(CREAM), align=LEFT, border=BORDER)
        ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=NC)
        put(ws, r, 3, v, font_obj=font(9.5, False, INK), align=LEFT, border=BORDER)
        ws.row_dimensions[r].height = 36
        r += 1
    r += 1

    section_title(ws, r, "六、参考来源与版本信息", NC); r += 1
    notes = [
        "版式参考：E:\\结汇资料\\参考数据\\美金结汇资料推进（收款一组）.xlsx（按用户要求删除“渠道发生运费（预估）”列，其余列顺序不变）。必填字段参考：四个收款抬头压缩包中的六份结汇单证。",
        "人民币补丁来源：E:\\结汇资料\\参考数据\\跨境业务人民币结算收款说明.doc。该表仅有 CNY 单证触发；收款人名称/统一社会信用代码按收款抬头自动带入。",
        "运输方式与国际收支编码：海运 222011，空运 222021。",
        "2026-12-24 补丁：手续费（合同/承诺书含、发票/确认书不含）；承诺书单段、负责人=发票 ATTN、日期=上传当天、不写具体公司名；确认书汇款人=水单付款人；发票英文（英文品名、业务员/负责人英文）；箱单 N.W 留空、G.W/Meas 带单位；不生成 PDF、无 Logo/页眉；一笔款多个单号取金额最大的确认单号。",
        "版本：" + VERSION + "（2026-12-24）。修改本模板前请先备份；如需新增字段，请同步更新网页与 shared/config.json。",
    ]
    for note in notes:
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=NC)
        put(ws, r, 1, "• " + note, font_obj=font(9, False, MUTED), align=LEFT_TOP, border=BORDER)
        ws.row_dimensions[r].height = 30
        r += 1

    ws.freeze_panes = "A4"
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_area = f"A1:G{r}"
    return ws


def build_workbook(samples=None, *, title="结汇资料业务信息表（Excel 模板）"):
    samples = samples or []
    wb = Workbook()
    wb.remove(wb.active)
    build_instructions_sheet(wb)
    by_template = {}
    for s in samples:
        by_template.setdefault(s.get("template"), []).append(s)
    for t in TEMPLATES:
        build_order_sheet(wb, t, by_template.get(t["code"], []))
    build_payment_sheet(wb, samples)
    build_options_sheet(wb)
    wb.active = 0
    wb.properties.title = title
    wb.properties.subject = "结汇资料业务信息表（收款台账版）"
    wb.properties.creator = "Global Vertical"
    wb.properties.description = "A:T 为收款台账精简格式（已删除渠道发生运费预估），U 列起为结汇单证补充项；CNY 自动补充跨境业务人民币结算收款说明。"
    wb.calculation.fullCalcOnLoad = True
    return wb


def main():
    PUBLIC.mkdir(parents=True, exist_ok=True)
    DELIVERABLES.mkdir(exist_ok=True)
    outputs = []
    # blank template
    blank = build_workbook([], title="结汇资料业务信息表（Excel 模板）")
    blank_path = PUBLIC / "template.xlsx"
    blank.save(blank_path)
    outputs.append((blank_path, "结汇资料业务信息表_模板.xlsx"))
    # four USD reference samples
    example = build_workbook(SAMPLES, title="结汇资料业务信息表（填写示例）")
    example_path = PUBLIC / "example.xlsx"
    example.save(example_path)
    outputs.append((example_path, "结汇资料业务信息表_填写示例.xlsx"))
    # CNY / multi-receipt example
    cny = build_workbook(SAMPLES_CNY, title="结汇资料业务信息表（人民币多笔收款示例）")
    cny_path = PUBLIC / "example-cny.xlsx"
    cny.save(cny_path)
    outputs.append((cny_path, "结汇资料业务信息表_人民币多笔收款示例.xlsx"))
    for src, name in outputs:
        try:
            (DELIVERABLES / name).write_bytes(src.read_bytes())
        except PermissionError:
            # The deliverable copy may be open in WPS/Excel; the public web copy
            # has already been saved, so do not fail the whole build here.
            print(f"WARNING: could not update {DELIVERABLES / name} (file is open); web copy updated: {src}")
    print(json.dumps({
        "outputs": [str(s) for s, _ in outputs],
        "fields": len(FIELDS), "excel_columns": NCOLS,
        "base_columns": sum(1 for c in EXCEL_COLUMNS if c.get("section") == "reference"),
        "supplement_columns": sum(1 for c in EXCEL_COLUMNS if c.get("section") != "reference"),
        "templates": [t["name"] for t in TEMPLATES],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
