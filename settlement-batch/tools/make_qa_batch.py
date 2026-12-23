# -*- coding: utf-8 -*-
"""Build a multi-order QA workbook (one salesperson owns several orders)."""
import json
from copy import deepcopy
from datetime import datetime
from pathlib import Path
from openpyxl import load_workbook

ROOT = Path(__file__).resolve().parents[1]
CFG = json.loads((ROOT / "shared/config.json").read_text(encoding="utf-8"))
BASE = {s["template"]: s for s in json.loads((ROOT / "shared/samples.json").read_text(encoding="utf-8"))}
FIELDS = CFG["fields"]
SHEETS = {t["code"]: t["sheet"] for t in CFG["templates"]}
HEADER_ROW = 13
DATA_START = 14


def variant(template, **over):
    s = deepcopy(BASE[template])
    s.update(over)
    return s


extra = {
    "zaoyi_company": [
        variant("zaoyi_company", contract_no="WKLEILA270102", invoice_no="WKLEILA270102", bl_no="WKLEILA270102",
                contract_date="2026-12-18", invoice_date="2026-12-18", shipment_date="2026-12-20", bill_issue_date="2026-12-20",
                payment_date="2026-12-22", issue_date="2026-12-22", buyer_name="GOLDEN HARBOR LLC",
                buyer_address="88 Birch Lane, Seattle, WA 98101, USA", buyer_phone="+1 206 555 0188", buyer_contact="Mia Chen",
                responsible_person="Mia Chen", payer_name="GOLDEN HARBOR LLC", goods_description="Ceramic mugs",
                package_qty="40 CTNS", gross_weight="880 KGS", volume="9 CBM", business_amount=1234.5, received_amount=1234.5,
                confirmation_counterparty="GOLDEN HARBOR LLC", pol="YANTIAN,CHINA", pod="SEATTLE,USA",
                bl_final_destination="SEATTLE,USA", vessel_voyage="OOCL VANCOUVER 023E"),
        variant("zaoyi_company", sales_name="王五", sales_name_en="Leo Wang", sales_phone="+86 138 0013 8000",
                sales_id_no="430102199001011234", contract_no="WKWANG261230", invoice_no="WKWANG261230", bl_no="WKWANG261230",
                contract_date="2026-12-01", invoice_date="2026-12-01", shipment_date="2026-12-05", bill_issue_date="2026-12-05",
                payment_date="2026-12-08", issue_date="2026-12-09", buyer_name="NORTH STAR PTY LTD",
                buyer_address="12 Harbour Road, Sydney NSW 2000, Australia", buyer_phone="+61 2 5550 1200",
                buyer_contact="Ella Wong", responsible_person="Ella Wong", payer_name="NORTH STAR PTY LTD",
                country_cn="澳大利亚", country_en="Australia", destination_label="AUS", goods_description="LED desk lamps",
                package_qty="15 CTNS", gross_weight="320 KGS", volume="4 CBM", business_amount=560, received_amount=560,
                confirmation_counterparty="NORTH STAR PTY LTD", pol="SHEKOU,CHINA", pod="SYDNEY,AUSTRALIA",
                bl_final_destination="SYDNEY,AUSTRALIA", vessel_voyage="CMA CGM TROCADERO 0FL9S"),
    ],
    "zaoyi_personal": [
        variant("zaoyi_personal", contract_no="WKLEANN270103", invoice_no="WKLEANN270103", bl_no="WKLEANN270103",
                contract_date="2026-12-20", invoice_date="2026-12-20", shipment_date="2026-12-22", bill_issue_date="2026-12-22",
                payment_date="2026-12-23", issue_date="2026-12-23", buyer_name="RIVER LIGHT PTY LTD",
                buyer_address="9 Riverside Drive, Brisbane QLD 4000, Australia", buyer_phone="+61 7 5550 3000",
                buyer_contact="Noah Li", responsible_person="Noah Li", payer_name="RIVER LIGHT PTY LTD",
                goods_description="Bamboo storage baskets", package_qty="60 CTNS", gross_weight="640 KGS", volume="8.5 CBM",
                business_amount=1500, received_amount=1500, confirmation_counterparty="RIVER LIGHT PTY LTD",
                pol="SHEKOU,CHINA", pod="BRISBANE,AUSTRALIA", bl_final_destination="BRISBANE,AUSTRALIA",
                vessel_voyage="OOCL BRISBANE 016S"),
    ],
    "global_personal": [
        variant("global_personal", contract_no="WKLUNA270104Z-2", invoice_no="WKLUNA270104Z-2", bl_no="WKLUNA270104Z-2",
                contract_date="2026-12-19", invoice_date="2026-12-19", shipment_date="2026-12-21", bill_issue_date="2026-12-21",
                payment_date="2026-12-22", issue_date="2026-12-22", buyer_name="LI WEI",
                buyer_address="22 George Street, Melbourne VIC 3000, Australia", buyer_phone="+61 411 000 222",
                buyer_contact="LI WEI", responsible_person="LI WEI", payer_name="LI WEI",
                goods_description="LED strip lights", package_qty="5 CTNS", gross_weight="55 KGS", volume="0.62 CBM",
                business_amount=99.5, received_amount=99.5, confirmation_counterparty="LI WEI",
                pol="SHEKOU,CHINA", pod="MELBOURNE,AUSTRALIA", bl_final_destination="MELBOURNE,AUSTRALIA",
                vessel_voyage="SINOTRANS SHANGHAI 009S"),
    ],
    "global_company": [
        variant("global_company", contract_no="WKJEAN270105", invoice_no="WKJEAN270105", bl_no="WKJEAN270105",
                contract_date="2026-12-17", invoice_date="2026-12-17", shipment_date="2026-12-19", bill_issue_date="2026-12-19",
                payment_date="2026-12-21", issue_date="2026-12-21", buyer_name="PACIFIC PARTS PTY LTD",
                buyer_address="45 Port Road, Adelaide SA 5000, Australia", buyer_phone="+61 8 5550 4100",
                buyer_contact="Liam Smith", responsible_person="Liam Smith", payer_name="PACIFIC PARTS PTY LTD",
                goods_description="Auto spare parts", package_qty="18 PKG", gross_weight="1750 KGS", volume="12 CBM",
                business_amount=4500, received_amount=4500, confirmation_counterparty="PACIFIC PARTS PTY LTD",
                pol="YANTIAN,CHINA", pod="ADELAIDE,AUSTRALIA", bl_final_destination="ADELAIDE,AUSTRALIA",
                vessel_voyage="COSCO SHIPPING ARIES 052W"),
    ],
}


