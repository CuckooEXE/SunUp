#!/usr/bin/env python3
"""Outline content tool: trace the outline PNGs into SVG silhouettes.

This is a one-off content tool, NOT part of the site build (tools/build.py never calls it).
Unlike the build it needs three packages: numpy, Pillow and potracer (pure-Python potrace).

    python3 tools/fetch.py outline      # PNGs + country list into data/outline/png/
    uv run --no-project --with numpy --with pillow --with potracer python3 data/outline/trace.py
    python3 tools/build.py outline

For each png/<CODE>.png it removes the watermark, crops the country, scales it up 4x (so the
curves come out smooth), traces it with potrace and writes shapes/<code>.svg: one black path
centred in a 1024x1024 box. A file is only rewritten when its content changes.

countries.json is updated, not replaced, so hand edits survive: a row that is already there
keeps its name, alt names, centre point and "daily" flag. A country with a new shape gets a
row from png/counties_coordinates.csv, with "daily": true when the shape is big enough to
guess (MIN_ROUND_PIXELS). A row whose shape is gone is removed.
"""
from __future__ import annotations

import csv
import json
import sys
from pathlib import Path
from typing import Any

HERE = Path(__file__).resolve().parent

# Every source PNG is 460x345 with a "Copyright © Free Vector Maps.com" note in
# the bottom-right corner. Any dark blob that lies wholly inside this box is
# part of that note, not the country.
WATERMARK_BOX = (326, 360)  # (top row, left column) to the image corner
SHAPE_LEVEL = 200  # gray values below this are the country
MIN_ROUND_PIXELS = 200  # smaller shapes are too small to guess; no round for them


def _components(mask: Any) -> list[list[tuple[int, int]]]:
    """8-connected blobs of True pixels."""
    import numpy as np

    h, w = mask.shape
    seen = np.zeros_like(mask, dtype=bool)
    blobs = []
    for r0, c0 in zip(*np.nonzero(mask)):
        if seen[r0, c0]:
            continue
        stack = [(int(r0), int(c0))]
        seen[r0, c0] = True
        blob = []
        while stack:
            r, c = stack.pop()
            blob.append((r, c))
            for dr in (-1, 0, 1):
                for dc in (-1, 0, 1):
                    rr, cc = r + dr, c + dc
                    if 0 <= rr < h and 0 <= cc < w and mask[rr, cc] and not seen[rr, cc]:
                        seen[rr, cc] = True
                        stack.append((rr, cc))
        blobs.append(blob)
    return blobs


def shape_mask(png: Path) -> Any:
    """Boolean mask of the country in one source PNG, with the watermark removed."""
    import numpy as np
    from PIL import Image

    gray = np.asarray(Image.open(png).convert("L"))
    mask = gray < SHAPE_LEVEL
    top, left = WATERMARK_BOX
    for blob in _components(mask):
        if all(r >= top and c >= left for r, c in blob):
            for r, c in blob:
                mask[r, c] = False
    return mask


def _fmt(v: float) -> str:
    return f"{v:.1f}".rstrip("0").rstrip(".")


