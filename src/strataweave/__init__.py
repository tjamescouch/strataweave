"""StrataWeave: Pure-.sel Procedural Texture, Bump Normal, Skybox & Terrain Fabric Compiler."""
from __future__ import annotations

from dataclasses import dataclass, replace
import math
from pathlib import Path
import sys
from typing import Callable
import numpy as np

# Locate official Selection Calculus parser (`sel-native/src`)
_HERE = Path(__file__).resolve()
_REPO_ROOT = _HERE.parents[2]
_SEL_NATIVE = _REPO_ROOT.parent / "sel-native" / "src"
if _SEL_NATIVE.is_dir() and str(_SEL_NATIVE) not in sys.path:
    sys.path.insert(0, str(_SEL_NATIVE))

try:
    import sel  # type: ignore  # noqa: E402
    from sel import nodes as N  # type: ignore  # noqa: E402
except ImportError:
    from . import _sel_ast as sel  # type: ignore  # noqa: E402
    from ._sel_ast import nodes as N  # type: ignore  # noqa: E402

_WORLD_CANDS = [
    _REPO_ROOT / "files" / "sel" / "world_fabric.sel",
    _REPO_ROOT / "sel" / "world_fabric.sel",
]
WORLD_FABRIC_SEL_PATH = next((p for p in _WORLD_CANDS if p.is_file()), _WORLD_CANDS[0])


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


def _num(v: float) -> N.Num:
    return N.Num(repr(float(v)))


def _is_zero(e: object) -> bool:
    return isinstance(e, N.Num) and float(e.text) == 0.0


def _is_one(e: object) -> bool:
    return isinstance(e, N.Num) and float(e.text) == 1.0


def _add(a: object, b: object) -> object:
    if _is_zero(a):
        return b
    if _is_zero(b):
        return a
    return N.BinOp("+", a, b)


def _sub(a: object, b: object) -> object:
    if _is_zero(b):
        return a
    if _is_zero(a):
        return N.Neg(b)
    return N.BinOp("-", a, b)


def _mul(a: object, b: object) -> object:
    if _is_zero(a) or _is_zero(b):
        return _num(0.0)
    if _is_one(a):
        return b
    if _is_one(b):
        return a
    return N.BinOp("*", a, b)


def _subst(e: object, mapping: dict[str, object]) -> object:
    """Replace free names in an AST. A binder hides the names it binds, and only numbers may be
    substituted under one: any other expression could mention a name the binder would capture."""
    if isinstance(e, N.Num):
        return e
    if isinstance(e, N.Name):
        return mapping.get(e.id, e)
    if isinstance(e, N.Neg):
        return N.Neg(_subst(e.expr, mapping))
    if isinstance(e, N.BinOp):
        return N.BinOp(e.op, _subst(e.left, mapping), _subst(e.right, mapping))
    if isinstance(e, N.Call):
        return N.Call(e.fn, tuple(_subst(a, mapping) for a in e.args))
    if isinstance(e, N.Binder):
        bound = {b.name if hasattr(b, "name") else str(b) for b in e.binds}
        inner = {k: v for k, v in mapping.items() if k not in bound}
        if not all(isinstance(v, N.Num) for v in inner.values()):
            raise ValueError(f"SEL binder must be expanded before substitution: {e!r}")
        return N.Binder(e.kind, e.binds, _subst(e.body, inner), e.temp, e.constraints, e.bare)
    return e


