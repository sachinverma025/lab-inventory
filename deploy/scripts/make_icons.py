"""Generate the PWA / home-screen PNG icons in frontend/public/.

Run once after changing the look:  python deploy/scripts/make_icons.py
Draws the same mark as favicon.svg (a blue rounded square with a white L)
with Pillow, so no extra tools are needed.
"""
from pathlib import Path

from PIL import Image, ImageDraw

OUT = Path(__file__).resolve().parents[2] / "frontend" / "public"
BLUE = (29, 99, 219, 255)
WHITE = (255, 255, 255, 255)


def draw(size: int, maskable: bool) -> Image.Image:
    img = Image.new("RGBA", (size, size), BLUE if maskable else (0, 0, 0, 0))
    d = ImageDraw.Draw(img)
    if not maskable:
        # Normal icon: rounded blue square filling the canvas (rx=7 of 32, like favicon.svg).
        d.rounded_rectangle([0, 0, size - 1, size - 1], radius=size * 7 // 32, fill=BLUE)
    # The white "L" from favicon.svg: path M9 8 h4 v12 h10 v4 H9 z on a 32-unit grid.
    # Maskable icons get cropped to a circle by Android, so shrink the mark toward the middle.
    k = 0.75 if maskable else 1.0
    off = size * (1 - k) / 2

    def pt(x: float, y: float) -> tuple[float, float]:
        return (off + x / 32 * size * k, off + y / 32 * size * k)

    d.polygon([pt(9, 8), pt(13, 8), pt(13, 20), pt(23, 20), pt(23, 24), pt(9, 24)], fill=WHITE)
    return img


for size in (192, 512):
    draw(size, False).save(OUT / f"icon-{size}.png", optimize=True)
draw(512, True).save(OUT / "icon-maskable-512.png", optimize=True)
draw(180, False).save(OUT / "apple-touch-icon.png", optimize=True)
print("Icons written to", OUT)