def trace_svg(mask: Any, size: int = 1024, margin: float = 0.05, scale: int = 4) -> str:
    """Trace a boolean mask into an SVG like SunUp's shapes: one black path.

    The shape is cropped, scaled up (so the curves come out smooth), traced
    with potrace, and centered in a size x size view box.
    """
    import numpy as np
    import potrace
    from PIL import Image

    rows = np.nonzero(mask.any(axis=1))[0]
    cols = np.nonzero(mask.any(axis=0))[0]
    if rows.size == 0:
        raise ValueError("empty shape")
    crop = mask[rows[0] : rows[-1] + 1, cols[0] : cols[-1] + 1]
    h, w = crop.shape
    img = Image.fromarray(np.where(crop, 0, 255).astype("uint8"))
    big = img.resize((w * scale, h * scale), Image.Resampling.BICUBIC)
    # potrace.Bitmap treats True as background and inverts it.
    bitmap = potrace.Bitmap(np.asarray(big) >= 128)
    path = bitmap.trace(turdsize=2)
    bw, bh = w * scale, h * scale
    k = size * (1 - 2 * margin) / max(bw, bh)
    ox, oy = (size - bw * k) / 2, (size - bh * k) / 2

    def pt(p: Any) -> str:
        return f"{_fmt(ox + p.x * k)} {_fmt(oy + p.y * k)}"

    parts = []
    for curve in path:
        parts.append(f"M{pt(curve.start_point)}")
        for seg in curve:
            if seg.is_corner:
                parts.append(f"L{pt(seg.c)}L{pt(seg.end_point)}")
            else:
                parts.append(f"C{pt(seg.c1)} {pt(seg.c2)} {pt(seg.end_point)}")
        parts.append("Z")
    if not parts:
        raise ValueError("trace found no outline")
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}">'
        f'<path d="{"".join(parts)}"/></svg>'
    )


def _number(text: str) -> int | float:
    v = float(text)
    return int(v) if v.is_integer() else v


def csv_rows(path: Path) -> list[dict[str, Any]]:
    with path.open(encoding="utf-8-sig", newline="") as fh:
        return [
            {"code": row["Code"].strip().lower(), "name": row["Name"].strip(),
             "lat": _number(row["Lat"]), "lon": _number(row["Lon"])}
            for row in csv.DictReader(fh)
        ]


def write_if_changed(path: Path, text: str) -> bool:
    if path.exists() and path.read_text(encoding="utf-8") == text:
        return False
    path.write_text(text, encoding="utf-8")
    return True


def main(folder: Path = HERE) -> int:
    """Trace folder/png/ into folder/shapes/ and update folder/countries.json."""
    png_dir, shapes = folder / "png", folder / "shapes"
    pngs = sorted(png_dir.glob("*.png"))
    if not pngs:
        raise SystemExit("no PNGs in %s: run python3 tools/fetch.py outline" % png_dir)
    shapes.mkdir(exist_ok=True)
    big, no_shape, changed = {}, [], 0
    for png in pngs:
        code = png.stem.lower()
        if len(code) != 2 or not code.isalpha() or not code.isascii():
            raise SystemExit("%s: not a two-letter country code" % png.name)
        mask = shape_mask(png)
        pixels = int(mask.sum())
        if pixels == 0:
            no_shape.append(code)
            continue
        changed += write_if_changed(shapes / (code + ".svg"), trace_svg(mask))
        big[code] = pixels >= MIN_ROUND_PIXELS
    for old in shapes.glob("*.svg"):
        if old.stem not in big:
            old.unlink()

    table_path = folder / "countries.json"
    old_rows = json.loads(table_path.read_text(encoding="utf-8")) if table_path.exists() else []
    by_code = {r["code"]: r for r in old_rows}
    rows, added = [], []
    listed = csv_rows(png_dir / "counties_coordinates.csv")
    for c in listed:
        if c["code"] not in big:
            continue
        row = by_code.get(c["code"])
        if row is None:
            row = dict(c, daily=big[c["code"]])
            added.append(c["code"])
        rows.append(row)
    in_csv = {c["code"] for c in listed}
    rows += [r for r in old_rows if r["code"] in big and r["code"] not in in_csv]
    lines = [json.dumps(r, ensure_ascii=False, separators=(", ", ": ")) for r in rows]
    write_if_changed(table_path, "[\n" + ",\n".join(lines) + "\n]\n")
    removed = sorted(set(by_code) - {r["code"] for r in rows})
    print("%d shapes (%d rewritten); no shape in the PNG: %s" % (len(big), changed, ", ".join(no_shape) or "none"))
    print("countries.json: %d rows, added %s, removed %s" % (len(rows), ", ".join(added) or "none", ", ".join(removed) or "none"))
    return 0


if __name__ == "__main__":
    sys.exit(main())
