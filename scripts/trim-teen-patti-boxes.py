from pathlib import Path
from PIL import Image

src = Path(r"d:\game\api-games\public\teen-patti\game-boxes.png")
im = Image.open(src).convert("RGBA")
w, h = im.size
px = im.load()

# Clear near-black / empty fringe to true alpha
for y in range(h):
    for x in range(w):
        r, g, b, a = px[x, y]
        # already transparent
        if a < 8:
            px[x, y] = (0, 0, 0, 0)
            continue
        # solid / near-black plate
        if r + g + b < 40:
            px[x, y] = (0, 0, 0, 0)
            continue
        # tiny yellow speckles / compression noise on black
        if a < 40 and r + g + b < 120:
            px[x, y] = (0, 0, 0, 0)

# Bounding box of remaining opaque pixels
minx, miny, maxx, maxy = w, h, -1, -1
for y in range(h):
    for x in range(w):
        if px[x, y][3] > 20:
            if x < minx:
                minx = x
            if y < miny:
                miny = y
            if x > maxx:
                maxx = x
            if y > maxy:
                maxy = y

if maxx < 0:
    raise SystemExit("No opaque content found")

pad = 2
box = (
    max(0, minx - pad),
    max(0, miny - pad),
    min(w, maxx + 1 + pad),
    min(h, maxy + 1 + pad),
)
trimmed = im.crop(box)

out_png = src  # overwrite source with cleaned+trimmed
out_webp = src.with_name("game-boxes.webp")
trimmed.save(out_png)
trimmed.save(out_webp, "WEBP", quality=92, method=6)
print("trimmed", im.size, "->", trimmed.size)
print("wrote", out_png, out_webp)
