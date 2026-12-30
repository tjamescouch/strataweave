#!/usr/bin/env python3
"""Render high-resolution abstract pure-Selection-Calculus (.sel) visual gallery for StrataWeave."""
from __future__ import annotations

import math
from pathlib import Path
import shutil
import sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont

REPO_ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(REPO_ROOT / "src"))

from strataweave import BIOMES, CompiledSelFabric, synthesize_tileable_textures  # noqa: E402

OUT_DIR = REPO_ROOT / "files" / "images"
ARTIFACT_DIR = Path("/Users/jamescouch/.gemini/antigravity/brain/49b60c83-66b6-4d92-98cc-528df5fb5c08")


def _normalize(x: np.ndarray, lo_pct: float = 1.0, hi_pct: float = 99.0) -> np.ndarray:
    lo = float(np.percentile(x, lo_pct))
    hi = float(np.percentile(x, hi_pct))
    return np.clip((x - lo) / max(hi - lo, 1e-6), 0.0, 1.0)


def render_plate1_silk_manifold(fab: CompiledSelFabric, w: int = 1600, h: int = 900) -> Image.Image:
    """Iridescent Domain-Warped Analytical Gradient Silk ('[u], '[v] Thin-Film Normal Manifold)."""
    aspect = w / float(h)
    u = np.linspace(-1.75 * aspect, 1.75 * aspect, w, dtype=np.float64)
    v = np.linspace(-1.75, 1.75, h, dtype=np.float64)
    uu, vv = np.meshgrid(u, v, indexing="xy")
    phase = 0.85

    z = np.asarray(fab.call("silk_manifold", uu, vv, phase), dtype=np.float64)
    du = np.asarray(fab.call("silk_du", uu, vv, phase), dtype=np.float64)
    dv = np.asarray(fab.call("silk_dv", uu, vv, phase), dtype=np.float64)

    # Analytical tangent-space normal n = normalize(-du*s, -dv*s, 1)
    scale = 0.52
    nx, ny, nz = -du * scale, -dv * scale, np.ones_like(du)
    inv_l = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    nx, ny, nz = nx * inv_l, ny * inv_l, nz * inv_l

    # Dual studio key & rim directional lights + thin-film interference phase
    lx1, ly1, lz1 = -0.52, -0.44, 0.73
    lx2, ly2, lz2 = 0.64, 0.38, 0.66
    diff1 = np.clip(nx * lx1 + ny * ly1 + nz * lz1, 0.0, 1.0)
    diff2 = np.clip(nx * lx2 + ny * ly2 + nz * lz2, 0.0, 1.0)

    # Half-vectors for crisp anisotropic-feeling silk specular highlights
    hx1, hy1, hz1 = lx1, ly1, lz1 + 1.0
    hl1 = math.sqrt(hx1 * hx1 + hy1 * hy1 + hz1 * hz1)
    spec1 = np.power(np.clip((nx * hx1 + ny * hy1 + nz * hz1) / hl1, 0.0, 1.0), 42.0)

    hx2, hy2, hz2 = lx2, ly2, lz2 + 1.0
    hl2 = math.sqrt(hx2 * hx2 + hy2 * hy2 + hz2 * hz2)
    spec2 = np.power(np.clip((nx * hx2 + ny * hy2 + nz * hz2) / hl2, 0.0, 1.0), 28.0)

    # Thin-film interference driven by optical path difference (view angle nz & manifold height z)
    fresnel = np.power(1.0 - np.clip(nz, 0.0, 1.0), 2.4)
    opd = 5.4 * (1.0 - nz) + 1.85 * z + 0.35 * np.arctan2(ny, nx)
    irid_r = 0.5 + 0.5 * np.cos(opd + 0.0)
    irid_g = 0.5 + 0.5 * np.cos(opd + 2.094)
    irid_b = 0.5 + 0.5 * np.cos(opd + 4.188)

    # Razor-sharp analytical iso-elevation silk threads normalized by |grad z| so line width is uniform!
    grad_mag = np.sqrt(du * du + dv * dv) + 0.35
    iso_phase = np.abs(np.sin(14.0 * z))
    iso_thread = np.exp(-((iso_phase / np.clip(0.18 * grad_mag, 0.06, 0.45)) ** 2) * 5.5)

    base_r = 0.04 + 0.22 * diff1 + 0.58 * fresnel * irid_r + 0.16 * diff2 * irid_r
    base_g = 0.06 + 0.25 * diff1 + 0.54 * fresnel * irid_g + 0.22 * diff2 * irid_g
    base_b = 0.11 + 0.36 * diff1 + 0.62 * fresnel * irid_b + 0.28 * diff2 * irid_b

    r = base_r + 0.78 * spec1 + 0.32 * spec2 * np.array(1.0) + 0.30 * iso_thread * (0.6 + 0.4 * irid_r)
    g = base_g + 0.72 * spec1 + 0.44 * spec2 + 0.32 * iso_thread * (0.6 + 0.4 * irid_g)
    b = base_b + 0.68 * spec1 + 0.58 * spec2 + 0.38 * iso_thread * (0.7 + 0.3 * irid_b)

    rgb = np.stack([r, g, b], axis=-1)
    # Subtle ACES-style filmic tone curve
    rgb = (rgb * (2.51 * rgb + 0.03)) / (rgb * (2.43 * rgb + 0.59) + 0.14)
    return Image.fromarray(np.clip(rgb * 255.0, 0.0, 255.0).astype(np.uint8))


