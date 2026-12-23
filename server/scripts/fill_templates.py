#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
模板套填脚本（供 Node 模板引擎调用）
用法: python fill_templates.py payload.json
payload: { "jobs": [ { "doc_type": "...", "format": "docx|xlsx|html|pdf", "template_path": "...", "out_path": "...", "data": {token: value} } ] }
"""
import sys, json, re
from pathlib import Path
from docx import Document
import openpyxl
import fitz  # PyMuPDF

TOKEN_RE = re.compile(r"\{\{([a-zA-Z0-9_]+)\}\}")


def _iter_paras(container, seen_cells=None):
    if seen_cells is None:
        seen_cells = []
    for p in container.paragraphs:
        yield p
    for t in container.tables:
        for row in t.rows:
            for cell in row.cells:
                if cell._tc in seen_cells:
                    continue
                seen_cells.append(cell._tc)
                yield from _iter_paras(cell, seen_cells)


def all_paras(doc):
    seen = []
    for p in _iter_paras(doc):
        if p._p in seen:
            continue
        seen.append(p._p)
        yield p
    for sec in doc.sections:
        for part in (sec.header, sec.footer):
            for p in _iter_paras(part):
                if p._p in seen:
                    continue
                seen.append(p._p)
                yield p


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


def fill_docx(template_path, out_path, data):
    doc = Document(str(template_path))
    n = 0
    for p in all_paras(doc):
        if "{{" not in p.text:
            continue
        while True:
            full = "".join(r.text for r in p.runs)
            m = TOKEN_RE.search(full)
            if not m:
                break
            key = m.group(1)
            val = "" if data.get(key) is None else str(data.get(key))
            if not _replace_once(p, m.group(0), val):
                break
            n += 1
    doc.save(str(out_path))
    return n


def fill_xlsx(template_path, out_path, data):
    wb = openpyxl.load_workbook(str(template_path))
    n = 0
    for ws in wb.worksheets:
        for row in ws.iter_rows():
            for c in row:
                if isinstance(c.value, str) and "{{" in c.value:
                    def sub(m):
                        nonlocal n
                        n += 1
                        key = m.group(1)
                        return "" if data.get(key) is None else str(data.get(key))
                    c.value = TOKEN_RE.sub(sub, c.value)
    wb.save(str(out_path))
    return n


def fill_html(template_path, out_path, data):
    text = Path(template_path).read_text(encoding="utf-8", errors="replace")
    n = 0
    def sub(m):
        nonlocal n
        n += 1
        key = m.group(1)
        return "" if data.get(key) is None else str(data.get(key))
    text = TOKEN_RE.sub(sub, text)
    Path(out_path).write_text(text, encoding="utf-8")
    return n


def fill_pdf(template_path, out_path, data):
    doc = fitz.open(template_path)
    n = 0
    for page in doc:
        for m in list(TOKEN_RE.finditer(page.get_text())):
            token, key = m.group(0), m.group(1)
            val = "" if data.get(key) is None else str(data.get(key))
            for rect in page.search_for(token):
                page.add_redact_annot(rect, fill=False)
                page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE, graphics=fitz.PDF_REDACT_LINE_ART_NONE)
                fs = max(5.5, min(12, rect.height * 0.72))
                font = "china-s" if re.search(r"[\u4e00-\u9fff]", val) else "helv"
                page.insert_text((rect.x0 + 0.5, rect.y1 - rect.height * 0.18), val, fontsize=fs, fontname=font, color=(0, 0, 0))
                n += 1
    doc.save(out_path, garbage=3, deflate=True)
    return n


def main():
    payload = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    results = []
    for job in payload.get("jobs", []):
        fmt = job["format"]
        tp, op, data = job["template_path"], job["out_path"], job.get("data", {})
        Path(op).parent.mkdir(parents=True, exist_ok=True)
        if fmt == "docx":
            n = fill_docx(tp, op, data)
        elif fmt == "xlsx":
            n = fill_xlsx(tp, op, data)
        elif fmt in ("html", "htm"):
            n = fill_html(tp, op, data)
        elif fmt == "pdf":
            n = fill_pdf(tp, op, data)
        else:
            raise ValueError(f"unsupported format {fmt}")
        results.append({"doc_type": job.get("doc_type"), "out_path": op, "replacements": n})
    print(json.dumps({"ok": True, "results": results}, ensure_ascii=False))


if __name__ == "__main__":
    main()
