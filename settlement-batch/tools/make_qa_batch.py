# -*- coding: utf-8 -*-
"""Build the 9-order QA workbook, its invalid variant and two split files.

Uses the same generator as the public template (tracker-order A:T after the
optional channel-freight column was removed + supplemental U:AN + separate
收款明细).  All QA orders are USD unless explicitly noted.
"""
from __future__ import annotations

import json
from copy import deepcopy
from pathlib import Path

from openpyxl import load_workbook

from generate_excel import build_workbook

ROOT = Path(__file__).resolve().parents[1]
CFG = json.loads((ROOT / "shared/config.json").read_text(encoding="utf-8"))
BASE = json.loads((ROOT / "shared/samples.json").read_text(encoding="utf-8"))
BASE_BY_TEMPLATE = {s["template"]: s for s in BASE}
SHEETS = {t["code"]: t["sheet"] for t in CFG["templates"]}


def variant(code: str, **overrides):
    s = deepcopy(BASE_BY_TEMPLATE[code])
    s.update(overrides)
    for key in ("buyer_contact", "net_weight", "business_amount"):
        s.pop(key, None)
    return s


extra = {
    "zaoyi_company": [
        variant(
            "zaoyi_company",
            contract_no="WKLEILA270102", invoice_no="WKLEILA270102", bl_no="WKLEILA270102",
            contract_date="2026-12-18", invoice_date="2026-12-18", shipment_date="2026-12-20",
            bill_issue_date="2026-12-20", payment_date="2026-12-22", issue_date="2026-12-22",
            buyer_name="GOLDEN HARBOR LLC", buyer_address="88 Birch Lane, Seattle, WA 98101, USA",
            buyer_phone="+1 206 555 0188", responsible_person="Mia Chen", payer_name="GOLDEN HARBOR LLC",
            country="美国", transport_mode="海运", goods_description="Ceramic mugs",
            package_qty="40 CTNS", gross_weight="880 KGS", volume="9 CBM",
            payments=[{"date": "2026-12-22", "amount": 1234.5, "fee": 0}],
            confirmation_counterparty="GOLDEN HARBOR LLC", pol="YANTIAN,CHINA", pod="SEATTLE,USA",
            bl_final_destination="SEATTLE,USA", vessel_voyage="OOCL VANCOUVER 023E",
        ),
        variant(
            "zaoyi_company",
            sales_name="王五", sales_name_en="Leo Wang", sales_phone="+86 138 0013 8000",
            sales_id_no="430102199001011234", contract_no="WKWANG261230", invoice_no="WKWANG261230",
            bl_no="WKWANG261230", contract_date="2026-12-01", invoice_date="2026-12-01",
            shipment_date="2026-12-05", bill_issue_date="2026-12-05", payment_date="2026-12-08",
            issue_date="2026-12-09", buyer_name="NORTH STAR PTY LTD",
            buyer_address="12 Harbour Road, Sydney NSW 2000, Australia", buyer_phone="+61 2 5550 1200",
            responsible_person="Ella Wong", payer_name="NORTH STAR PTY LTD", country="澳大利亚",
            transport_mode="海运", goods_description="LED desk lamps", package_qty="15 CTNS",
            gross_weight="320 KGS", volume="4 CBM",
            payments=[{"date": "2026-12-08", "amount": 560, "fee": 0}],
            confirmation_counterparty="NORTH STAR PTY LTD", pol="SHEKOU,CHINA", pod="SYDNEY,AUSTRALIA",
            bl_final_destination="SYDNEY,AUSTRALIA", vessel_voyage="CMA CGM TROCADERO 0FL9S",
        ),
    ],
    "zaoyi_personal": [
        variant(
            "zaoyi_personal",
            contract_no="WKLEANN270103", invoice_no="WKLEANN270103", bl_no="WKLEANN270103",
            contract_date="2026-12-20", invoice_date="2026-12-20", shipment_date="2026-12-22",
            bill_issue_date="2026-12-22", payment_date="2026-12-23", issue_date="2026-12-23",
            buyer_name="RIVER LIGHT PTY LTD", buyer_address="9 Riverside Drive, Brisbane QLD 4000, Australia",
            buyer_phone="+61 7 5550 3000", responsible_person="Noah Li", payer_name="RIVER LIGHT PTY LTD",
            country="澳大利亚", transport_mode="海运", goods_description="Bamboo storage baskets",
            package_qty="60 CTNS", gross_weight="640 KGS", volume="8.5 CBM",
            payments=[{"date": "2026-12-23", "amount": 1500, "fee": 0}],
            confirmation_counterparty="RIVER LIGHT PTY LTD", pol="SHEKOU,CHINA", pod="BRISBANE,AUSTRALIA",
            bl_final_destination="BRISBANE,AUSTRALIA", vessel_voyage="OOCL BRISBANE 016S",
        ),
    ],
    "global_personal": [
        variant(
            "global_personal",
            contract_no="WKLUNA270104Z-2", invoice_no="WKLUNA270104Z-2", bl_no="WKLUNA270104Z-2",
            contract_date="2026-12-19", invoice_date="2026-12-19", shipment_date="2026-12-21",
            bill_issue_date="2026-12-21", payment_date="2026-12-22", issue_date="2026-12-22",
            buyer_name="LI WEI", buyer_address="22 George Street, Melbourne VIC 3000, Australia",
            buyer_phone="+61 411 000 222", responsible_person="LI WEI", payer_name="LI WEI",
            country="澳大利亚", transport_mode="海运", goods_description="LED strip lights",
            package_qty="5 CTNS", gross_weight="55 KGS", volume="0.62 CBM",
            payments=[{"date": "2026-12-22", "amount": 99.5, "fee": 0}],
            confirmation_counterparty="LI WEI", pol="SHEKOU,CHINA", pod="MELBOURNE,AUSTRALIA",
            bl_final_destination="MELBOURNE,AUSTRALIA", vessel_voyage="SINOTRANS SHANGHAI 009S",
        ),
    ],
    "global_company": [
        variant(
            "global_company",
            contract_no="WKJEAN270105", invoice_no="WKJEAN270105", bl_no="WKJEAN270105",
            contract_date="2026-12-17", invoice_date="2026-12-17", shipment_date="2026-12-19",
            bill_issue_date="2026-12-19", payment_date="2026-12-22", issue_date="2026-12-22",
            buyer_name="PACIFIC PARTS PTY LTD",
            buyer_address="45 Port Road, Adelaide SA 5000, Australia", buyer_phone="+61 8 5550 4100",
            responsible_person="Liam Smith", payer_name="PACIFIC PARTS PTY LTD", country="澳大利亚",
            transport_mode="海运", goods_description="Auto spare parts", package_qty="18 PKG",
            gross_weight="1750 KGS", volume="12 CBM",
            # one receipt with a fee: contract/commitment 4500, invoice/confirmation 4490
            payments=[{"date": "2026-12-22", "amount": 4490, "fee": 10}],
            confirmation_counterparty="PACIFIC PARTS PTY LTD", pol="YANTIAN,CHINA", pod="ADELAIDE,AUSTRALIA",
            bl_final_destination="ADELAIDE,AUSTRALIA", vessel_voyage="COSCO SHIPPING ARIES 052W",
        ),
    ],
}

