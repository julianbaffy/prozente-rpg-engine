"""Kleine Icons für das Web-Tool: layout/assets/icons-klein/*.jpg (300 px, zusammen ~1,8 MB) -> icons-web/*.webp (192 px).

    python3 layout/make-web-icons.py

Nach jeder Änderung an icons-klein ausführen. Fehlt ein WebP, lädt das Web-Tool automatisch das JPG.
192 px reichen: Die Kacheln sind höchstens etwa 64 px groß, auf Handys mit dreifacher Pixeldichte also 192.
"""
from pathlib import Path
from PIL import Image

ASSETS = Path(__file__).resolve().parent / "assets"
QUELLE, ZIEL = ASSETS / "icons-klein", ASSETS / "icons-web"
ZIEL.mkdir(exist_ok=True)

summe = 0
bilder = sorted(QUELLE.glob("*.jpg"))
for p in bilder:
    ziel = ZIEL / (p.stem + ".webp")
    Image.open(p).convert("RGB").resize((192, 192), Image.LANCZOS).save(ziel, "WEBP", quality=80, method=6)
    summe += ziel.stat().st_size
print(len(bilder), "Icons,", summe // 1024, "KB")
