"""Grade the boardroom and repair Dev HQ cutouts with Pillow."""
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageStat

ROOT = Path(__file__).resolve().parents[2] / "public/assets/dev-hq"
ROOM = ROOT / "boardroom-slice"
CUTOUTS = (
    "furniture/pixel/boardroom-cap-left.webp",
    "furniture/pixel/desk-carbon-sw.webp",
    "furniture/pixel/boardroom-leaf-mid.webp",
    "props/clay/headphones.webp",
    "props/pixel/office-chair-back.webp",
    "sprites/pixel/conduit-walk-handsfree.webp",
)


def luma(image):
    return ImageStat.Stat(image.convert("L")).mean[0]


def grade():
    path = ROOM / "boardroom-golden-closed.webp"
    day = Image.open(ROOM / "boardroom-day-closed.webp")
    old = Image.open(path)
    # Lift red through the midtones and taper blue toward amber highlights.
    lut = [round(min(255, v + 22 * (v / 255) ** 0.7)) for v in range(256)]
    lut += [round(v * 0.98) for v in range(256)]
    lut += [round(v * 0.82) for v in range(256)]
    warm = day.convert("RGB").point(lut)
    if "A" in day.getbands():
        warm.putalpha(day.getchannel("A"))
    buf = BytesIO()
    warm.save(buf, "WEBP", quality=90)
    result = Image.open(buf)
    assert result.size == old.size == day.size
    assert result.convert("RGBA").getchannel("A") == day.convert("RGBA").getchannel("A")
    assert 190 <= luma(result) <= 205
    print(f"{path.name} mean luma {luma(old):.2f} -> {luma(result):.2f}")
    path.write_bytes(buf.getvalue())


def offsets(radius):
    return sorted((x*x + y*y, x, y)
                  for x in range(-radius, radius+1)
                  for y in range(-radius, radius+1)
                  if 0 < x*x + y*y <= radius*radius)


def suspects(image):
    pixels = image.load()
    return [(x, y) for y in range(image.height) for x in range(image.width)
            if 0 < pixels[x, y][3] < 255 and min(pixels[x, y][:3]) >= 220]


def repair(path):
    src = Image.open(path).convert("RGBA")
    out = src.copy()
    w, h = src.size
    fringe = suspects(src)
    nearby = offsets(8)
    for x, y in fringe:
        for _, dx, dy in nearby:
            u, v = x + dx, y + dy
            if 0 <= u < w and 0 <= v < h:
                r, g, b, a = src.getpixel((u, v))
                if a >= 128 and min(r, g, b) < 220:
                    out.putpixel((x, y), (r, g, b, src.getpixel((x, y))[3]))
                    break

    # Read from a fixed snapshot so padding never propagates past two pixels.
    edge = out.copy().load()
    pixels = out.load()
    pad = offsets(2)
    for y in range(h):
        for x in range(w):
            if edge[x, y][3]:
                continue
            for _, dx, dy in pad:
                u, v = x + dx, y + dy
                if 0 <= u < w and 0 <= v < h and edge[u, v][3]:
                    pixels[x, y] = (*edge[u, v][:3], 0)
                    break

    buf = BytesIO()
    out.save(buf, "WEBP", lossless=True, exact=True)
    result = Image.open(buf).convert("RGBA")
    assert result.getchannel("A") == src.getchannel("A")
    assert result.tobytes() == out.tobytes()
    print(f"{path.name} suspect fringe {len(fringe)} -> {len(suspects(result))}")
    path.write_bytes(buf.getvalue())


if __name__ == "__main__":
    grade()
    for name in CUTOUTS:
        repair(ROOT / name)
