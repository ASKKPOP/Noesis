"""Builds the Nous app icon from the operator's artwork (2026-12-02): source-artwork.jpeg.
The wordmark under the grid is unreadable at Dock/Finder sizes, so the icon keeps only the glowing
grid square, on the artwork's own dark background, in the macOS rounded-square shape.
Run: python3 make_icon.py <out.png>  — a 1024x1024 PNG; build.sh turns it into AppIcon.icns."""
import os, sys
from PIL import Image, ImageDraw, ImageFilter

src = Image.open(os.path.join(os.path.dirname(__file__), "source-artwork.jpeg")).convert("RGB")
art = src.crop((165, 95, 865, 795))           # the grid square with its glow and side dashes
bg = src.getpixel((20, 20))

N, m, r = 1024, 100, 185                         # Apple's icon grid: 824 px plate, 100 px margin
icon = Image.new("RGBA", (N, N), (0, 0, 0, 0))
plate = Image.new("L", (N, N), 0)
ImageDraw.Draw(plate).rounded_rectangle([m, m, N - m, N - m], r, fill=255)
icon.paste(Image.new("RGBA", (N, N), (10, 6, 30, 90)), (0, 10), plate.filter(ImageFilter.GaussianBlur(24)))
face = Image.new("RGBA", (N, N), bg + (255,))
inner = N - 2 * m - 60
face.paste(art.resize((inner, inner), Image.LANCZOS), (m + 30, m + 30))
icon.paste(face, (0, 0), plate)
icon.save(sys.argv[1])
