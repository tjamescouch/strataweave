"""100% MIT Pure-Procedural World Generator (Selection Calculus + HeightMap Strata)."""
from __future__ import annotations

import math
from dataclasses import dataclass
import numpy as np


@dataclass(frozen=True)
class BiomePalette:
    key: str
    label: str
    sky_zenith: tuple[float, float, float]
    sky_horizon: tuple[float, float, float]
    sea_deep: tuple[float, float, float]
    lowland: tuple[float, float, float]
    midland: tuple[float, float, float]
    highland: tuple[float, float, float]
    peak: tuple[float, float, float]
    grass_density: float
    cloud_cover: float
    aurora: float = 0.0


BIOMES: dict[str, BiomePalette] = {
    "beach": BiomePalette(
        "beach", "Tropical Coral Atoll",
        (0.08, 0.42, 0.82), (0.62, 0.88, 0.98), (0.02, 0.36, 0.52),
        (0.93, 0.87, 0.68), (0.24, 0.62, 0.26), (0.36, 0.42, 0.34), (0.88, 0.90, 0.92),
        grass_density=0.85, cloud_cover=0.42,
    ),
    "desert": BiomePalette(
        "desert", "Red-Rock Badlands",
        (0.18, 0.36, 0.68), (0.94, 0.72, 0.48), (0.06, 0.24, 0.34),
        (0.86, 0.64, 0.38), (0.76, 0.38, 0.20), (0.54, 0.24, 0.14), (0.92, 0.82, 0.68),
        grass_density=0.18, cloud_cover=0.18,
    ),
    "jungle": BiomePalette(
        "jungle", "Emerald Rainforest",
        (0.07, 0.30, 0.52), (0.56, 0.78, 0.74), (0.02, 0.26, 0.30),
        (0.46, 0.42, 0.26), (0.10, 0.46, 0.16), (0.16, 0.34, 0.18), (0.64, 0.70, 0.66),
        grass_density=1.00, cloud_cover=0.68,
    ),
    "volcanic": BiomePalette(
        "volcanic", "Obsidian Caldera",
        (0.06, 0.05, 0.08), (0.48, 0.18, 0.10), (0.04, 0.08, 0.12),
        (0.16, 0.14, 0.15), (0.22, 0.20, 0.22), (0.34, 0.26, 0.24), (0.92, 0.34, 0.10),
        grass_density=0.12, cloud_cover=0.58,
    ),
    "arctic": BiomePalette(
        "arctic", "Glacial Fjord",
        (0.04, 0.12, 0.28), (0.52, 0.72, 0.88), (0.02, 0.16, 0.28),
        (0.68, 0.76, 0.82), (0.80, 0.88, 0.94), (0.52, 0.58, 0.66), (0.96, 0.98, 1.00),
        grass_density=0.22, cloud_cover=0.35, aurora=0.85,
    ),
    "martian": BiomePalette(
        "martian", "Ochre Rift",
        (0.24, 0.12, 0.10), (0.84, 0.48, 0.30), (0.18, 0.10, 0.08),
        (0.68, 0.34, 0.18), (0.56, 0.24, 0.14), (0.40, 0.18, 0.12), (0.88, 0.66, 0.52),
        grass_density=0.05, cloud_cover=0.22,
    ),
}


SEL_TERRAIN_SPEC = """// Pure Selection Calculus (.sel) Seeded 2.8 km Continental Heightfield, Ocean & 3D Wind
terrain_seeded(x, z, seed, c0, c1, c2) =
    let r2 = (x * x) / (1550.0 * 1550.0) + (z * z) / (1320.0 * 1320.0) in
    let mask = 1.0 - smoothstep(0.62, 1.08, r2) in
    let ridge = 148.0 * c0 * exp(-((x * x) / (980.0 * 980.0) + ((z - c2) * (z - c2)) / (420.0 * 420.0))) in
    let detail = 46.0 * c1 * sin(0.0048 * x + 0.13 * seed) * cos(0.0052 * z - 0.09 * seed)
               + 22.0 * sin(0.0135 * x - 0.011 * z + 0.27 * seed) in
    -26.0 + mask * (38.0 + ridge + detail)
"""


