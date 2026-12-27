import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image
from scipy.ndimage import binary_dilation, label

B = Path(__file__).resolve().parents[1] / "packages/shared/brand"
g = np.asarray(Image.open(B / "orsted-logo-original.png").convert("L")).astype(float)
g = np.clip((g - 6) / (252 - 6), 0, 1)
ink = 1 - g
lab, n = label(ink > 0.35)
word = np.zeros(g.shape, bool)
for i in range(1, n + 1):
    ys, xs = np.where(lab == i)
    if xs.min() > 700:
        word |= lab == i
word = binary_dilation(word, iterations=3)
face = np.where(word, 0, ink)
light = np.where(word, ink, 0)
solid = face > 0.35
wall = binary_dilation(solid, iterations=1)
out, _ = label(~wall)
edge = set(np.unique(np.r_[out[0], out[-1], out[:, 0], out[:, -1]])) - {0}
outside = binary_dilation(np.isin(out, list(edge)), iterations=1) & ~solid
cover = np.where(outside, face, 1.0)
cover = np.where(word, 0, cover)


def rgba(col, a):
    return np.dstack([col[..., 0], col[..., 1], col[..., 2], np.clip(a, 0, 1)])


def tone(v):
    return np.dstack([v, v, v])


def save(arr, box, name, height=None):
    x0, y0, x1, y1 = box
    im = Image.fromarray((np.clip(arr[y0:y1, x0:x1], 0, 1) * 255).round().astype("uint8"), "RGBA")
    if height:
        im = im.convert("RGBa").resize((round(im.width * height / im.height), height), Image.LANCZOS).convert("RGBA")
    im.save(B / name, optimize=True)
    return im


W = 0xF4 / 255
port = tone(np.where(outside, 0.0, 1 - face))
dark = rgba(np.where(word[..., None], W, port * W), np.where(word, light, cover))
lite = rgba(np.where(word[..., None], 0.0, port), np.where(word, light, cover))
ys, xs = np.where(ink > 0.35)
full = (xs.min() - 4, ys.min() - 4, xs.max() + 5, ys.max() + 5)
fy, fx = np.where(face > 0.35)
emb = (fx.min() - 4, fy.min() - 4, fx.max() + 5, fy.max() + 5)
save(dark, full, "logo-on-dark.png")
save(lite, full, "logo-on-light.png")
save(dark, full, "logo-on-dark-600.png", 178)
edark, elite = rgba(port * W, cover), rgba(port, cover)
e = save(edark, emb, "emblem-on-dark.png")
save(elite, emb, "emblem-on-light.png")
head = (232, 56, 692, 516)
h = save(edark, head, "emblem-head.png")
h.resize((96, 96), Image.LANCZOS).save(B / "emblem-small.png", optimize=True)

S = 1024
base = Image.new("RGBA", (S * 2, S * 2), (0, 0, 0, 0))
from PIL import ImageDraw

d = ImageDraw.Draw(base)
d.rounded_rectangle((200, 200, 1848, 1848), 370, fill=(20, 20, 20, 255), outline=(58, 58, 58, 255), width=6)
from PIL import ImageChops

k = e.resize((1900, round(e.height * 1900 / e.width)), Image.LANCZOS)
art = Image.new("RGBA", base.size, (0, 0, 0, 0))
art.alpha_composite(k, (1024 - 860, 1848 - k.height + 40))
clip = Image.new("L", base.size, 0)
ImageDraw.Draw(clip).rounded_rectangle((203, 203, 1845, 1845), 367, fill=255)
art.putalpha(ImageChops.multiply(art.getchannel("A"), clip))
base.alpha_composite(art)
icon = base.resize((S, S), Image.LANCZOS)
icon.save(B / "app-icon.png", optimize=True)
with tempfile.TemporaryDirectory() as t:
    s = Path(t) / "o.iconset"
    s.mkdir()
    small = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    d = ImageDraw.Draw(small)
    d.rounded_rectangle((60, 60, 964, 964), 210, fill=(20, 20, 20, 255))
    q = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    q.alpha_composite(h.resize((900, 900), Image.LANCZOS), (62, 64))
    m = Image.new("L", (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle((60, 60, 964, 964), 210, fill=255)
    q.putalpha(ImageChops.multiply(q.getchannel("A"), m))
    small.alpha_composite(q)
    for p in (16, 32, 128, 256, 512):
        for m in (1, 2):
            src = small if p * m <= 64 else icon
            src.resize((p * m, p * m), Image.LANCZOS).save(s / (f"icon_{p}x{p}" + ("@2x" if m == 2 else "") + ".png"))
    subprocess.run(["iconutil", "-c", "icns", str(s), "-o", str(B / "Orsted.icns")], check=True)
print("full", full, "emblem", emb, "components", n)
if len(sys.argv) > 1:
    sheet = Image.new("RGB", (1500, 900), (20, 20, 20))
    a = Image.open(B / "logo-on-dark.png")
    sheet.paste(a.resize((1100, a.height * 1100 // a.width)), (20, 20), a.resize((1100, a.height * 1100 // a.width)))
    sheet.paste((250, 250, 250), (20, 400, 820, 650))
    b = Image.open(B / "logo-on-light.png").resize((780, 780 * a.height // a.width))
    sheet.paste(b, (30, 410), b)
    x = 20
    for src, z in ((e, 150), (h, 150), (icon, 200), (h, 48), (h, 32), (h, 20), (small, 64), (small, 32)):
        q = src.resize((round(src.width * z / src.height), z), Image.LANCZOS)
        sheet.paste(q, (x, 680), q)
        x += q.width + 24
    sheet.save(sys.argv[1])