def _diff_ast(e: object, var: str, fn_defs: dict[str, N.Def]) -> object:
    """Symbolic partial differentiation of Selection Calculus `'[var] expr` on `sel.nodes` AST.

    `fn_defs` holds closed definitions (see `_close_defs`)."""
    if isinstance(e, N.Num):
        return _num(0.0)
    if isinstance(e, N.Name):
        return _num(1.0 if e.id == var else 0.0)
    if isinstance(e, N.Neg):
        d = _diff_ast(e.expr, var, fn_defs)
        return _num(0.0) if _is_zero(d) else N.Neg(d)
    if isinstance(e, N.BinOp):
        dl = _diff_ast(e.left, var, fn_defs)
        dr = _diff_ast(e.right, var, fn_defs)
        if e.op == "+":
            return _add(dl, dr)
        if e.op == "-":
            return _sub(dl, dr)
        if e.op == "*":
            return _add(_mul(dl, e.right), _mul(e.left, dr))
        if e.op == "/":
            if _is_zero(dr):
                return N.BinOp("/", dl, e.right)
            num = _sub(_mul(dl, e.right), _mul(e.left, dr))
            return N.BinOp("/", num, N.BinOp("^", e.right, _num(2.0)))
        if e.op in ("^", "**") and isinstance(e.right, N.Num):
            k = float(e.right.text)
            if _is_zero(dl) or k == 0.0:
                return _num(0.0)
            base_pow = e.left if k == 2.0 else N.BinOp("^", e.left, _num(k - 1.0))
            return _mul(_mul(_num(k), base_pow), dl)
        raise ValueError(f"Unsupported power/op in symbolic SEL diff: {e.op}")
    if isinstance(e, N.Call) and isinstance(e.fn, N.Name):
        fname = e.fn.id
        if fname in fn_defs:
            fd = fn_defs[fname]
            pnames = [p.id if hasattr(p, "id") else str(p) for p in (fd.params or ())]
            inlined = _subst(fd.body, dict(zip(pnames, e.args)))
            return _diff_ast(inlined, var, fn_defs)
        u = e.args[0]
        du = _diff_ast(u, var, fn_defs)
        if _is_zero(du):
            return _num(0.0)
        if fname == "sin":
            return _mul(N.Call(N.Name("cos"), (u,)), du)
        if fname == "cos":
            return N.Neg(_mul(N.Call(N.Name("sin"), (u,)), du))
        if fname == "exp":
            return _mul(N.Call(N.Name("exp"), (u,)), du)
        if fname == "sqrt":
            return N.BinOp("/", du, _mul(_num(2.0), N.Call(N.Name("sqrt"), (u,))))
    if isinstance(e, N.Binder) and e.kind == "grad":
        inner_var = e.binds[0].name if hasattr(e.binds[0], "name") else str(e.binds[0])
        resolved_inner = _expand_binders(e.body, fn_defs)
        d_inner = _diff_ast(resolved_inner, inner_var, fn_defs)
        return _diff_ast(d_inner, var, fn_defs)
    raise ValueError(f"Unsupported SEL node in symbolic diff: {e!r}")


def _expand_binders(e: object, fn_defs: dict[str, N.Def]) -> object:
    """Resolve every `'[x] body` gradient binder into pure closed-form algebraic AST nodes."""
    if isinstance(e, (N.Num, N.Name)):
        return e
    if isinstance(e, N.Neg):
        return N.Neg(_expand_binders(e.expr, fn_defs))
    if isinstance(e, N.BinOp):
        return N.BinOp(e.op, _expand_binders(e.left, fn_defs), _expand_binders(e.right, fn_defs))
    if isinstance(e, N.Call):
        return N.Call(e.fn, tuple(_expand_binders(a, fn_defs) for a in e.args))
    if isinstance(e, N.Binder) and e.kind == "grad":
        var = e.binds[0].name if hasattr(e.binds[0], "name") else str(e.binds[0])
        inner = _expand_binders(e.body, fn_defs)
        return _diff_ast(inner, var, fn_defs)
    raise ValueError(f"Unsupported SEL binder in world fabric lowering: {e!r}")


