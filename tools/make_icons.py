#!/usr/bin/env python3
"""Draw the site icons (the sunrise mark) into assets/.  Standard library only.

    python3 tools/make_icons.py

Writes favicon.svg (transparent, the horizon line follows light/dark mode), and two PNGs on the
site's cream background for browsers that want a bitmap: favicon.png (64 px) and
apple-touch-icon.png (180 px). Run it again only if the mark changes.
"""
import struct
import zlib
from pathlib import Path

ASSETS = Path(__file__).resolve().parent.parent / "assets"

SUN = (0xF2, 0xA9, 0x0F)
INK = (0x1D, 0x24, 0x33)
INK_DARK = (0xEE, 0xF1, 0xF6)
CREAM = (0xFB, 0xF7, 0xEF)

# Geometry in a 64 x 64 box.
CX, CY = 32.0, 43.0            # centre of the sun, a little below the horizon
R_DISC, R_HALO, R_GLOW = 16.0, 21.5, 27.0
A_HALO, A_GLOW = 0.30, 0.14
HORIZON = 47.5                 # y of the horizon line
LINE_X0, LINE_X1, LINE_W = 5.0, 59.0, 3.0

SVG = """<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
<style>.h{{stroke:#{ink}}}@media (prefers-color-scheme:dark){{.h{{stroke:#{ink_dark}}}}}</style>
<clipPath id="sky"><rect width="64" height="{horizon}"/></clipPath>
<g clip-path="url(#sky)" fill="#{sun}">
<circle cx="{cx}" cy="{cy}" r="{r_glow}" opacity="{a_glow}"/>
<circle cx="{cx}" cy="{cy}" r="{r_halo}" opacity="{a_halo}"/>
<circle cx="{cx}" cy="{cy}" r="{r_disc}"/>
</g>
<path class="h" d="M{x0} {horizon}H{x1}" fill="none" stroke-width="{line_w}" stroke-linecap="round"/>
</svg>
"""


def hexa(rgb):
    return "%02x%02x%02x" % rgb


def over(dst, src, alpha):
    return tuple(d + (s - d) * alpha for d, s in zip(dst, src))


def sample(x, y):
    """Colour of the icon at a point of the 64 x 64 box, on the cream background."""
    c = CREAM
    if y < HORIZON:
        d2 = (x - CX) ** 2 + (y - CY) ** 2
        if d2 <= R_GLOW ** 2:
            c = over(c, SUN, A_GLOW)
        if d2 <= R_HALO ** 2:
            c = over(c, SUN, A_HALO)
        if d2 <= R_DISC ** 2:
            c = SUN
    # the horizon: a line with round ends
    nx = min(max(x, LINE_X0), LINE_X1)
    if (x - nx) ** 2 + (y - HORIZON) ** 2 <= (LINE_W / 2) ** 2:
        c = INK
    return c


def png(size, ss=4):
    """An RGB PNG of the icon, size x size pixels, each pixel averaged over ss x ss samples."""
    scale = 64.0 / size
    rows = []
    for py in range(size):
        row = bytearray([0])                       # filter type 0
        for px in range(size):
            acc = [0.0, 0.0, 0.0]
            for sy in range(ss):
                for sx in range(ss):
                    col = sample((px + (sx + 0.5) / ss) * scale, (py + (sy + 0.5) / ss) * scale)
                    acc[0] += col[0]
                    acc[1] += col[1]
                    acc[2] += col[2]
            row.extend(int(round(v / (ss * ss))) for v in acc)
        rows.append(bytes(row))

    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body) & 0xFFFFFFFF)

    return (b"\x89PNG\r\n\x1a\n"
            + chunk(b"IHDR", struct.pack(">IIBBBBB", size, size, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(b"".join(rows), 9))
            + chunk(b"IEND", b""))


def write(path, data):
    if path.exists() and path.read_bytes() == data:
        return
    path.write_bytes(data)
    print("wrote %s (%d bytes)" % (path.relative_to(ASSETS.parent), len(data)))


def main():
    svg = SVG.format(ink=hexa(INK), ink_dark=hexa(INK_DARK), sun=hexa(SUN), cx=CX, cy=CY, horizon=HORIZON,
                     r_glow=R_GLOW, r_halo=R_HALO, r_disc=R_DISC, a_glow=A_GLOW, a_halo=A_HALO,
                     x0=LINE_X0, x1=LINE_X1, line_w=LINE_W)
    write(ASSETS / "favicon.svg", svg.encode("utf-8"))
    write(ASSETS / "favicon.png", png(64))
    write(ASSETS / "apple-touch-icon.png", png(180))


if __name__ == "__main__":
    main()