def evaluate_terrain(
    x: np.ndarray | float,
    z: np.ndarray | float,
    seed: float = 1337.0,
    c0: float = 1.0,
    c1: float = 1.0,
    c2: float = 0.0,
) -> np.ndarray | float:
    """Vectorized NumPy lowering of `terrain_seeded(x, z, seed, c0, c1, c2)`."""
    xa = np.asarray(x, dtype=np.float64)
    za = np.asarray(z, dtype=np.float64)
    r2 = (xa * xa) / (1550.0 * 1550.0) + (za * za) / (1320.0 * 1320.0)
    t = np.clip((r2 - 0.62) / (1.08 - 0.62), 0.0, 1.0)
    mask = 1.0 - t * t * (3.0 - 2.0 * t)
    ridge = 148.0 * c0 * np.exp(-((xa * xa) / (980.0 * 980.0) + ((za - c2) * (za - c2)) / (420.0 * 420.0)))
    detail = (
        46.0 * c1 * np.sin(0.0048 * xa + 0.13 * seed) * np.cos(0.0052 * za - 0.09 * seed)
        + 22.0 * np.sin(0.0135 * xa - 0.011 * za + 0.27 * seed)
    )
    h = -26.0 + mask * (38.0 + ridge + detail)
    return float(h) if np.ndim(x) == 0 and np.ndim(z) == 0 else h


def synthesize_tileable_textures(
    biome_key: str = "jungle",
    size: int = 256,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray]:
    """Synthesize seamless tileable `[size, size, 3]` uint8 albedo and `[size, size]` float32 bump heightmap."""
    pal = BIOMES[biome_key]
    u = np.linspace(0.0, 2.0 * math.pi, size, endpoint=False)
    uu, vv = np.meshgrid(u, u, indexing="xy")
    phase = float(seed % 997) * 0.173
    fbm = (
        0.50 * np.sin(3.0 * uu + phase) * np.cos(3.0 * vv - phase)
        + 0.28 * np.sin(7.0 * uu - 2.0 * vv + 1.7 * phase)
        + 0.14 * np.cos(13.0 * uu + 11.0 * vv - 0.9 * phase)
        + 0.08 * np.sin(23.0 * uu - 19.0 * vv + 2.3 * phase)
    )
    bump = ((fbm - fbm.min()) / max(float(fbm.max() - fbm.min()), 1e-6)).astype(np.float32)
    low = np.array(pal.lowland, dtype=np.float32)
    mid = np.array(pal.midland, dtype=np.float32)
    high = np.array(pal.highland, dtype=np.float32)
    rgb = np.where(
        bump[..., None] < 0.5,
        low + (mid - low) * (bump[..., None] * 2.0),
        mid + (high - mid) * ((bump[..., None] - 0.5) * 2.0),
    )
    albedo = np.clip(rgb * 255.0, 0.0, 255.0).astype(np.uint8)
    return albedo, bump


def synthesize_equirect_skybox(
    biome_key: str = "jungle",
    width: int = 512,
    height: int = 256,
    seed: int = 42,
) -> np.ndarray:
    """Synthesize `[height, width, 3]` uint8 equirectangular Rayleigh/Mie + FBM cloud/aurora skybox."""
    pal = BIOMES[biome_key]
    theta = np.linspace(0.0, 2.0 * math.pi, width, endpoint=False)[None, :]
    phi = np.linspace(0.5 * math.pi, -0.5 * math.pi, height)[:, None]
    elev = np.clip(np.sin(phi), 0.0, 1.0)
    zen = np.array(pal.sky_zenith, dtype=np.float32)
    hor = np.array(pal.sky_horizon, dtype=np.float32)
    t = np.power(1.0 - elev, 2.2)[..., None]
    sky = zen * (1.0 - t) + hor * t
    clouds = 0.5 + 0.5 * (
        0.6 * np.sin(4.0 * theta + float(seed) * 0.11) * np.cos(3.0 * phi)
        + 0.4 * np.cos(9.0 * theta - 5.0 * phi + float(seed) * 0.07)
    )
    cloud_mask = np.clip((clouds - (1.0 - pal.cloud_cover)) * 2.4, 0.0, 1.0) * (elev > 0.04)
    sky = sky * (1.0 - 0.55 * cloud_mask[..., None]) + np.array([0.96, 0.97, 0.99], dtype=np.float32) * (0.55 * cloud_mask[..., None])
    if pal.aurora > 0.0:
        ribbon = np.exp(-((elev - 0.42) ** 2) / 0.018) * (0.5 + 0.5 * np.sin(6.0 * theta + 2.0 * phi))
        sky += pal.aurora * ribbon[..., None] * np.array([0.10, 0.72, 0.48], dtype=np.float32)
    return np.clip(sky * 255.0, 0.0, 255.0).astype(np.uint8)