def _called_names(e: object) -> set[str]:
    if isinstance(e, N.Neg):
        return _called_names(e.expr)
    if isinstance(e, N.BinOp):
        return _called_names(e.left) | _called_names(e.right)
    if isinstance(e, N.Call):
        names = {e.fn.id} if isinstance(e.fn, N.Name) else set()
        return names.union(*(_called_names(a) for a in e.args))
    if isinstance(e, N.Binder):
        return _called_names(e.body)
    return set()


def _close_defs(defs: dict[str, N.Def], consts: dict[str, float]) -> dict[str, N.Def]:
    """Reduce every body to closed form over its own parameters, callees before callers.

    Constants and gradient binders are resolved in the scope of the definition they are written
    in, so inlining a call can neither capture a constant nor rebind a gradient variable. A
    parameter or a bound variable hides a constant of the same name.
    """
    closed: dict[str, N.Def] = {}
    active: set[str] = set()

    def close(name: str) -> None:
        if name in closed:
            return
        if name in active:
            raise ValueError(f"Recursive SEL definition: {name}")
        active.add(name)
        fd = defs[name]
        for callee in sorted(_called_names(fd.body) & defs.keys()):
            close(callee)
        params = {p.id if hasattr(p, "id") else str(p) for p in (fd.params or ())}
        scope = {k: _num(v) for k, v in consts.items() if k not in params}
        body = _expand_binders(_subst(fd.body, scope), closed)
        # a derivative by a constant's own name leaves that name free: it is the constant again
        closed[name] = replace(fd, body=_subst(body, scope))

    for name in defs:
        close(name)
    return {name: closed[name] for name in defs}


def _fmt_f(txt: str) -> str:
    val = float(txt)
    s = f"{val:.8g}"
    if "." not in s and "e" not in s and "E" not in s:
        s += ".0"
    return s


def _lower_expr(e: object, target: str, fn_names: set[str]) -> str:
    if isinstance(e, N.Num):
        return _fmt_f(e.text)
    if isinstance(e, N.Name):
        return e.id
    if isinstance(e, N.Neg):
        return f"(-{_lower_expr(e.expr, target, fn_names)})"
    if isinstance(e, N.BinOp):
        lhs = _lower_expr(e.left, target, fn_names)
        rhs = _lower_expr(e.right, target, fn_names)
        if e.op in ("^", "**"):
            if isinstance(e.right, N.Num) and float(e.right.text) == 2.0:
                return f"(({lhs}) * ({lhs}))"
            if isinstance(e.right, N.Num) and float(e.right.text) == 3.0:
                return f"(({lhs}) * ({lhs}) * ({lhs}))"
            if target == "numpy":
                return f"np.power({lhs}, {rhs})"
            if target == "js":
                return f"Math.pow({lhs}, {rhs})"
            return f"pow({lhs}, {rhs})"
        return f"({lhs} {e.op} {rhs})"
    if isinstance(e, N.Call) and isinstance(e.fn, N.Name):
        fn = e.fn.id
        args = ", ".join(_lower_expr(a, target, fn_names) for a in e.args)
        if fn in fn_names:
            return f"sel_{fn}({args})"
        if target == "numpy":
            return f"np.{fn}({args})"
        if target == "js":
            return f"Math.{fn}({args})"
        return f"{fn}({args})"
    raise ValueError(f"Unsupported AST node for {target}: {e!r}")


