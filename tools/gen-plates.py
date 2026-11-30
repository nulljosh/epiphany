"""Chapter plates for the Epiphany book: the app's own screenshots, dithered to 1 bit with scan lines.
The PNG is an alpha mask; book.css paints it in the brand blue. Run after new screenshots: python3 tools/gen-plates.py"""
import os
from PIL import Image, ImageOps

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC, OUT = os.path.join(ROOT, "public/screenshots"), os.path.join(ROOT, "public/book/art")
PLATES = {"situation": "screenshot-situation-new.png", "markets": "screenshot-markets-new.png", "portfolio": "screenshot-portfolio-new.png",
          "stocks": "screenshot-stocks-new.png", "settings": "screenshot-settings-new.png",
          "hero": "../../book/shots/hero.png", "people": "../../book/shots/people.png", "pro": "../../book/shots/pro.png", "built": "../../book/shots/built.png"}
W, H = 950, 350  # 19:7, the plate's aspect ratio
SCAN = 3         # every third row is dark: the scan line


def plate(src):
    im = ImageOps.grayscale(Image.open(src))
    im = ImageOps.fit(im, (W, H), centering=(0.5, 0.35))
    im = ImageOps.autocontrast(im, cutoff=2)
    dots = im.convert("1", dither=Image.Dither.FLOYDSTEINBERG)  # bright pixels become ink
    alpha = Image.new("L", (W, H), 0)
    px, out = dots.load(), alpha.load()
    for y in range(H):
        if y % SCAN == SCAN - 1:
            continue
        for x in range(W):
            if px[x, y]:
                out[x, y] = 255
    mask = Image.new("RGBA", (W, H), (0, 0, 0, 0))
    mask.putalpha(alpha)
    return mask


if __name__ == "__main__":
    os.makedirs(OUT, exist_ok=True)
    for name, file in PLATES.items():
        plate(os.path.join(SRC, file)).save(os.path.join(OUT, name + ".png"), optimize=True)
    print(f"wrote {len(PLATES)} plates to {OUT}")
