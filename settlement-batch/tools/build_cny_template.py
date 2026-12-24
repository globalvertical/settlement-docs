#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""Build the shared CNY statement DOCX template from the user-supplied bank form.

Source: E:\\结汇资料\\参考数据\\跨境业务人民币结算收款说明.doc (or a .docx copy).
The source .doc is converted with local WPS (KWPS.Application) when needed.

Placeholders inserted:
  {{payment_date_cny_form}}  {{seller_name_cn}}  {{seller_credit_code}}
  {{received_amount_cny_form}}  {{cny_bop_code}}  {{cny_remark}}
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from docx import Document

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "public" / "templates" / "cny_statement.docx"
DEFAULT_SRC = Path(r"E:\结汇资料\参考数据\跨境业务人民币结算收款说明.doc")


def convert_doc_to_docx(src: Path, dst: Path) -> None:
    ps = (
        "$ErrorActionPreference='Stop';"
        "$w=New-Object -ComObject KWPS.Application;"
        "$w.Visible=$false; $w.DisplayAlerts=0;"
        f"$d=$w.Documents.Open('{str(src)}',$false,$true);"
        f"$d.SaveAs2('{str(dst)}',16); $d.Close(0); $w.Quit();"
    )
    subprocess.run(["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps], check=True, timeout=120)


def iter_block_paragraphs(container, seen_cells=None):
    if seen_cells is None:
        seen_cells = set()
    for p in container.paragraphs:
        yield p
    for t in container.tables:
        for row in t.rows:
            for cell in row.cells:
                key = id(cell._tc)
                if key in seen_cells:
                    continue
                seen_cells.add(key)
                yield from iter_block_paragraphs(cell, seen_cells)


def all_paragraphs(doc):
    yield from iter_block_paragraphs(doc)
    for sec in doc.sections:
        for part in (sec.header, sec.footer):
            yield from iter_block_paragraphs(part)


def replace_in_paragraph(p, old: str, new: str) -> int:
    if not old:
        return 0
    count = 0
    while True:
        full = "".join(r.text for r in p.runs)
        idx = full.find(old)
        if idx < 0:
            return count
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
        count += 1


def set_para_text(p, text: str) -> None:
    if not p.runs:
        p.add_run(text)
        return
    first = p.runs[0]
    first.text = text
    for r in p.runs[1:]:
        r._element.getparent().remove(r._element)


def main():
    src = Path(sys.argv[1]) if len(sys.argv) > 1 else DEFAULT_SRC
    if not src.exists():
        raise SystemExit(f"Source not found: {src}")
    tmp = Path(tempfile.mkdtemp(prefix="gv-cny-"))
    try:
        docx = src
        if src.suffix.lower() == ".doc":
            docx = tmp / "source.docx"
            convert_doc_to_docx(src, docx)
        doc = Document(str(docx))
        paras = list(all_paragraphs(doc))
        # Date paragraph (center) -> placeholder; the example date is 2026年9月1日.
        for p in paras:
            if p.text.strip().startswith("收款日期"):
                set_para_text(p, "收款日期：{{payment_date_cny_form}}")
                break
        replacements = [
            ("长沙造谊进出口贸易有限公司", "{{seller_name_cn}}"),
            ("91430105MA4L18LP9E", "{{seller_credit_code}}"),
            ("15153.07", "{{received_amount_cny_form}}"),
            ("222011", "{{cny_bop_code}}"),
        ]
        for old, new in replacements:
            for p in list(all_paragraphs(doc)):
                if old in p.text:
                    replace_in_paragraph(p, old, new)
        # The 备注 cell is empty in the reference: append a placeholder for
        # multi-receipt details. Replace the whole paragraph (the new text
        # contains the old string, so a loop-based replace would not terminate).
        for p in list(all_paragraphs(doc)):
            if p.text.strip() == "备注：":
                set_para_text(p, "备注：{{cny_remark}}")
                break
        OUT.parent.mkdir(parents=True, exist_ok=True)
        doc.save(str(OUT))

        # Verify against the raw WordprocessingML (python-docx repeats merged
        # cells and proxies can make paragraph-level de-duplication unreliable).
        import re
        import zipfile
        with zipfile.ZipFile(OUT) as z:
            xml = z.read("word/document.xml").decode("utf-8", "replace")
        txt = "".join(re.findall(r"<w:t[^>]*>([^<]*)</w:t>", xml))
        expected = [
            "{{payment_date_cny_form}}", "{{seller_name_cn}}", "{{seller_credit_code}}",
            "{{received_amount_cny_form}}", "{{cny_bop_code}}", "{{cny_remark}}",
        ]
        missing = [x for x in expected if x not in txt]
        leftover = [x for x in ["长沙造谊进出口贸易有限公司", "91430105MA4L18LP9E", "15153.07", "222011"] if x in txt]
        if missing or leftover:
            raise SystemExit(f"Template verification failed. missing={missing} leftover={leftover}")
        print("Built", OUT, "bytes", OUT.stat().st_size)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


if __name__ == "__main__":
    main()