class CompiledSelFabric:
    """Compiled multi-target procedural fabric directly lowered from `.sel` source."""

    def __init__(self, sel_path: Path = WORLD_FABRIC_SEL_PATH) -> None:
        self.sel_path = sel_path
        self.sel_source = sel_path.read_text(encoding="utf-8")
        stmts = sel.parse(self.sel_source)
        self.consts: dict[str, float] = {}
        raw_fns: dict[str, N.Def] = {}
        for st in stmts:
            if isinstance(st, N.Def):
                if st.params is None and st.index is None:
                    if isinstance(st.body, N.Num):
                        self.consts[st.name] = float(st.body.text)
                    elif isinstance(st.body, N.Neg) and isinstance(st.body.expr, N.Num):
                        self.consts[st.name] = -float(st.body.expr.text)
                elif st.params is not None:
                    raw_fns[st.name] = st
        self.expanded_fns: dict[str, tuple[list[str], object]] = {}
        for name, fd in _close_defs(raw_fns, self.consts).items():
            pnames = [p.id if hasattr(p, "id") else str(p) for p in (fd.params or ())]
            self.expanded_fns[name] = (pnames, fd.body)
        self._numpy_env: dict[str, Callable[..., np.ndarray | float]] = {}
        self._compile_numpy_runtime()

    def _compile_numpy_runtime(self) -> None:
        fn_names = set(self.expanded_fns.keys())
        lines = ["import numpy as np"]
        for name, (pnames, body) in self.expanded_fns.items():
            expr = _lower_expr(body, "numpy", fn_names)
            lines.append(f"def sel_{name}({', '.join(pnames)}):\n    return {expr}")
        ns: dict[str, object] = {}
        exec("\n\n".join(lines), ns)
        for name in fn_names:
            self._numpy_env[name] = ns[f"sel_{name}"]  # type: ignore[assignment]

    def call(self, fn_name: str, *args: np.ndarray | float) -> np.ndarray | float:
        return self._numpy_env[fn_name](*args)

    def emit_targets(self) -> dict[str, str]:
        fn_names = set(self.expanded_fns.keys())
        cpp_metal, glsl, wgsl, js = (
            ["// Auto-compiled from sel/world_fabric.sel (100% MIT)"],
            ["#version 300 es\nprecision highp float;\n// Auto-compiled from sel/world_fabric.sel"],
            ["// Auto-compiled from sel/world_fabric.sel"],
            ["// Auto-compiled from sel/world_fabric.sel (ESM)"],
        )
        for name, (pnames, body) in self.expanded_fns.items():
            c_params = ", ".join(f"float {p}" for p in pnames)
            w_params = ", ".join(f"{p}: f32" for p in pnames)
            j_params = ", ".join(pnames)
            c_expr = _lower_expr(body, "c", fn_names)
            w_expr = _lower_expr(body, "wgsl", fn_names)
            j_expr = _lower_expr(body, "js", fn_names)
            cpp_metal.append(f"inline float sel_{name}({c_params}) {{\n  return {c_expr};\n}}")
            glsl.append(f"float sel_{name}({c_params}) {{\n  return {c_expr};\n}}")
            wgsl.append(f"fn sel_{name}({w_params}) -> f32 {{\n  return {w_expr};\n}}")
            js.append(f"export function sel_{name}({j_params}) {{\n  return {j_expr};\n}}")
        return {
            "cpp_metal": "\n\n".join(cpp_metal) + "\n",
            "webgl2_glsl": "\n\n".join(glsl) + "\n",
            "webgpu_wgsl": "\n\n".join(wgsl) + "\n",
            "javascript_esm": "\n\n".join(js) + "\n",
        }


DEFAULT_FABRIC = CompiledSelFabric()


