#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""解析上传模板文件中的 {{placeholder}} 占位符。用法: python parse_placeholders.py file."""
import sys, re, json, warnings
from pathlib import Path
warnings.filterwarnings("ignore")
TOKEN_RE = re.compile(r"\{\{([a-zA-Z0-9_]+)\}\}")


def main():
    p = Path(sys.argv[1])
    ext = p.suffix.lower().lstrip(".")
    tokens = set()
    pages = None
    if ext == "docx":
        from docx import Document
        d = Document(str(p))
        def walk(container):
            for para in container.paragraphs:
                tokens.update(TOKEN_RE.findall(para.text))
            for t in container.tables:
                for row in t.rows:
                    for cell in row.cells:
                        walk(cell)
        walk(d)
        for sec in d.sections:
            walk(sec.header); walk(sec.footer)
    elif ext == "xlsx":
        import openpyxl
        wb = openpyxl.load_workbook(str(p), data_only=False)
        for ws in wb.worksheets:
            for row in ws.iter_rows():
                for c in row:
                    if isinstance(c.value, str):
                        tokens.update(TOKEN_RE.findall(c.value))
    elif ext == "pdf":
        import fitz
        doc = fitz.open(str(p))
        pages = doc.page_count
        for page in doc:
            tokens.update(TOKEN_RE.findall(page.get_text()))
    elif ext in ("html", "htm"):
        tokens.update(TOKEN_RE.findall(p.read_text(encoding="utf-8", errors="replace")))
    else:
        raise SystemExit("unsupported format")
    print(json.dumps({"ok": True, "placeholders": sorted(tokens), "pages": pages}, ensure_ascii=False))


if __name__ == "__main__":
    main()
