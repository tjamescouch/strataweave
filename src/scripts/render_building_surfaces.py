#!/usr/bin/env python3
"""Render files/images/04_building_surfaces.png: each .sel building surface as albedo, normal map, and lit."""
from __future__ import annotations

from pathlib import Path
import sys
import numpy as np
from PIL import Image, ImageDraw

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "src"))

from strataweave import BUILDING_SURFACES, synthesize_building_surface  # noqa: E402

SIZE = 384
LIGHT = np.array([-0.55, 0.45, 0.70]) / np.linalg.norm([-0.55, 0.45, 0.70])      # from the upper left


def main() -> None:
    rows = []
    for key, surf in BUILDING_SURFACES.items():
        albedo, _, normals = synthesize_building_surface(key, size=SIZE, seed=4)
        a = albedo.astype(np.float64) / 255.0
        diffuse = np.clip(normals @ LIGHT, 0.0, 1.0)[..., None]
        lit = a * (0.25 + 0.85 * diffuse)
        lit2 = np.tile(lit, (1, 2, 1))  # two tiles side by side: no seam
        row = np.concatenate([a, normals * 0.5 + 0.5, lit2], axis=1)
        img = Image.fromarray((np.clip(row, 0, 1) * 255).astype(np.uint8))
        d = ImageDraw.Draw(img)
        d.rectangle([0, 0, 300, 22], fill=(0, 0, 0))
        d.text((6, 5), f"{surf.label}  ({surf.tile_m:g} m tile)", fill=(255, 255, 255))
        rows.append(np.asarray(img))
    out = REPO_ROOT / "files" / "images" / "04_building_surfaces.png"
    Image.fromarray(np.concatenate(rows, axis=0)).save(out, optimize=True)
    print(out, out.stat().st_size // 1024, "KB")


if __name__ == "__main__":
    main()