def synthesize_tileable_textures(
    biome_key: str = "jungle",
    size: int = 256,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Evaluate `.sel` `fbm_weave`, `bump_du`, and `bump_dv` into tileable albedo, bump, and analytical normal maps."""
    pal = BIOMES[biome_key]
    u = np.linspace(0.0, 2.0 * math.pi, size, endpoint=False)
    uu, vv = np.meshgrid(u, u, indexing="xy")
    phase = float(seed % 997) * 0.173
    fbm = np.asarray(DEFAULT_FABRIC.call("fbm_weave", uu, vv, phase), dtype=np.float32)
    du = np.asarray(DEFAULT_FABRIC.call("bump_du", uu, vv, phase), dtype=np.float32)
    dv = np.asarray(DEFAULT_FABRIC.call("bump_dv", uu, vv, phase), dtype=np.float32)
    bump = ((fbm - fbm.min()) / max(float(fbm.max() - fbm.min()), 1e-6)).astype(np.float32)
    nx, ny, nz = -du, dv, np.ones_like(du)       # OpenGL: green is up the image, and v runs down it
    inv_len = 1.0 / np.maximum(np.sqrt(nx * nx + ny * ny + nz * nz), 1e-6)
    normals = np.stack([nx * inv_len, ny * inv_len, nz * inv_len], axis=-1).astype(np.float32)
    channels = [
        np.asarray(DEFAULT_FABRIC.call("strata_channel", bump, pal.lowland[c], pal.midland[c], pal.highland[c]), dtype=np.float32)
        for c in range(3)
    ]
    rgb = np.stack(channels, axis=-1)
    albedo = np.clip(rgb * 255.0, 0.0, 255.0).astype(np.uint8)
    return albedo, bump, normals


def synthesize_equirect_skybox(
    biome_key: str = "jungle",
    width: int = 512,
    height: int = 256,
    seed: int = 42,
) -> np.ndarray:
    """Evaluate `.sel` `sky_cloud_field` and `sky_aurora_ribbon` into an equirectangular skybox."""
    pal = BIOMES[biome_key]
    theta = np.linspace(0.0, 2.0 * math.pi, width, endpoint=False)[None, :]
    phi = np.linspace(0.5 * math.pi, -0.5 * math.pi, height)[:, None]
    elev = np.clip(np.sin(phi), 0.0, 1.0)
    sky = np.stack(
        [
            np.asarray(DEFAULT_FABRIC.call("sky_rayleigh_channel", elev, pal.sky_zenith[c], pal.sky_horizon[c]), dtype=np.float32)
            for c in range(3)
        ],
        axis=-1,
    )
    clouds = np.asarray(DEFAULT_FABRIC.call("sky_cloud_field", theta, phi, float(seed)), dtype=np.float32)
    cloud_mask = np.clip((clouds - (1.0 - pal.cloud_cover)) * 2.4, 0.0, 1.0) * (elev > 0.04)
    sky = sky * (1.0 - 0.55 * cloud_mask[..., None]) + np.array([0.96, 0.97, 0.99], np.float32) * (0.55 * cloud_mask[..., None])
    if pal.aurora > 0.0:
        ribbon = np.asarray(DEFAULT_FABRIC.call("sky_aurora_ribbon", theta, phi), dtype=np.float32)
        sky += pal.aurora * ribbon[..., None] * np.array([0.10, 0.72, 0.48], np.float32)
    return np.clip(sky * 255.0, 0.0, 255.0).astype(np.uint8)


# Building surfaces (`world_fabric.sel` section 9): what each is called in the .sel, its
# colours from dark to light, its size in metres for one 2*pi tile, and its roughness from dark to light.
@dataclass(frozen=True)
class BuildingSurface:
    key: str
    label: str
    dark: tuple[float, float, float]
    light: tuple[float, float, float]
    tile_m: float
    rust: tuple[float, float, float] | None = None
    rough: tuple[float, float] = (0.9, 0.9)


BUILDING_SURFACES: dict[str, BuildingSurface] = {
    "concrete": BuildingSurface("concrete", "Board-formed cast concrete", (0.46, 0.45, 0.43), (0.80, 0.79, 0.76), 4.0, rough=(0.92, 0.78)),
    "block": BuildingSurface("block", "Concrete block", (0.44, 0.44, 0.42), (0.78, 0.77, 0.74), 3.2, rough=(0.95, 0.85)),
    "corrugated": BuildingSurface("corrugated", "Corrugated galvanised steel", (0.50, 0.53, 0.55), (0.68, 0.70, 0.71), 6.0,
                                  rust=(0.45, 0.22, 0.10), rough=(0.42, 0.30)),
    "plate": BuildingSurface("plate", "Riveted steel plate", (0.22, 0.25, 0.28), (0.52, 0.56, 0.60), 8.0, rough=(0.55, 0.34)),
    # 6 bays of 2 m, 4 floors of 3.5 m
    "glass": BuildingSurface("glass", "Glass curtain wall", (0.07, 0.13, 0.19), (0.74, 0.77, 0.80), 13.0, rough=(0.04, 0.35)),
}


RUST_ROUGHNESS = 0.9


def _tone_and_rust(surf: BuildingSurface, uu: np.ndarray, vv: np.ndarray, phase: float) -> tuple[np.ndarray, np.ndarray | float]:
    """How far each texel is from the dark end of a surface to the light one, and how much of it is rust."""
    if surf.rust is None:
        return np.clip(np.asarray(DEFAULT_FABRIC.call(f"{surf.key}_tone", uu, vv, phase)), 0.0, 1.0), 0.0
    rust = np.clip((np.asarray(DEFAULT_FABRIC.call("corrugated_rust", uu, vv, phase)) - 0.25) * 1.8, 0.0, 1.0)
    return 0.5 + 0.5 * np.asarray(DEFAULT_FABRIC.call("concrete_mottle", uu, vv, phase)), rust


def synthesize_building_roughness(key: str = "concrete", size: int = 256, seed: int = 42) -> np.ndarray:
    """The roughness map (float32, 0..1) that goes with `synthesize_building_surface` of the same key, size and seed."""
    surf = BUILDING_SURFACES[key]
    u = np.linspace(0.0, 2.0 * math.pi, size, endpoint=False)
    tone, rust = _tone_and_rust(surf, *np.meshgrid(u, u, indexing="xy"), float(seed % 997) * 0.173)
    dark, light = surf.rough
    return np.clip((1.0 - rust) * (dark + (light - dark) * tone) + rust * RUST_ROUGHNESS, 0.0, 1.0).astype(np.float32)


def synthesize_building_surface(
    key: str = "concrete",
    size: int = 256,
    seed: int = 42,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Evaluate a `.sel` building surface into a tileable albedo (uint8), height and analytical normal map.

    The normals come from the surface's own `'[u]` / `'[v]` derivatives in `world_fabric.sel`, in the OpenGL
    convention: green is brighter where the surface faces the top of the image.
    Corrugated steel takes its colour from `corrugated_rust`; the others from their `_tone`.
    """
    surf = BUILDING_SURFACES[key]
    u = np.linspace(0.0, 2.0 * math.pi, size, endpoint=False)
    uu, vv = np.meshgrid(u, u, indexing="xy")
    phase = float(seed % 997) * 0.173
    height = np.asarray(DEFAULT_FABRIC.call(f"{key}_height", uu, vv, phase), dtype=np.float64)
    du = np.asarray(DEFAULT_FABRIC.call(f"{key}_du", uu, vv, phase), dtype=np.float64)
    dv = np.asarray(DEFAULT_FABRIC.call(f"{key}_dv", uu, vv, phase), dtype=np.float64)
    # d/du of the height per tile, scaled to a slope per pixel-ish so the bump reads at any size
    k = 1.0 / 16.0
    nx, ny, nz = -du * k, dv * k, np.ones_like(du)
    inv_len = 1.0 / np.sqrt(nx * nx + ny * ny + nz * nz)
    normals = np.stack([nx * inv_len, ny * inv_len, nz * inv_len], axis=-1).astype(np.float32)
    dark, light = np.array(surf.dark), np.array(surf.light)
    tone, rust = _tone_and_rust(surf, uu, vv, phase)
    rgb = dark + (light - dark) * tone[..., None]
    if surf.rust is not None:
        rust = np.asarray(rust)[..., None]
        rgb = (1.0 - rust) * rgb + rust * np.array(surf.rust)
    albedo = np.clip(rgb * 255.0, 0.0, 255.0).astype(np.uint8)
    return albedo, height.astype(np.float32), normals