def render_plate2_laplacian_caustics(fab: CompiledSelFabric, w: int = 1600, h: int = 900) -> Image.Image:
    """Second-Order Laplacian ('[u]'[u] + '[v]'[v]) & Symplectic Curl Caustic Field."""
    aspect = w / float(h)
    u = np.linspace(-1.85 * aspect, 1.85 * aspect, w, dtype=np.float64)
    v = np.linspace(-1.85, 1.85, h, dtype=np.float64)
    uu, vv = np.meshgrid(u, v, indexing="xy")
    phase = 1.24

    psi = np.asarray(fab.call("caustic_psi", uu, vv, phase), dtype=np.float64)
    cx = np.asarray(fab.call("caustic_curl_x", uu, vv, phase), dtype=np.float64)
    cy = np.asarray(fab.call("caustic_curl_y", uu, vv, phase), dtype=np.float64)
    lap = np.asarray(fab.call("caustic_laplacian", uu, vv, phase), dtype=np.float64)

    speed = np.sqrt(cx * cx + cy * cy)
    angle = np.arctan2(cy, cx)

    # Luminous zero-crossing caustic sheets where Laplacian changes sign + fine symplectic curl ribbons
    caustic_sheet = np.exp(-((lap / (np.percentile(np.abs(lap), 55) + 1e-6)) ** 2) * 3.8) * _normalize(speed, 5, 98)
    rib_spacing = np.abs(np.sin(13.0 * psi))
    streamlines = np.exp(-((rib_spacing / np.clip(0.16 * speed + 0.05, 0.06, 0.36)) ** 2) * 6.5)
    vorticity = _normalize(np.abs(lap), 5, 98)

    hue_t = 0.5 + 0.5 * np.sin(angle + 0.6 * psi)
    r = 0.015 + 1.05 * caustic_sheet * (0.95 - 0.50 * hue_t) + 0.68 * streamlines * (0.40 + 0.60 * hue_t) + 0.20 * (vorticity ** 2.0)
    g = 0.025 + 0.80 * caustic_sheet * (0.62 + 0.28 * hue_t) + 0.82 * streamlines * (0.78 - 0.20 * hue_t) + 0.10 * (vorticity ** 2.2)
    b = 0.055 + 0.92 * caustic_sheet * (0.35 + 0.65 * hue_t) + 0.95 * streamlines * (0.90 - 0.30 * hue_t) + 0.44 * (vorticity ** 1.7)

    rad2 = (uu / (1.85 * aspect)) ** 2 + (vv / 1.85) ** 2
    vig = np.clip(1.08 - 0.34 * rad2, 0.45, 1.0)
    rgb = np.stack([r * vig, g * vig, b * vig], axis=-1)
    rgb = (rgb * (2.51 * rgb + 0.03)) / (rgb * (2.43 * rgb + 0.59) + 0.14)
    return Image.fromarray(np.clip(rgb * 255.0, 0.0, 255.0).astype(np.uint8))


