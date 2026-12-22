"""
Makes the small pictures for the README out of the full size ones of the on-device run (scripts/e2e-android.js).

    python scripts/shrink-screenshots.py [from_dir] [to_dir]      (needs Pillow)

Defaults: e2e-screens/ to docs/screenshots/. Every PNG is scaled to 420 pixels wide. Files that start with "failed-" are skipped.
"""
import sys
from pathlib import Path
from PIL import Image

root = Path(__file__).resolve().parent.parent
src = Path(sys.argv[1]) if len(sys.argv) > 1 else root / 'e2e-screens'
dst = Path(sys.argv[2]) if len(sys.argv) > 2 else root / 'docs' / 'screenshots'
dst.mkdir(parents=True, exist_ok=True)
for f in sorted(src.glob('*.png')):
    if f.name.startswith('failed-'):
        continue
    im = Image.open(f).convert('RGB')
    im.resize((420, round(im.height * 420 / im.width)), Image.LANCZOS).save(dst / f.name, optimize=True)
    print('wrote', dst / f.name)
