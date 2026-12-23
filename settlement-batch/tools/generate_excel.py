#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Generate the business Excel template and a filled reference example.

The workbook layout is intentionally plain (no macros, no merged data cells, no
formulas) so that the static finance web app can parse it deterministically with
ExcelJS.  Every input column is declared in shared/config.json.
"""
from __future__ import annotations

import json
import sys
from copy import copy
from datetime import datetime
from pathlib import Path

from openpyxl import Workbook
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

ROOT = Path(__file__).resolve().parents[1]
PUBLIC = ROOT / "public"
CFG = json.loads((ROOT / "shared" / "config.json").read_text(encoding="utf-8"))
SAMPLES = json.loads((ROOT / "shared" / "samples.json").read_text(encoding="utf-8"))
FIELDS = CFG["fields"]
TEMPLATES = CFG["templates"]
FAMILIES = CFG["families"]
DOCS = CFG["documents"]

WEB_URL = "https://globalvertical.github.io/settlement-docs/batch/"
ROWS = 200
DATA_START = 14
HEADER_ROW = 13
GROUP_ROW = 12
NCOLS = len(FIELDS)

NAVY = "122A44"
NAVY_SOFT = "1E3A56"
COPPER = "A46B2A"
CREAM = "FBF7EF"
CREAM_2 = "F5EBDD"
INK = "22313F"
MUTED = "62707E"
LINE = "D8CFC1"
INPUT = "FFFCF5"
OPTIONAL_HEADER = "7C8794"
WHITE = "FFFFFF"
GREEN = "1F5C63"

FONT = "Microsoft YaHei"
FONT_EN = "Aptos"

thin = Side(style="thin", color=LINE)
BORDER = Border(left=thin, right=thin, top=thin, bottom=thin)
CENTER = Alignment(horizontal="center", vertical="center", wrap_text=True)
LEFT = Alignment(horizontal="left", vertical="center", wrap_text=True)
LEFT_TOP = Alignment(horizontal="left", vertical="top", wrap_text=True)


def fill(hex_color: str) -> PatternFill:
    return PatternFill("solid", fgColor=hex_color)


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


def section_title(ws, row, text, ncols, last_row=None):
    ws.merge_cells(start_row=row, start_column=1, end_row=row, end_column=ncols)
    put(ws, row, 1, text, font_obj=font(12, True, NAVY), fill_obj=fill(CREAM_2), align=Alignment(horizontal="left", vertical="center"), border=BORDER)
    ws.row_dimensions[row].height = 26


def template_by_name(name: str):
    for t in TEMPLATES:
        if t["name"] == name or t["code"] == name or t["sheet"] == name:
            return t
    return None


# ---------------------------------------------------------------------------
# Order sheets
# ---------------------------------------------------------------------------
def build_order_sheet(wb, template, sample=None):
    ws = wb.create_sheet(template["sheet"])
    ws.sheet_view.showGridLines = False
    fam = FAMILIES[template["family"]]
    last_col = get_column_letter(NCOLS)
    ws.merge_cells(f"A1:{last_col}1")
    put(ws, 1, 1, "Global Vertical  ·  结汇资料业务信息表", font_obj=font(17, True, WHITE), fill_obj=fill(NAVY), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[1].height = 36

    ws.merge_cells(f"A2:{last_col}2")
    put(ws, 2, 1, f"工作表：{template['sheet']}     对应抬头：{template['name']}     每行一笔单号     带 * 为必填，灰色表头为选填/留空自动", font_obj=font(10, True, COPPER), fill_obj=fill(CREAM), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[2].height = 24

    ws.merge_cells(f"A4:{last_col}4")
    put(ws, 4, 1, "固定抬头与收款账户（由系统自动识别，不需要填写；四套模板的账户不同，请勿跨表混用）", font_obj=font(10, True, NAVY), fill_obj=fill("E7ECF1"), align=Alignment(horizontal="left", vertical="center", indent=1), border=BORDER)
    ws.row_dimensions[4].height = 22

    header_rows = [
        (5, "卖方抬头（中文）", fam["seller_name_cn"], "卖方抬头（英文）", fam["seller_name_en"]),
        (6, "合同收款账号", fam["contract_account"], "发票收款账号", fam["invoice_account"]),
        (7, "开户行", fam["bank_name"], "银行地址", fam["bank_address"]),
        (8, "承诺书收文对象", fam["commitment_recipient"], "确认书收文对象", fam["confirmation_recipient"]),
        (9, "SWIFT", fam["swift_code"], "CNAPS / 邮编", f"{fam['cnaps']} / {fam['postcode']}"),
    ]
    for r, l1, v1, l2, v2 in header_rows:
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        put(ws, r, 1, l1, font_obj=font(9, True, NAVY), fill_obj=fill("F2F5F8"), align=Alignment(horizontal="left", vertical="center", indent=1), border=BORDER)
        put(ws, r, 2, None, border=BORDER)
        ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=16)
        put(ws, r, 3, v1, font_obj=font(9, False, INK), align=LEFT, border=BORDER)
        for c in range(4, 17):
            put(ws, r, c, None, border=BORDER)
        ws.merge_cells(start_row=r, start_column=17, end_row=r, end_column=18)
        put(ws, r, 17, l2, font_obj=font(9, True, NAVY), fill_obj=fill("F2F5F8"), align=Alignment(horizontal="left", vertical="center", indent=1), border=BORDER)
        put(ws, r, 18, None, border=BORDER)
        ws.merge_cells(start_row=r, start_column=19, end_row=r, end_column=NCOLS)
        put(ws, r, 19, v2, font_obj=font(9, False, INK), align=LEFT, border=BORDER)
        for c in range(20, NCOLS + 1):
            put(ws, r, c, None, border=BORDER)
        ws.row_dimensions[r].height = 23

    # Group band
    group_colors = {
        "单据": "E8EDF3", "业务员": "F3EADF", "客户": "EAF0EC",
        "运输与货物": "F0ECE4", "金额": "E9EEF5", "确认书": "F3EDE8",
    }
    start = 1
    for i in range(1, NCOLS + 1):
        cur = FIELDS[i - 1]["group"]
        nxt = FIELDS[i]["group"] if i < NCOLS else None
        if nxt != cur:
            if i > start:
                ws.merge_cells(start_row=GROUP_ROW, start_column=start, end_row=GROUP_ROW, end_column=i)
            put(ws, GROUP_ROW, start, cur, font_obj=font(9, True, NAVY), fill_obj=fill(group_colors.get(cur, "EDE9E1")), align=Alignment(horizontal="center", vertical="center"), border=BORDER)
            for c in range(start + 1, i + 1):
                put(ws, GROUP_ROW, c, None, fill_obj=fill(group_colors.get(cur, "EDE9E1")), border=BORDER)
            start = i + 1
    ws.row_dimensions[GROUP_ROW].height = 20

    # Column headers
    for idx, field in enumerate(FIELDS, start=1):
        required = field["required"]
        label = field["label"]
        c = put(ws, HEADER_ROW, idx, label, font_obj=font(10, True, WHITE), fill_obj=fill(NAVY if required else OPTIONAL_HEADER), align=CENTER, border=BORDER)
        if field.get("hint"):
            cm = Comment(field["hint"], "Global Vertical")
            cm.width = 300
            cm.height = 120
            c.comment = cm
        ws.column_dimensions[get_column_letter(idx)].width = max(11, min(field.get("width", 16), 42))
    ws.row_dimensions[HEADER_ROW].height = 46

    # Option list sheet references
    options_sheet = "'填写选项'"
    list_sources = {
        "finance_template": f"{options_sheet}!$A$2:$A${1 + len(TEMPLATES)}",
        "buyer_is_person": f"{options_sheet}!$B$2:$B$3",
        "currency": f"{options_sheet}!$C$2:$C${1 + len(next(f for f in FIELDS if f['key'] == 'currency')['options'])}",
        "country_cn": f"{options_sheet}!$D$2:$D${1 + len(CFG['country_map'])}",
        "country_en": f"{options_sheet}!$E$2:$E${1 + len(CFG['country_map'])}",
        "destination_label": f"{options_sheet}!$F$2:$F${1 + len(CFG['country_map'])}",
        "confirm_check": f"{options_sheet}!$G$2:$G$3",
    }
    end_row = DATA_START + ROWS - 1

    defaults = {
        "finance_template": template["name"],
        "buyer_is_person": "公司" if template["wording"] == "company" else "个人",
    }

    for f in FIELDS:
        key = f["key"]
        rows = list(range(DATA_START, end_row + 1))
        # Styles for all data cells
        for r in rows:
            c = ws.cell(row=r, column=FIELDS.index(f) + 1)
            c.border = BORDER
            c.alignment = LEFT_TOP
            if f["required"]:
                c.fill = fill(INPUT)
            if f["type"] == "date":
                c.number_format = "yyyy-mm-dd"
            elif f["type"] == "number":
                c.number_format = "#,##0.00"
            else:
                # Keep IDs / phones / codes as text so Excel/WPS never turns an
                # 18-digit ID into scientific notation or drops leading zeros.
                c.number_format = "@"
        # Data validation by column
        if key in list_sources:
            dv = DataValidation(type="list", formula1=list_sources[key], allow_blank=True, showErrorMessage=True)
            dv.error = "请从下拉列表中选择。"
            dv.errorTitle = "请选择有效值"
            dv.errorStyle = "stop"
            dv.showInputMessage = False
            ws.add_data_validation(dv)
            dv.add(f"{get_column_letter(FIELDS.index(f) + 1)}{DATA_START}:{get_column_letter(FIELDS.index(f) + 1)}{end_row}")
        elif f["type"] == "number":
            dv = DataValidation(type="decimal", operator="greaterThanOrEqual", formula1="0", allow_blank=True, showErrorMessage=True)
            dv.error = "金额请填写不小于 0 的纯数字，不要带币种符号。"
            dv.errorTitle = "金额格式"
            ws.add_data_validation(dv)
            dv.add(f"{get_column_letter(FIELDS.index(f) + 1)}{DATA_START}:{get_column_letter(FIELDS.index(f) + 1)}{end_row}")

    # Prefill per-row title / customer type so the app can auto-detect even on unchanged rows.
    tpl_col = FIELDS.index(next(f for f in FIELDS if f["key"] == "finance_template")) + 1
    ctype_col = FIELDS.index(next(f for f in FIELDS if f["key"] == "buyer_is_person")) + 1
    for r in range(DATA_START, end_row + 1):
        ws.cell(row=r, column=tpl_col, value=template["name"])
        ws.cell(row=r, column=tpl_col).font = font(9, False, INK)
        ws.cell(row=r, column=ctype_col, value=defaults["buyer_is_person"])
        ws.cell(row=r, column=ctype_col).font = font(9, False, INK)
        ws.row_dimensions[r].height = 24

    if sample:
        row = DATA_START
        for f in FIELDS:
            key = f["key"]
            val = sample.get(key)
            if val is None or val == "":
                continue
            col = FIELDS.index(f) + 1
            cell = ws.cell(row=row, column=col)
            if f["type"] == "number":
                cell.value = float(val)
            elif f["type"] == "date":
                try:
                    cell.value = datetime.strptime(str(val), "%Y-%m-%d")
                except ValueError:
                    cell.value = str(val)
            else:
                cell.value = val
            cell.font = font(9, False, INK)

    ws.freeze_panes = f"A{DATA_START}"
    ws.auto_filter.ref = f"A{HEADER_ROW}:{last_col}{end_row}"
    ws.sheet_view.zoomScale = 85
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_title_rows = f"1:{HEADER_ROW}"
    try:
        ws.sheet_properties.tabColor = template["accent"]
    except Exception:
        pass
    return ws


# ---------------------------------------------------------------------------
# Options sheet
# ---------------------------------------------------------------------------
def build_options_sheet(wb):
    ws = wb.create_sheet("填写选项")
    ws.sheet_view.showGridLines = False
    headers = ["收款抬头", "客户类型", "币种", "客户国家（中文）", "客户国家（英文）", "目的地代码", "确认书勾选"]
    for i, h in enumerate(headers, start=1):
        put(ws, 1, i, h, font_obj=font(10, True, WHITE), fill_obj=fill(NAVY), align=CENTER, border=BORDER)
        ws.column_dimensions[get_column_letter(i)].width = 26 if i == 1 else 18
    for i, t in enumerate(TEMPLATES, start=2):
        put(ws, i, 1, t["name"], font_obj=font(10), border=BORDER)
    for i, v in enumerate(["公司", "个人"], start=2):
        put(ws, i, 2, v, font_obj=font(10), border=BORDER)
    currencies = next(f for f in FIELDS if f["key"] == "currency")["options"]
    for i, v in enumerate(currencies, start=2):
        put(ws, i, 3, v, font_obj=font(10), border=BORDER)
    for i, m in enumerate(CFG["country_map"], start=2):
        put(ws, i, 4, m["cn"], font_obj=font(10), border=BORDER)
        put(ws, i, 5, m["en"], font_obj=font(10), border=BORDER)
        put(ws, i, 6, m["code"], font_obj=font(10), border=BORDER)
    for i, v in enumerate(["一致", "不一致"], start=2):
        put(ws, i, 7, v, font_obj=font(10), border=BORDER)
    note_col = 9
    ws.merge_cells(start_row=1, start_column=note_col, end_row=1, end_column=note_col + 1)
    put(ws, 1, note_col, "说明", font_obj=font(10, True, NAVY), fill_obj=fill(CREAM_2), align=LEFT, border=BORDER)
    ws.merge_cells(start_row=2, start_column=note_col, end_row=8, end_column=note_col + 1)
    put(
        ws, 2, note_col,
        "此表仅用于下拉选项，不需要填写业务数据。\n\n"
        "• 客户国家（中文/英文）与目的地代码必须互相对应。\n"
        "• 客户类型决定承诺书措辞：公司客户带负责人签字条款，个人客户不带。\n"
        "• 收款抬头对应四套我司收款主体，系统会按该列自动匹配卖方抬头和收款账户。\n"
        "• 如需新增国家，直接在下面对应列补充即可。",
        font_obj=font(9, False, MUTED), align=LEFT_TOP, border=BORDER, fill_obj=fill(CREAM),
    )
    ws.row_dimensions[1].height = 26
    for r in range(2, 15):
        ws.row_dimensions[r].height = 22
    return ws


# ---------------------------------------------------------------------------
# Instructions sheet
# ---------------------------------------------------------------------------
def build_instructions_sheet(wb):
    ws = wb.create_sheet("使用说明", 0)
    ws.sheet_view.showGridLines = False
    widths = [11, 25, 28, 22, 22, 62]
    for i, w in enumerate(widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = w

    ws.merge_cells("A1:F1")
    put(ws, 1, 1, "Global Vertical  ·  结汇资料业务信息表（Excel 模板）", font_obj=font(20, True, WHITE), fill_obj=fill(NAVY), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[1].height = 46
    ws.merge_cells("A2:F2")
    put(ws, 2, 1, "业务只填写本表；财务把本表上传到结汇资料批量工作台，一键生成并导出 ZIP。", font_obj=font(11, True, COPPER), fill_obj=fill(CREAM), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[2].height = 28
    ws.merge_cells("A3:F3")
    put(ws, 3, 1, f"网页地址：{WEB_URL}     版本：v1.0     生成日期：2026-12-23", font_obj=font(10, False, MUTED), align=Alignment(horizontal="left", vertical="center", indent=1))
    ws.row_dimensions[3].height = 22

    r = 5
    section_title(ws, r, "一、使用流程（只需要单向填写，不再需要业务端/财务端互相切换）", 6)
    r += 1
    steps = [
        ("1", "业务填写", "在下方四个工作表中，按单号逐行填写必填项；不同收款抬头请填在对应工作表。模板已预置每行“收款抬头”，也可以在下拉中改。"),
        ("2", "交给财务", "业务只需把填好的同一个 Excel 文件交给财务；无需登录业务系统，也无需逐笔上传附件。"),
        ("3", "财务上传", "财务打开网页，上传 Excel；可一次拖入多个业务员各自填好的 Excel，系统合并为同一批，自动读取所有工作表、逐行识别收款抬头，生成六份单证并校验。"),
        ("4", "预览修改", "点击任一单号查看六份资料；修改字段后保存，系统立即重新生成；确认无误可标记“已核对”。"),
        ("5", "批量导出", "按业务员筛选后一键导出该业务员全部单号的 ZIP；每个单号一个文件夹，含六份资料及单证信息。"),
    ]
    for num, title_txt, desc in steps:
        put(ws, r, 1, num, font_obj=font(13, True, WHITE), fill_obj=fill(COPPER), align=CENTER, border=BORDER)
        put(ws, r, 2, title_txt, font_obj=font(10, True, NAVY), fill_obj=fill(CREAM), align=LEFT, border=BORDER)
        ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=6)
        put(ws, r, 3, desc, font_obj=font(10, False, INK), align=LEFT, border=BORDER)
        ws.row_dimensions[r].height = 34
        r += 1

    r += 1
    section_title(ws, r, "二、四套收款抬头与收款账户（系统内置，生成单证时自动带入，业务不需要填写）", 6)
    r += 1
    head = ["工作表", "收款抬头（下拉值）", "卖方抬头", "合同收款账号", "发票收款账号", "银行信息（自动带入）"]
    for i, h in enumerate(head, start=1):
        put(ws, r, i, h, font_obj=font(10, True, WHITE), fill_obj=fill(NAVY_SOFT), align=CENTER, border=BORDER)
    r += 1
    for t in TEMPLATES:
        fam = FAMILIES[t["family"]]
        put(ws, r, 1, t["sheet"], font_obj=font(10, True, COPPER), fill_obj=fill(CREAM), align=CENTER, border=BORDER)
        put(ws, r, 2, t["name"], font_obj=font(10, True, NAVY), border=BORDER, align=LEFT)
        put(ws, r, 3, f"{fam['seller_name_cn']}\n{fam['seller_name_en']}", font_obj=font(9, False, INK), border=BORDER, align=LEFT)
        put(ws, r, 4, fam["contract_account"], font_obj=font(9, True, INK), border=BORDER, align=LEFT)
        put(ws, r, 5, fam["invoice_account"], font_obj=font(9, True, INK), border=BORDER, align=LEFT)
        put(ws, r, 6, f"{fam['bank_name']}\nSWIFT: {fam['swift_code']}  CNAPS: {fam['cnaps']}  邮编: {fam['postcode']}\n确认书: {fam['confirmation_recipient']}；承诺书: {fam['commitment_recipient']}", font_obj=font(9, False, INK), border=BORDER, align=LEFT)
        ws.row_dimensions[r].height = 72
        r += 1
    ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
    put(ws, r, 1, "自查说明：以上抬头与账户已按四个参考压缩包核对。参考样例“环球发票”的账户名曾误印为 CHANGSHA ZAOYI...，生成时系统按实际收款主体纠正为 Changsha Global Walker...；环球合同账户 431302888013002600913、发票账户 431899991010004221226 分别带入对应单据。", font_obj=font(9, False, COPPER), fill_obj=fill(CREAM), align=LEFT, border=BORDER)
    ws.row_dimensions[r].height = 42
    r += 2

    section_title(ws, r, "三、每个工作表怎么填（必读）", 6)
    r += 1
    rules = [
        "每行 = 一笔单号（一个合同号）；同一业务员的多笔单号写在同一张表的连续行或任意空行，系统按 Excel 行顺序生成，不会重排。",
        "四个工作表分别是：造谊-公司、造谊-个人、环球-个人、环球-公司。不同抬头请写在对应工作表；每行“收款抬头”列已预填本表模板。",
        "第 13 行是表头，第 14 行起是数据区（每表预留 200 行）；不要修改表头、固定抬头区和工作表名称。",
        "表头带 * 的列必填；灰色表头可留空，系统自动取默认值：发票号/提单号=合同号，业务员英文名=业务员，唛头=N/M，最终目的地=目的港，付款人=客户名称，确认书相对方=客户名称，确认书勾选=一致。",
        "客户类型（公司/个人）决定承诺书措辞：公司客户包含“付款公司没有公章、由负责人签字”的条款；个人客户不包含该条款。请按实际付款方填写。",
        "日期请用 2026-12-18 这类格式（单元格已设日期格式）；付款日期是实际收款日，出具日期是承诺书/确认书落款日，开船日期与提单签发日期可同日也可不同。",
        "金额请填纯数字，不要带 USD 或逗号；币种单独填。合同/发票金额用于发票和合同，实际到账金额用于承诺书和确认书，两者可以不同。",
        "客户国家（中文）、客户国家（英文）、目的地代码三项必须互相匹配（见“填写选项”工作表）；如目的国不在下拉列表中，可补充到“填写选项”。",
        "客户类型、客户国家三项、收款抬头、确认书勾选都能下拉选择。收款抬头改选其他模板时，系统按该行抬头切换卖方和账户，仍以收款抬头列为准。",
        "品名、包装数量、毛重、体积、唛头、船名航次、起运港、目的港会同时带入发票、合同、提单、装箱单；如一个单号含多种货物，请按报关/提单合并口径填写在同一行，避免拆行导致多套单证。",
        "不要插入图片、合并数据行或删除列；如误删表头，请重新下载模板。修改后保存为 .xlsx（不要另存为 .xls 或 .csv）。",
    ]
    for i, rule in enumerate(rules, start=1):
        put(ws, r, 1, i, font_obj=font(10, True, COPPER), align=Alignment(horizontal="center", vertical="top"), border=BORDER)
        ws.merge_cells(start_row=r, start_column=2, end_row=r, end_column=6)
        put(ws, r, 2, rule, font_obj=font(10, False, INK), align=LEFT_TOP, border=BORDER)
        ws.row_dimensions[r].height = 29 if len(rule) < 70 else 44
        r += 1
    r += 1

    section_title(ws, r, "四、字段清单（按工作表列顺序，共 " + str(NCOLS) + " 项）", 6)
    r += 1
    for i, h in enumerate(["序号", "列名", "是否必填", "填写说明 / 自动规则", "", ""], start=1):
        if i <= 4:
            put(ws, r, i, h, font_obj=font(10, True, WHITE), fill_obj=fill(NAVY_SOFT), align=CENTER, border=BORDER)
    ws.merge_cells(start_row=r, start_column=4, end_row=r, end_column=6)
    r += 1
    for i, f in enumerate(FIELDS, start=1):
        put(ws, r, 1, i, font_obj=font(9, False, MUTED), align=CENTER, border=BORDER)
        put(ws, r, 2, f["label"], font_obj=font(9, True, NAVY), align=LEFT, border=BORDER)
        needed = "必填" if f["required"] else "选填/自动"
        put(ws, r, 3, needed, font_obj=font(9, True, COPPER if f["required"] else MUTED), align=CENTER, border=BORDER)
        ws.merge_cells(start_row=r, start_column=4, end_row=r, end_column=6)
        put(ws, r, 4, f.get("hint") or ("必填。" if f["required"] else "选填。"), font_obj=font(9, False, INK), align=LEFT, border=BORDER)
        ws.row_dimensions[r].height = 27
        r += 1
    r += 1

    section_title(ws, r, "五、导出的 ZIP 里有什么", 6)
    r += 1
    zip_items = [
        ("文件夹", "每个单号一个文件夹：业务员姓名 / 合同号_客户名称 /（单号导出时直接是 合同号_客户名称 /）。"),
        ("六份单证", "形式发票 PI（xlsx）、销售合同（docx）、承诺书（docx）、款项性质确认书（docx）、提单（xlsx）、装箱单（docx）。"),
        ("命名规则", "合同号_单证名称_金额币种_v1.扩展名，例如 WKLEILA261211_形式发票PI_2054USD_v1.xlsx。"),
        ("单证信息", "单证信息.txt：逐项列出全部字段（含收款抬头、收款账号、客户、货物、日期、业务员等），便于核对与留档。"),
        ("批量导出", "在网页按业务员筛选后导出，ZIP 名称为 结汇资料_业务员_单数_日期.zip；可一次导出多个业务员，按业务员分文件夹。"),
    ]
    for k, v in zip_items:
        put(ws, r, 1, "", align=CENTER, border=BORDER)
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=2)
        put(ws, r, 1, k, font_obj=font(10, True, NAVY), fill_obj=fill(CREAM), align=LEFT, border=BORDER)
        ws.merge_cells(start_row=r, start_column=3, end_row=r, end_column=6)
        put(ws, r, 3, v, font_obj=font(10, False, INK), align=LEFT, border=BORDER)
        ws.row_dimensions[r].height = 32
        r += 1
    r += 1

    section_title(ws, r, "六、参考压缩包自查与版本信息", 6)
    r += 1
    notes = [
        "参考来源：1.造谊收款为公司模版.rar、2.造谊收款为个人模版.rar、4.环球收款为个人模版.rar、4.环球收款为公司模版.rar。每套各 6 份：PI、合同、承诺书、款项性质确认书、提单、装箱单。",
        "六份单证的全部可变字段均已在上述字段清单中覆盖；没有字段需要业务在网页中另行补录。",
        "输出文本统一为 UTF-8 与 Office Open XML 标准格式；文件名保留中文单证名、单号与金额，Excel、WPS 打开不乱码。",
        "版本：v1.0（2026-12-23）。修改本模板前请先备份；如需新增字段请同步更新网页。",
    ]
    for note in notes:
        ws.merge_cells(start_row=r, start_column=1, end_row=r, end_column=6)
        put(ws, r, 1, "• " + note, font_obj=font(9, False, MUTED), align=LEFT_TOP, border=BORDER)
        ws.row_dimensions[r].height = 28
        r += 1

    ws.freeze_panes = "A4"
    ws.sheet_properties.pageSetUpPr.fitToPage = True
    ws.page_setup.orientation = "landscape"
    ws.page_setup.paperSize = ws.PAPERSIZE_A4
    ws.page_setup.fitToWidth = 1
    ws.page_setup.fitToHeight = 0
    ws.print_area = f"A1:F{r}"
    return ws


def build_workbook(sample_rows=None, title="结汇资料业务信息表（Excel 模板）", with_instructions=True):
    wb = Workbook()
    wb.remove(wb.active)
    if with_instructions:
        build_instructions_sheet(wb)
    sample_by_tpl = {}
    for s in (sample_rows or []):
        sample_by_tpl.setdefault(s.get("template"), []).append(s)
    for t in TEMPLATES:
        rows = sample_by_tpl.get(t["code"], [])
        build_order_sheet(wb, t, sample=rows[0] if rows else None)
    build_options_sheet(wb)
    wb.active = 0 if with_instructions else 1
    wb.properties.title = title
    wb.properties.subject = "结汇资料业务信息表"
    wb.properties.creator = "Global Vertical"
    wb.properties.description = "业务填写模板；财务上传到结汇资料批量工作台生成六份单证。"
    wb.calculation.fullCalcOnLoad = True
    return wb


def main():
    PUBLIC.mkdir(parents=True, exist_ok=True)
    out_dir = ROOT.parent / "deliverables"
    out_dir.mkdir(exist_ok=True)
    blank = build_workbook(sample_rows=None, title="结汇资料业务信息表（Excel 模板）")
    blank_path = PUBLIC / "template.xlsx"
    blank.save(blank_path)
    example = build_workbook(sample_rows=SAMPLES, title="结汇资料业务信息表（填写示例）")
    example_path = PUBLIC / "example.xlsx"
    example.save(example_path)
    for src, name in [
        (blank_path, "结汇资料业务信息表_模板.xlsx"),
        (example_path, "结汇资料业务信息表_填写示例.xlsx"),
    ]:
        (out_dir / name).write_bytes(src.read_bytes())
    print(json.dumps({
        "blank": str(blank_path), "example": str(example_path),
        "deliverables": [str(out_dir / "结汇资料业务信息表_模板.xlsx"), str(out_dir / "结汇资料业务信息表_填写示例.xlsx")],
        "fields": NCOLS, "templates": [t["name"] for t in TEMPLATES],
    }, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
