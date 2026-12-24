#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Build the shared Air Waybill (空运提单) XLSX template.

Source: E:\\结汇资料\\参考数据\\51USD 空运提单.xls (or a converted .xlsx).
The original .xls is converted with WPS Office so the official layout, merged
cells, shapes, print setup and all other drawing objects are preserved.

Important: ExcelJS/openpyxl both drop the many drawing shapes used by this
IATA-style form.  Instead of rewriting the workbook with a spreadsheet library,
this script edits only the cell targets in the OOXML inside the original ZIP.

The generated cells contain special placeholders such as {{air_pieces}}.  At
document-generation time a tiny OOXML filler (src/domain/xlsx-template.js)
substitutes those strings in xl/sharedStrings.xml, again preserving every
other part of the workbook byte-for-byte.

Cell mapping (based on the user-supplied 51USD 空运提单.xls):
  B7  Shipper name             Company name:{{seller_name_en}}
  B13 Consignee block          {{buyer_name}} / Attn / address / TEL
  B19 Issuing carrier agent    {{air_agent_city}} (CHANGSHA)
  B25 Airport of departure     {{air_departure}}
  A27 "to"                      {{destination_label}}
  E27 Routing/destination       {{air_routing}} (CN-AUS)
  B29 Airport of destination   {{air_destination}}
  K29 Flight/date              {{vessel_voyage}}
  B34 No. of pieces            {{air_pieces}}
  C34 Gross weight             {{air_gross_weight}}
  E34 kg/lb                    {{air_weight_unit}} (K)
  G34 Rate class               {{air_rate_class}} (Q)
  H34 Commodity                {{goods_description}}
  M34 Chargeable weight        {{air_chargeable_weight}}
  Q34 Rate/Charge              {{air_rate_charge}}
  AD34 Nature and quantity     {{air_nature}}
"""
from __future__ import annotations

import re
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "templates" / "air_waybill.xlsx"
DEFAULT_SRC = Path(r"E:\结汇资料\参考数据\51USD 空运提单.xls")


def convert_xls_to_xlsx(src: Path, dst: Path) -> None:
    ps = (
        "$ErrorActionPreference='Stop';"
        "$e=New-Object -ComObject KET.Application;"
        "$e.Visible=$false; $e.DisplayAlerts=$false;"
        f"$wb=$e.Workbooks.Open('{str(src)}',$false,$true);"
        f"$wb.SaveAs('{str(dst)}',51); $wb.Close($false); $e.Quit();"
    )
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], check=True, timeout=180)


# Cell -> literal placeholder text (must contain at least one {{token}}).
TARGETS = {
    "B7": "Company name:{{seller_name_en}}",
    "B13": "{{buyer_name}}\nAttn: {{responsible_person}}\n{{buyer_address}}\nTEL: {{buyer_phone}}",
    "B19": "{{air_agent_city}}",
    "B25": "{{air_departure}}",
    "A27": "{{destination_label}}",
    "E27": "{{air_routing}}",
    "B29": "{{air_destination}}",
    "K29": "{{vessel_voyage}}",
    "B34": "{{air_pieces}}",
    "C34": "{{air_gross_weight}}",
    "E34": "{{air_weight_unit}}",
    "G34": "{{air_rate_class}}",
    "H34": "{{goods_description}}",
    "M34": "{{air_chargeable_weight}}",
    "Q34": "{{air_rate_charge}}",
    "AD34": "{{air_nature}}",
}


def replace_cell(xml: str, addr: str, shared_index: int) -> str:
    # Match the complete cell element (either self-closing or with a body).
    pat = re.compile(r'<c r="' + re.escape(addr) + r'"(?P<attrs>(?:\s[^>]*?)?)(?:/>|>(?P<body>.*?)</c>)', re.S)
    m = pat.search(xml)
    if not m:
        raise SystemExit(f"Cell {addr} not found in worksheet XML")
    attrs = m.group("attrs") or ""
    # Remove an old type attribute and force shared-string type.
    attrs = re.sub(r'\s+t="[^"]*"', "", attrs)
    cell = f'<c r="{addr}"{attrs} t="s"><v>{shared_index}</v></c>'
    return xml[:m.start()] + cell + xml[m.end():]


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SRC
    if not src.exists():
        raise SystemExit(f"Source not found: {src}")
    tmp = Path(tempfile.mkdtemp(prefix="gv-air-"))
    try:
        xlsx = src
        if src.suffix.lower() == ".xls":
            xlsx = tmp / "air.xlsx"
            convert_xls_to_xlsx(src, xlsx)
        with zipfile.ZipFile(xlsx) as z:
            entries = {name: z.read(name) for name in z.namelist()}
        ss_name = "xl/sharedStrings.xml"
        sheet_name = "xl/worksheets/sheet1.xml"
        if ss_name not in entries or sheet_name not in entries:
            raise SystemExit("Source workbook does not have the expected sharedStrings/sheet1 parts")

        ss_xml = entries[ss_name].decode("utf-8")
        sheet_xml = entries[sheet_name].decode("utf-8")

        # Append one new shared-string entry per target cell, then point that cell at it.
        new_entries = []
        next_index = len(re.findall(r"<si(?:\s[^>]*)?>", ss_xml))
        for addr, placeholder in TARGETS.items():
            text = escape(placeholder)
            new_entries.append(f'<si><t xml:space="preserve">{text}</t></si>')
            sheet_xml = replace_cell(sheet_xml, addr, next_index)
            next_index += 1
        ss_xml = ss_xml.replace("</sst>", "".join(new_entries) + "</sst>")

        unique_count = len(re.findall(r"<si(?:\s[^>]*)?>", ss_xml))
        string_refs = len(re.findall(r't="s"', sheet_xml))
        ss_xml = re.sub(r'count="\d+"', f'count="{string_refs}"', ss_xml, count=1)
        ss_xml = re.sub(r'uniqueCount="\d+"', f'uniqueCount="{unique_count}"', ss_xml, count=1)

        entries[ss_name] = ss_xml.encode("utf-8")
        entries[sheet_name] = sheet_xml.encode("utf-8")

        # Do not leave sample-specific text visible in any part of the package.
        # (The targeted original strings are simply left unreferenced in the
        # shared-string table; they are not displayed by Excel.)
        OUT.parent.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED) as z:
            for name, data in entries.items():
                z.writestr(name, data)

        # Sanity checks against the raw XML.
        with zipfile.ZipFile(OUT) as z:
            got_sheet = z.read(sheet_name).decode("utf-8")
            got_ss = z.read(ss_name).decode("utf-8")
        for addr in TARGETS:
            if f'<c r="{addr}"' not in got_sheet:
                raise SystemExit(f"Missing target cell after write: {addr}")
        for _, placeholder in TARGETS.items():
            if escape(placeholder) not in got_ss:
                raise SystemExit(f"Placeholder missing in sharedStrings: {placeholder}")
        print(f"Built {OUT} ({OUT.stat().st_size} bytes), cells={len(TARGETS)}, sheet_chars={len(got_sheet)}, shared_chars={len(got_ss)}")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