def generate_instanced_grass_tufts(
    biome_key: str = "jungle",
    count: int = 4096,
    span: float = 2800.0,
    sea_level: float = -8.5,
    seed: int = 42,
) -> np.ndarray:
    """Generate `[N, 5]` float32 instance buffer `(x, y, z, scale, phase)` above sea level for GPU instancing."""
    pal = BIOMES[biome_key]
    target = max(1, int(round(count * pal.grass_density)))
    rng = np.random.default_rng(seed)
    xs = rng.uniform(-0.46 * span, 0.46 * span, size=target * 3)
    zs = rng.uniform(-0.42 * span, 0.42 * span, size=target * 3)
    ys = np.asarray(evaluate_terrain(xs, zs, seed=float(seed)), dtype=np.float64)
    valid = (ys > sea_level + 2.5) & (ys < 135.0)
    xs, ys, zs = xs[valid][:target], ys[valid][:target], zs[valid][:target]
    scales = rng.uniform(0.75, 1.65, size=len(xs))
    phases = rng.uniform(0.0, 2.0 * math.pi, size=len(xs))
    return np.column_stack([xs, ys, zs, scales, phases]).astype(np.float32)


def emit_shader_targets() -> dict[str, str]:
    """Emit C++/Metal, WebGL2 GLSL, and WebGPU WGSL heightfield evaluation kernels from the shared SEL spec."""
    body = (
        "float r2 = (x * x) / (1550.0 * 1550.0) + (z * z) / (1320.0 * 1320.0);\n"
        "  float mask = 1.0 - smoothstep(0.62, 1.08, r2);\n"
        "  float ridge = 148.0 * c0 * exp(-((x * x) / (980.0 * 980.0) + ((z - c2) * (z - c2)) / (420.0 * 420.0)));\n"
        "  float detail = 46.0 * c1 * sin(0.0048 * x + 0.13 * seed) * cos(0.0052 * z - 0.09 * seed)\n"
        "               + 22.0 * sin(0.0135 * x - 0.011 * z + 0.27 * seed);\n"
        "  return -26.0 + mask * (38.0 + ridge + detail);"
    )
    return {
        "cpp_metal": f"inline float sel_terrain_seeded(float x, float z, float seed, float c0, float c1, float c2) {{\n  {body}\n}}\n",
        "webgl2_glsl": f"#version 300 es\nprecision highp float;\nfloat sel_terrain_seeded(float x, float z, float seed, float c0, float c1, float c2) {{\n  {body}\n}}\n",
        "webgpu_wgsl": (
            "fn sel_terrain_seeded(x: f32, z: f32, seed: f32, c0: f32, c1: f32, c2: f32) -> f32 {\n"
            "  let r2 = (x * x) / (1550.0 * 1550.0) + (z * z) / (1320.0 * 1320.0);\n"
            "  let mask = 1.0 - smoothstep(0.62, 1.08, r2);\n"
            "  let ridge = 148.0 * c0 * exp(-((x * x) / (980.0 * 980.0) + ((z - c2) * (z - c2)) / (420.0 * 420.0)));\n"
            "  let detail = 46.0 * c1 * sin(0.0048 * x + 0.13 * seed) * cos(0.0052 * z - 0.09 * seed)\n"
            "             + 22.0 * sin(0.0135 * x - 0.011 * z + 0.27 * seed);\n"
            "  return -26.0 + mask * (38.0 + ridge + detail);\n"
            "}\n"
        ),
    }