def render_plate3_six_strata_reliefs(w: int = 1600, h: int = 940) -> Image.Image:
    """Minimalist 3x2 gallery sheet of all 6 pure-.sel procedural strata weaves lit by analytical bump normals."""
    canvas = Image.new("RGB", (w, h), (9, 12, 18))
    draw = ImageDraw.Draw(canvas)

    order = [
        ("beach", "I · CORAL ATOLL STRATA", 19),
        ("desert", "II · OCHRE BADLANDS WEAVE", 43),
        ("jungle", "III · EMERALD CANOPY SILK", 71),
        ("volcanic", "IV · OBSIDIAN MAGMA VEIN", 107),
        ("arctic", "V · AURORA GLACIER FOLD", 139),
        ("martian", "VI · IRON OXIDE RIFT", 181),
    ]
    pad_x, pad_y = 44, 38
    gap_x, gap_y = 32, 46
    cols, rows = 3, 2
    tile_w = (w - 2 * pad_x - (cols - 1) * gap_x) // cols
    tile_h = (h - 2 * pad_y - (rows - 1) * gap_y - 36) // rows

    lx, ly, lz = -0.50, 0.46, 0.73        # from the upper left: green is up in these maps
    hx, hy, hz = lx, ly, lz + 1.0
    hl = math.sqrt(hx * hx + hy * hy + hz * hz)

    for idx, (bkey, caption, seed) in enumerate(order):
        r_i, c_i = divmod(idx, cols)
        x0 = pad_x + c_i * (tile_w + gap_x)
        y0 = pad_y + r_i * (tile_h + gap_y)

        albedo, bump, normals = synthesize_tileable_textures(bkey, size=640, seed=seed)
        if idx % 2 == 1:
            albedo = np.rot90(albedo, k=idx % 4)
            bump = np.rot90(bump, k=idx % 4)
            normals = np.rot90(normals, k=idx % 4)
        # Crop rectangular gallery swatch & compute analytical micro-relief shading + contour sheen
        alb_f = albedo[:tile_h, :tile_w].astype(np.float32) / 255.0
        bmp_f = bump[:tile_h, :tile_w]
        nrm = normals[:tile_h, :tile_w]
        nx, ny, nz = nrm[..., 0], nrm[..., 1], nrm[..., 2]

        diff = np.clip(nx * lx + ny * ly + nz * lz, 0.0, 1.0)
        spec = np.power(np.clip((nx * hx + ny * hy + nz * hz) / hl, 0.0, 1.0), 30.0)
        contour = np.power(0.5 + 0.5 * np.cos(26.0 * bmp_f), 14.0)

        lit = alb_f * (0.34 + 0.92 * diff[..., None]) + 0.34 * spec[..., None] + 0.14 * contour[..., None]
        lit = (lit * (2.51 * lit + 0.03)) / (lit * (2.43 * lit + 0.59) + 0.14)
        swatch = Image.fromarray(np.clip(lit * 255.0, 0.0, 255.0).astype(np.uint8))

        draw.rounded_rectangle([x0 - 2, y0 - 2, x0 + tile_w + 2, y0 + tile_h + 2], radius=8, outline=(56, 70, 94), width=2)
        canvas.paste(swatch, (x0, y0))
        draw.text((x0 + 4, y0 + tile_h + 9), caption, fill=(203, 213, 225))

    return canvas


def main() -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    fab = CompiledSelFabric()

    plates = [
        ("01_analytical_silk_manifold.png", render_plate1_silk_manifold(fab)),
        ("02_laplacian_curl_caustics.png", render_plate2_laplacian_caustics(fab)),
        ("03_six_strata_micro_reliefs.png", render_plate3_six_strata_reliefs()),
    ]
    for fname, img in plates:
        dst = OUT_DIR / fname
        img.save(dst, format="PNG", optimize=True)
        if ARTIFACT_DIR.is_dir():
            shutil.copy2(dst, ARTIFACT_DIR / fname)
        print(f"Saved {dst} ({dst.stat().st_size / 1024:.1f} KB)")


if __name__ == "__main__":
    main()