def row_for(ws, sample):
    for col in range(1, ws.max_column + 1):
        header = ws.cell(HEADER_ROW, col).value
        if header is None:
            continue
        key = next((f["key"] for f in FIELDS if f["label"] == header), None)
        if not key or key not in sample:
            continue
        cell = ws.cell(row=0, column=col) if False else None
        v = sample[key]
        if v is None or v == "":
            val = None
        elif next(f for f in FIELDS if f["key"] == key)["type"] == "date":
            val = datetime.strptime(v, "%Y-%m-%d")
        elif next(f for f in FIELDS if f["key"] == key)["type"] == "number":
            val = float(v)
        else:
            val = v
        yield col, val


src = ROOT / "public/example.xlsx"
out = ROOT / "qa-input/batch-9.xlsx"
out.parent.mkdir(exist_ok=True)
wb = load_workbook(src)
for code, samples in extra.items():
    ws = wb[SHEETS[code]]
    start = DATA_START + 1  # existing sample occupies row 14
    for i, sample in enumerate(samples):
        r = start + i
        for col, val in row_for(ws, sample):
            ws.cell(r, col).value = val
wb.save(out)
expected = []
for t in CFG["templates"]:
    code = t["code"]
    expected.append(BASE[code])
    expected.extend(extra.get(code, []))
(out.with_suffix(".json")).write_text(json.dumps(expected, ensure_ascii=False, indent=2), encoding="utf-8")

# A deliberately broken workbook for the blocking-validation UI test:
# second order of 李思 loses its customer phone and gets a mismatched country code.
bad = load_workbook(out)
ws = bad[SHEETS["zaoyi_company"]]
headers = {ws.cell(HEADER_ROW, c).value: c for c in range(1, ws.max_column + 1)}
ws.cell(DATA_START + 1, headers["客户电话*"]).value = None
ws.cell(DATA_START + 1, headers["目的地代码*"]).value = "SYD"
bad_out = out.with_name("batch-9-invalid.xlsx")
bad.save(bad_out)
print(out, out.stat().st_size, "orders", len(expected))
print(bad_out, bad_out.stat().st_size, "invalid sample")


def write_new_workbook(orders_sample, out_path):
    """Create a fresh workbook from the blank template and fill selected orders."""
    wb2 = load_workbook(ROOT / "public/template.xlsx")
    counters = {}
    for sample in orders_sample:
        code = sample["template"]
        ws2 = wb2[SHEETS[code]]
        r = counters.get(code, DATA_START)
        counters[code] = r + 1
        for col, val in row_for(ws2, sample):
            ws2.cell(r, col).value = val
    wb2.save(out_path)


# Two separate files, as if two groups of salespeople sent their own Excel copies.
multi_a = [s for s in expected if s["sales_name"] in ("李思", "王五")]
multi_b = [s for s in expected if s["sales_name"] in ("潘芳", "袁巧", "李琴")]
write_new_workbook(multi_a, out.with_name("multi-a.xlsx"))
write_new_workbook(multi_b, out.with_name("multi-b.xlsx"))
print("multi-a", len(multi_a), "multi-b", len(multi_b))
