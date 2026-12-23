#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
PDF 页眉落款润饰 + 页面渲染 + 字段热区提取
用法: python render_pdf.py payload.json
payload: { "jobs": [ { input_pdf, output_pdf, pages_dir, logo_path, header_right, fields:{key:value}, labels:{key:label}, dpi } ] }
"""
import sys, json, re, warnings
from pathlib import Path
warnings.filterwarnings("ignore")
import fitz  # PyMuPDF

MAX_HOTSPOT_TEXT = 80
SKIP_VALUES = {"", "N/A", "0", "1", "USD", "N/M"}


def process(job):
    src, out = job["input_pdf"], job["output_pdf"]
    pages_dir = Path(job["pages_dir"])
    pages_dir.mkdir(parents=True, exist_ok=True)
    for old in pages_dir.glob("page-*.png"):
        try:
            old.unlink()
        except Exception:
            pass
    dpi = int(job.get("dpi") or 150)
    doc = fitz.open(src)
    logo_path = job.get("logo_path")
    header_right = (job.get("header_right") or "")[:120]
    for page in doc:
        w, h = page.rect.width, page.rect.height
        # Logo in the page header (every page) — 64 x 23.5 pt, top-left
        if logo_path and Path(logo_path).exists():
            try:
                page.insert_image(fitz.Rect(30, 10, 94, 33.5), filename=logo_path, keep_proportion=True, overlay=True)
            except Exception:
                pass
        # Header right: selected seller + template label
        if header_right:
            try:
                fs = 6.4
                tw = fitz.get_text_length(header_right, fontname="helv", fontsize=fs)
                if tw > w - 150:
                    fs = max(4.8, fs * (w - 150) / tw)
                    tw = fitz.get_text_length(header_right, fontname="helv", fontsize=fs)
                page.insert_text((w - 30 - tw, 23.5), header_right, fontname="helv", fontsize=fs, color=(0.35, 0.35, 0.35), overlay=True)
            except Exception:
                pass
        try:
            page.draw_line(fitz.Point(30, 37.2), fitz.Point(w - 30, 37.2), color=(0.82, 0.79, 0.72), width=0.45, overlay=True)
        except Exception:
            pass

    # Hotspots use the clean, pre-header document text coordinates (same as final page coordinates)
    fields = job.get("fields") or {}
    labels = job.get("labels") or {}
    hotspots = []
    used = {}
    for page_idx, page in enumerate(doc, start=1):
        pw, ph = page.rect.width, page.rect.height
        for key, raw in fields.items():
            val = "" if raw is None else str(raw).strip()
            if val in SKIP_VALUES or len(val) > MAX_HOTSPOT_TEXT:
                continue
            if "\n" in val:
                val = val.split("\n")[0].strip()
                if len(val) < 2:
                    continue
            count = used.get(key, 0)
            if count >= 6:
                continue
            try:
                rects = page.search_for(val)
            except Exception:
                rects = []
            for rect in rects:
                if rect.width < 1.5 or rect.height < 2:
                    continue
                used[key] = used.get(key, 0) + 1
                if used[key] > 6:
                    break
                hotspots.append({
                    "field": key,
                    "label": labels.get(key, key),
                    "page": page_idx,
                    "rect": [round(rect.x0 / pw, 5), round(rect.y0 / ph, 5), round(rect.x1 / pw, 5), round(rect.y1 / ph, 5)],
                })

    pages = []
    for i, page in enumerate(doc):
        pix = page.get_pixmap(dpi=dpi)
        img_name = f"page-{i + 1}.png"
        pix.save(str(pages_dir / img_name))
        pages.append({"n": i + 1, "width": round(page.rect.width, 2), "height": round(page.rect.height, 2), "image": img_name, "pxW": pix.width, "pxH": pix.height})

    Path(out).parent.mkdir(parents=True, exist_ok=True)
    tmp = str(out) + ".tmp.pdf"
    doc.save(tmp, garbage=3, deflate=True)
    doc.close()
    Path(tmp).replace(out)
    return {"output_pdf": out, "pages": pages, "hotspots": hotspots}


def main():
    payload = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))
    results = [process(job) for job in payload.get("jobs", [])]
    print(json.dumps({"ok": True, "results": results}, ensure_ascii=False))


if __name__ == "__main__":
    main()