# Preserve sheet order, base sample then extras on each sheet.
expected = []
for t in CFG["templates"]:
    code = t["code"]
    expected.append(BASE_BY_TEMPLATE[code])
    expected.extend(extra.get(code, []))

out_dir = ROOT / "qa-input"
out_dir.mkdir(exist_ok=True)
batch = out_dir / "batch-9.xlsx"
build_workbook(expected, title="QA batch-9").save(batch)
(batch.with_suffix(".json")).write_text(json.dumps(expected, ensure_ascii=False, indent=2), encoding="utf-8")

# Deliberately broken workbook: 李思's second order loses the customer phone.
bad = load_workbook(batch)
ws = bad[SHEETS["zaoyi_company"]]
# row 3 = base 李思 order, row 4 = WKLEILA270102 (李思's second order)
for col in range(1, ws.max_column + 1):
    if ws.cell(2, col).value == "电话*":
        ws.cell(4, col).value = None
        break
bad_path = out_dir / "batch-9-invalid.xlsx"
bad.save(bad_path)

# Two separate files, as if two groups of salespeople sent their own Excel copies.
multi_a = [s for s in expected if s["sales_name"] in ("李思", "王五")]
multi_b = [s for s in expected if s["sales_name"] in ("潘芳", "袁巧", "李琴")]
build_workbook(multi_a, title="QA multi-a").save(out_dir / "multi-a.xlsx")
build_workbook(multi_b, title="QA multi-b").save(out_dir / "multi-b.xlsx")

print(batch, batch.stat().st_size, "orders", len(expected))
print(bad_path, bad_path.stat().st_size, "invalid sample")
print("multi-a", len(multi_a), "multi-b", len(multi_b))
