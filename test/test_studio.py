"""The browser studio in viewer/: its compiler against the Python one and finite differences, its shaders and exports in a real Chrome.

STRATAWEAVE_SOFTWARE_GPU=1 draws on the processor. STRATAWEAVE_REQUIRE_BROWSER=1 fails, where these tests would otherwise skip, when node,
Chrome, OpenCV or a WebGPU adapter is missing.
"""
import dataclasses
import json
import math
import os
import pathlib
import re
import shutil
import subprocess
import sys
import tempfile
import unittest
import warnings

import numpy as np

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
import chrome  # noqa: E402
from strataweave import (  # noqa: E402
    BIOMES, BUILDING_SURFACES, DEFAULT_FABRIC, WORLD_FABRIC_SEL_PATH, CompiledSelFabric, sel,
    synthesize_building_surface, synthesize_tileable_textures,
)

os.environ["OPENCV_IO_ENABLE_OPENEXR"] = "1"
try:
    import cv2
except ImportError:
    cv2 = None

ROOT = pathlib.Path(__file__).resolve().parent.parent
WORLD = WORLD_FABRIC_SEL_PATH.read_text(encoding="utf-8")
REQUIRED = bool(os.environ.get("STRATAWEAVE_REQUIRE_BROWSER"))


def need(have, what):
    if not have:
        if REQUIRED:
            raise RuntimeError(f"{what} is missing")
        raise unittest.SkipTest(f"{what} is missing")


def node(**job):
    need(shutil.which("node"), "node")
    out = subprocess.run(["node", str(ROOT / "test/browser/compile.mjs")], input=json.dumps(job), capture_output=True, text=True, timeout=120)
    if out.returncode:
        raise RuntimeError(out.stderr)
    return json.loads(out.stdout)


def tree(e):
    if isinstance(e, (tuple, list)):
        return [tree(x) for x in e]
    if dataclasses.is_dataclass(e):
        return {"t": type(e).__name__, **{f.name: tree(getattr(e, f.name)) for f in dataclasses.fields(e)}}
    return e


def samples(params, n=200, seed=5):
    """Arguments inside the range each parameter has in use."""
    rng, out = np.random.default_rng(seed), []
    for p in params:
        lo, hi = {"x": (-1300, 1300), "z": (-1300, 1300), "seed": (0, 99), "phase": (0, 40), "phi": (-1.5, 1.5), "elev": (0, 1), "bump_t": (0, 1), "height_t": (0, 1), "sharp": (1, 60),
                  "sa": (1, 60), "sb": (1, 60), "c2": (1, 9), "time": (0, 60)}.get(p, (0, 1) if p.endswith("_c") else (0.1, 2 * math.pi))
        out.append(rng.uniform(lo, hi, n))
    return out


def python_fabric(source):
    with tempfile.TemporaryDirectory() as d:
        path = pathlib.Path(d) / "f.sel"
        path.write_text(source, encoding="utf-8")
        return CompiledSelFabric(path)


EXPRESSIONS = """a + b * c - d / e | a - b - c | a / b / c | a ^ b ^ c | -a ^ 2 | -a * b | a * -b | 2 ^ -3 | 10^-3 * x | f(x, y) | f (x) | f -x | f - x | f-x | W x + b | 2 W x
(a, b) | (a) | [1, 2, 3] | [[1, 2], [3, 4]] | ||x|| | ||x||_1 | ||W x - y||^2 | x' | f(x)' | u[i, j] | u[1..N-1, :] | '[x] f(x) | '[x] a + b | -('[v] g(u, v)) | ('[u] ('[u] g(u, v))) + ('[v] ('[v] g(u, v)))
+[i] x[i] | *[i: 1..n] a[i] | @[x] f(x) | @+[x] f(x) st x > 0, x < 1 | _[x] f(x) | ^[x] f(x) | %[x; t] f(x) | int[t: 0..10] g(t) | all[i] y[i] > 0 | any[i] y[i] > 0 and z | E[x] f(x) | \\x. x + 1 | \\x y. x * y | a = b | a != b | a <= b and c >= d or not e
a >> b | a & b | a . b | ?w * x | 1e-3 + 2.5E+4 | .5 | 3. | @ f | "text" | a ** 2 | 0..10 | x_1 + y_2 | {a}
a + | * a | (a | a) | [1, 2 | '[x | f(,) | a = b = c | '[] f | a $ b | 1.2.3 | +[] x | || x""".replace("\n", " | ").split(" | ")

PROGRAMS = {
    "powers": "f(x, y) = (x - 3.0)^3 * y^2 + (x * y)^2 / (1.0 + y^2)\nd(x, y) = '[x] f(x, y)\ne(x, y) = '[y] f(x, y)",
    "chain": "w(x, y) = sin(x * y) + exp(0.3 * cos(x))\nf(x, y) = sqrt(2.0 + w(x, y)) / (1.5 + cos(y))\nd(x, y) = '[x] f(x, y)\ne(x, y) = '[y] f(x, y)",
    "second": "f(x, y) = exp(sin(x) * cos(2.0 * y)) * x\nd(x, y) = '[x] ('[y] f(x, y))\ne(x, y) = '[y] ('[y] f(x, y))",
    "constants": "k = 2.5\nn = -1.25\nf(x, y) = k * sin(n * x) - -y * k\nd(x, y) = '[x] f(x, y)\ne(x, y) = '[y] f(x, y)",
}


class TestBrowserCompiler(unittest.TestCase):
    """viewer/sel.mjs and compiler.mjs, run by node."""

    def test_parses_as_the_python_parser_does(self):
        sources = [WORLD, *PROGRAMS.values(), *(f"r = {e}" for e in EXPRESSIONS), *EXPRESSIONS, "f(x) = g(x) where g(x) = x^2", "u[i] = i + 1", "a = 1 -- note\n\n-- alone\nb = 2",
                   "f(x) =\n  x\n  + 1\ng(x) = 2"]
        refused = 0
        for src, got in zip(sources, node(kind="parse", sources=sources), strict=True):
            with self.subTest(source=src[:60]), warnings.catch_warnings():
                warnings.simplefilter("ignore")
                try:
                    want = tree(sel.parse(src))
                except Exception as e:                      # the lexer and the parser raise classes of their own
                    refused += 1
                    self.assertIn("error", got, f"Python refuses this: {e}")
                    continue
                self.assertNotIn("error", got)
                self.assertEqual(got["ast"], json.loads(json.dumps(want)))
        self.assertGreater(refused, 8)

    def test_every_function_of_the_world_fabric_has_pythons_values(self):
        fns = DEFAULT_FABRIC.expanded_fns
        calls = [[n, [a.tolist() for a in samples(ps)]] for n, (ps, _) in fns.items()]
        for kind in ("evaluate", "module"):                 # evaluated here, and as the JavaScript module the page offers
            got = node(kind=kind, source=WORLD, calls=calls)
            self.assertEqual([n.removeprefix("sel_") for n in sorted(got["names"], key=lambda n: n.removeprefix("sel_"))], sorted(fns))
            for (n, args), values in zip(calls, got["values"], strict=True):
                with self.subTest(function=n, kind=kind):
                    want = np.broadcast_to(DEFAULT_FABRIC.call(n, *map(np.array, args)), 200)
                    np.testing.assert_allclose(np.array(values, float), want, rtol=2e-6, atol=0)

    def test_programs_have_pythons_values_and_derivatives(self):
        args = samples(["u", "v"])
        for key, src in PROGRAMS.items():
            py, got = python_fabric(src), node(kind="evaluate", source=src, calls=[[n, [a.tolist() for a in args]] for n in "fde"])
            self.assertEqual(got["errors"], [])
            for n, values in zip("fde", got["values"]):
                with self.subTest(program=key, function=n):
                    np.testing.assert_allclose(values, py.call(n, *args), rtol=1e-9, atol=1e-9)

    def test_derivatives_match_finite_differences(self):
        """Each declared gradient of the file, and expressions the Python compiler cannot take, against central differences."""
        pairs = [("terrain_seeded", "terrain_dx", 0), ("terrain_seeded", "terrain_dz", 1), ("fbm_weave", "bump_du", 0), ("fbm_weave", "bump_dv", 1), ("silk_manifold", "silk_du", 0), ("silk_manifold", "silk_dv", 1),
                 ("caustic_psi", "caustic_curl_y", 0), *((f"{k}_height", f"{k}_{d}", i) for k in BUILDING_SURFACES for i, d in enumerate(("du", "dv")))]
        more = """f(u, v) = (sin(u) - 0.5)^5 * v^-2 + 2.0^3 * cos(u * v)
f_du(u, v) = '[u] f(u, v)
f_dv(u, v) = '[v] f(u, v)
g(u, v) = f(v, 2.0 * u + 1.0)
g_du(u, v) = '[u] g(u, v)
g_dv(u, v) = '[v] g(u, v)
s(u, v) = f_du(v, u + v)
s_du(u, v) = '[u] s(u, v)
s_dv(u, v) = '[v] s(u, v)"""
        pairs += [(f, f"{f}_{d}", i) for f in "fgs" for i, d in enumerate(("du", "dv"))]
        calls, eps, params = [], [], {n: p for n, (p, _) in DEFAULT_FABRIC.expanded_fns.items()}
        for f, d, i in pairs:
            args = samples(params.get(f, ["u", "v"]), 120)
            h = 1e-2 if f == "terrain_seeded" else 1e-5
            eps.append(h)
            for k in (2, 1, -1, -2):                                 # fourth order
                calls.append([f, [(a + k * h * (j == i)).tolist() for j, a in enumerate(args)]])
            calls.append([d, [a.tolist() for a in args]])
        got = node(kind="evaluate", source=WORLD + "\n" + more, calls=calls)
        self.assertEqual(got["errors"], [])
        for k, (f, d, _) in enumerate(pairs):
            with self.subTest(derivative=d):
                p2, p1, m1, m2, exact = (np.array(v, float) for v in got["values"][5 * k:5 * k + 5])
                np.testing.assert_allclose(exact, (8 * (p1 - m1) - (p2 - m2)) / (12 * eps[k]), atol=1e-6 * max(1.0, float(np.abs(exact).max())), rtol=1e-6)

    def test_both_compilers_refuse_the_same_programs_and_say_where_and_why(self):
        cases = {
            "h(u, v) = sin(u) *": ("expected an expression", 1), "h(u, v) = 2 * w": ("'w' is not defined", 1), "h(u, v) = tan(u)": ("'tan' is not defined", 1), "a = 1\nh(u, v) = h(v, u)": ("in terms of itself", 2),
            "h(u, v) = sin(u, v)": ("takes 1 argument", 1), "h(u, v) = '[w] u": ("cannot differentiate by 'w'", 1), "h(u, v) = 1.0 / 0.0": ("division by zero", 1), "h(u, v) = u\nh(u, v) = v": ("defined twice", 2),
            "h(u, v) = +[i] u": ("cannot lower the binder", 1), "h(u, v) = 2 u": ("not lowered", 1), "h(u, u) = u": ("listed twice", 1),
            "k = 2.0\nh(u) = '[k] (k * u)": ("cannot differentiate by 'k'", 2), "h(u, v) = '[u, v] (u * v)": ("one variable at a time", 1), "h(u, v) = '[u] u^v": ("exponent is not a constant", 1),
            "h(u, v) = '[u] (2.0^u)": ("exponent is not a constant", 1), "h(u, v) =\n  u\n  + sin(w)": ("'w' is not defined", 3), "f(x) = 1.0 / x\nh(u) = u + f(0.0)": ("division by zero", 2),
            "h(u) = u / (1.0 - 1.0)": ("division by zero", 1), "h(u) = u + 0.0^-2": ("division by zero", 1), "h(u) = 1.0 / sin(0.0 * u)": ("division by zero", 1), "h(u) = u^1025": ("beyond 1024", 1),
            "h(u) = u * 1e39": ("not a finite 32-bit number", 1), "h(u) = exp(1000.0) * u": ("not a finite 32-bit number", 1), "h(u) = sqrt(-1.0) * u": ("not a finite 32-bit number", 1), "a = b\nb = a": ("in terms of itself", 1),
            "f(x) = g(x)\ng(x) = f(x)": ("in terms of itself", 1), "sin(x) = x": ("built-in function", 1), "h(u) = sin": ("needs an argument", 1), "f(x) = x\nh(u) = f": ("is a function", 2), "k = 1.0\nh(u) = k(u)": ("is a number", 2),
            "h(u) = f(u) where f(x) = x": ("'where' is not lowered", 1), "u[i] = 2.0": ("only definitions", 1), "1.0 + 2.0": ("only definitions", 1), "h(u) = f -u": ("put a space after '-'", 1), "h(f) = f(2.0)": ("'f' is not defined", 1),
            **{f"h(u, v) = u {op} v": (f"cannot lower the operator '{op}'", 1) for op in (">>", "&", "and", "or", "<", "<=", ">", ">=", "=", "!=", ".", "..")},
            **{f"h(u, v) = {e}": ("cannot lower", 1) for e in ("not u", "u'", "||u||", "[u, v]", "(u, v)", "u[1]", "\\x. x", "?u", '"u"', "int[t: 0..1] t", "@[x] x", "min[x] x")},
        }
        for (src, (text, line)), got in zip(cases.items(), node(kind="diagnose", sources=list(cases)), strict=True):
            with self.subTest(source=src):
                self.assertTrue(any(text in e["message"] and e["line"] == line for e in got["errors"]), got)
                with self.assertRaises(Exception) as said:
                    python_fabric(src)
                self.assertIn(text, str(said.exception))
                first = next(e for e in got["errors"] if text in e["message"])
                self.assertRegex(str(said.exception), rf"^line {line}, col {first['col']}: ")
                self.assertIn(src.split("\n")[line - 1], str(said.exception))

    def test_both_compilers_take_the_same_programs(self):
        sources = ["k = 2.0 * 3.0\nh(u, v) = k * u - v", "h(u, v) = k * u\nk = -m^2 + sin(1.0)\nm = f(0.5)\nf(x) = x / 3.0", "h(u, v) = '[u] (u^-2 * v)", "h(u, v) = ('[u] u^(1.0 + 2.0)) + u^v",
                   "h(u, v) = g(v, u)\ng(a, b) = '[a] f(b, a)\nf(a, b) = a * b^5", "k = 3.0\nh(k, v) = '[k] (k * k * v)", "h(lambda, in) = lambda * in ** 3", "h(u, v) = (u - u) / v + u^0", "h(u, v) = 0.1 * u^0.5 - -v"]
        u, v = np.random.default_rng(2).uniform(0.2, 2.0, (2, 50))
        for src in sources:
            with self.subTest(source=src):
                got = node(kind="evaluate", source=src, calls=[["h", [u.tolist(), v.tolist()]]])
                self.assertEqual(got["errors"], [])
                np.testing.assert_allclose(got["values"][0], np.broadcast_to(python_fabric(src).call("h", u, v), 50), rtol=1e-12)

    def test_a_false_gradient_is_reported_and_parameters_become_sliders(self):
        got = node(kind="link", source="h(u, v, k, phase) = k * u * v + phase\nh_du(u, v, k, phase) = k * u\nh_dv(u, v, k, phase) = k * u", stock=WORLD, view="weave", height="h")
        self.assertEqual([w["line"] for w in got["warnings"]], [2])
        self.assertEqual(got["extras"], ["k"])

    def test_a_gradient_written_another_way_is_not_called_false(self):
        h = "h(u, v, k) = (u + v)^2 + k * sin(u) / (2.0 + cos(v))\n"
        right = "h_du(u, v, k) = 2.0 * u + 2.0 * v + k * cos(u) / (2.0 + cos(v))\nh_dv(k, u, v) = 0.0 * k\n"
        cases = {
            h + right.split("\n")[0]: [], h + "h_du(u, v, k) = 2.0 * u + 2.0 * v + k * cos(u) / (2.0 + cos(v)) + 0.0001": [2], h + "h_du(u, v) = 2.0 * (u + v)": [2], "h(u, v, phase) = u * v\nh_du(u, v) = v": [],
            "h(u, v) = exp(u) * exp(v)\nh_dv(u, v) = exp(u + v)": [], "h(u, v) = sqrt(u - 3.0) * v\nh_du(u, v) = v / (2.0 * sqrt(u - 3.0))\nh_dv(u, v) = sqrt(u - 3.0) * 1.01": [3],
            "h(u, v, a, b) = a * u + b * v\nh_du(u, v, b, a) = a + 0.0 * b\nh_dv(u, v, b, a) = a": [3], "h(u, v) = 2.0\nh_du(u, v) = 0.001 * u": [2],
            "h(u, v) = u * v\nh_du(u, v) = sqrt(-1.0 - u * u)": [2], "h(u, v) = u * v\nh_du(u, v) = v * sqrt(u - 3.0) / sqrt(u - 3.0)": [2],
        }
        for source, lines in cases.items():
            with self.subTest(source=source):
                self.assertEqual([w["line"] for w in node(kind="link", source=source, stock=WORLD, view="weave", height="h")["warnings"]], lines)

    def test_a_gradient_too_large_to_hold_is_not_called_false(self):
        """Numbers past the largest a computer holds still have a value; the root of a negative number has none."""
        h = "t_height(x, z) = 1.0 / (1.0 + exp(-x))\n"
        cases = {
            h + "t_dx(x, z) = exp(x) / (1.0 + exp(x))^2": [], h + "t_dx(x, z) = exp(-x) / (1.0 + exp(-x))^2": [], h + "t_dx(x, z) = 1.0 / (exp(x) + 2.0 + exp(-x))": [],
            h + "t_dx(x, z) = 1.001 * exp(x) / (1.0 + exp(x))^2": [2], h + "t_dx(x, z) = exp(x) / (1.0 + exp(x))^2 + 1e-9 * sqrt(-1.0 - exp(x))": [2],
            h + "t_dx(x, z) = exp(x) / (1.0 + exp(x))^2 + 1e-9 * sqrt(x)": [2],
            "t_height(x, z) = x * z\nt_dx(x, z) = z * exp(x) / exp(x)": [], "t_height(x, z) = x * z\nt_dx(x, z) = z * exp(1000.0 + x * x) / exp(999.0 + x * x)": [2],
            "t_height(x, z) = x * z\nt_dx(x, z) = z * sqrt(exp(x * x)^2) / exp(x * x)": [], "t_height(x, z) = x * z\nt_dx(x, z) = exp(2000.0 + z)": [2],
            "t_height(x, z) = exp(2.0 * x)\nt_dx(x, z) = 2.0 * exp(x) * exp(x)": [], "t_height(x, z) = exp(4000.0 + x)\nt_dx(x, z) = exp(3000.0 - z) * exp(z) * exp(1000.0 + x)": [],
            "t_height(x, z) = exp(4000.0 + x)\nt_dx(x, z) = 1.001 * exp(4000.0 + x)": [2],
        }
        for source, lines in cases.items():
            with self.subTest(source=source):
                self.assertEqual([w["line"] for w in node(kind="link", source=source, stock=WORLD, view="terrain", height="t_height")["warnings"]], lines)

    def test_a_false_gradient_is_reported_where_the_true_one_overflows(self):
        cases = [("terrain", "t_height", f"t_height(x, z) = {h}\nt_dx(x, z) = {d}") for h, d in (
            ("exp(x)", "0.0 - exp(x)"), ("exp(x)", "cos(x)"), ("exp(x)", "2.0 * exp(x)"), ("exp(x)", "exp(-x)"), ("exp(x) * z", "exp(x) * x"), ("exp(-x)", "exp(-x)"), ("exp(2.0 * x)", "exp(2.0 * x)"))]
        cases += [("weave", "h", f"h(u, v) = {h}\nh_du(u, v) = {d}") for h, d in (("exp(150.0 * u)", "cos(u)"), ("exp(150.0 * u)", "-150.0 * exp(150.0 * u)"), ("exp(150.0 * u)", "0.0 * u"))]
        for view, height, source in cases:
            with self.subTest(source=source):
                self.assertEqual([w["line"] for w in node(kind="link", source=source, stock=WORLD, view=view, height=height)["warnings"]], [2])
        for right in ("exp(x)", "exp(0.5 * x)^2", "exp(x - z) * exp(z)", "1.0 / exp(-x)"):
            with self.subTest(right=right):
                self.assertEqual(node(kind="link", source=f"t_height(x, z) = exp(x)\nt_dx(x, z) = {right}", stock=WORLD, view="terrain", height="t_height")["warnings"], [])

    def test_every_parameter_becomes_a_slider(self):
        names = [f"k{i}" for i in range(200)]
        source = f"h(u, v, {', '.join(names)}) = sin(u) * ({' + '.join(f'{n} * cos({i}.0 * v)' for i, n in enumerate(names))})"
        self.assertEqual(node(kind="link", source=source, stock=WORLD, view="weave", height="h")["extras"], names)

    def test_palettes_and_presets(self):
        got = node(kind="data", source=WORLD)
        text = json.dumps(got["biomes"])
        self.assertEqual(list(got["biomes"]), list(BIOMES))
        for k, p in BIOMES.items():
            b = got["biomes"][k]
            self.assertEqual([b[n] for n in ("label", "zenith", "horizon", "sea", "low", "mid", "high", "peak", "cloud", "aurora")],
                             [p.label, *map(list, (p.sky_zenith, p.sky_horizon, p.sea_deep, p.lowland, p.midland, p.highland, p.peak)), p.cloud_cover, p.aurora], text)
        self.assertEqual(list(got["surfaces"]), list(BUILDING_SURFACES))
        for k, p in BUILDING_SURFACES.items():
            s = got["surfaces"][k]
            self.assertEqual([s["label"], s["dark"], s["light"], s["tile"], s.get("rust"), s["rough"]], [p.label, list(p.dark), list(p.light), p.tile_m, list(p.rust) if p.rust else None, list(p.rough)])
        for k, p in got["presets"].items():
            with self.subTest(preset=k):
                self.assertEqual((p["errors"], p["warnings"]), ([], []))
                for code in p["shaders"]:                 # normals come from the formulas alone
                    self.assertNotRegex(code, r"dFd[xy]|dpd[xy]|fwidth")

    def test_the_page_asks_for_nothing_outside_the_repository(self):
        for f in (ROOT / "viewer").iterdir():
            with self.subTest(file=f.name):
                self.assertNotRegex(f.read_text(encoding="utf-8").replace("http://www.w3.org/2000/svg", ""), r"https?://")
        self.assertEqual((ROOT / "viewer/world_fabric.sel").read_text(encoding="utf-8"), WORLD)


def _calls():
    """What each function of the file is called with on the GPU: a square of its first two parameters, and values for the rest."""
    rest = {"phase": 7.266, "seed": 42.0, "time": 12.5, "c0": 1.0, "c1": 0.9, "c2": 1.2, "w0": 1.1, "wz0": 0.7, "height_t": 0.8, "mid_c": 0.5, "high_c": 0.9, "hor_c": 0.8, "sa": 40.0, "sb": 25.0}
    first = {"x": (-1400.0, 2800.0), "z": (-1400.0, 2800.0), "theta": (-math.pi, 2 * math.pi), "phi": (-math.pi / 2, math.pi), "bump_t": (0.0, 1.0), "low_c": (0.1, 0.8), "elev": (-0.2, 1.2), "zen_c": (0.1, 0.8), "sharp": (5.0, 700.0), "s": (-1.0, 2.0)}
    out = {}
    for name, (params, _) in DEFAULT_FABRIC.expanded_fns.items():
        (a0, w), (b0, h) = [first.get(p, (0.0, 2 * math.pi)) for p in (*params, "")[:2]]
        out[name] = {"domain": [a0, b0, w, h], "rest": [rest[p] for p in params[2:]]}
    return out


CALLS = _calls()


class Browser:
    """What the page does on one backend. Each mode of test/browser/studio.mjs runs once, when a test first asks for it."""
    backend = ""

    @classmethod
    def setUpClass(cls):
        need(chrome.find(), "Chrome")
        cls.flags, cls.answers = chrome.flags_for(cls.backend), {}
        need(cls.flags is not None, "a software WebGPU adapter that works:\n" + "\n".join(chrome.refused) + "\nso it")

    def answer(self, mode, **more):
        key = (mode, *more.items())
        if key not in self.answers:
            got = self.answers[key] = chrome.run({"mode": mode, "backend": self.backend, **more}, self.flags, timeout=600)
            self.assertEqual(got["errors"], [])
        return self.answers[key]

    def test_every_view_compiles_and_draws(self):
        got = self.answer("views")
        self.assertEqual(got["backend"], {"webgpu": "WebGPU", "webgl2": "WebGL2"}[self.backend])
        self.assertEqual(got["module"], [])
        self.assertEqual(len(got["views"]), 12)
        self.assertRegex(got["rate"][0], r"^\d+ × \d+, [\d.]+ fps, [\d.]+ ms$")
        for key, v in got["views"].items():
            with self.subTest(view=key):
                self.assertRegex(v["status"], "^Compiled ")
                self.assertEqual((v["bad"], v["stale"], v["warnings"]), (False, False, ""))
                self.assertGreater(v["deviation"], 5)          # not a blank picture
                self.assertTrue(5 < v["mean"] < 245, v["mean"])
                if self.backend == "webgl2" or chrome.canvas_reaches_page:      # always so on a real GPU
                    self.assertGreater(v["shown"], 5)

    def test_the_shader_has_pythons_heights_normals_and_derivatives(self):
        got = self.answer("views")
        slopes = {"fbm_weave": ("bump_du", "bump_dv"), "silk_manifold": ("silk_du", "silk_dv"), "terrain_seeded": ("terrain_dx", "terrain_dz"), "caustic_psi": ("caustic_curl_y", "caustic_curl_x"),
                  **{f"{k}_height": (f"{k}_du", f"{k}_dv") for k in BUILDING_SURFACES}}
        seen = set()
        for r in got["raw"]:
            if r["height"] not in slopes:
                continue                                       # the user's own surface: no Python for it
            seen.add(r["height"])
            n, (x0, y0, w, h) = r["size"], r["domain"]
            a, b = np.meshgrid(x0 + w * np.arange(n) / n, y0 + h * np.arange(n) / n, indexing="xy")
            rest = [{"phase": r["anim"][0], "seed": r["anim"][1], "time": r["anim"][2], **r["extras"]}[p] for p in DEFAULT_FABRIC.expanded_fns[r["height"]][0][2:]]
            call = lambda f: np.broadcast_to(DEFAULT_FABRIC.call(f, a, b, *rest), a.shape)  # noqa: E731
            z, du, dv = call(r["height"]), *(call(f) for f in slopes[r["height"]])
            if r["height"] == "caustic_psi":
                dv = -dv
            data = np.frombuffer(got["files"][r["name"]], "<f4").reshape(n, n, 4).astype(float)
            with self.subTest(surface=r["height"], map=r["map"]):
                if r["map"] == 2:
                    lap = call("caustic_laplacian") if r["height"] == "caustic_psi" else np.zeros_like(z)
                    # 32-bit angles: where 6u = 6 pi it is off by up to 1e-6, and the slope of a seam of sharpness 700 by thousands of times that
                    for c, want in enumerate((z, du, dv, lap)):
                        np.testing.assert_allclose(data[..., c], want, atol=max(2e-3 if c else 2e-4, 2e-4 * float(np.abs(want).max())), rtol=0)
                else:
                    want = np.stack([-du * r["scale"], dv * r["scale"], np.ones_like(z)], -1)      # green is up the image
                    want /= np.linalg.norm(want, axis=-1, keepdims=True)
                    np.testing.assert_allclose(data[..., :3], want, atol=1e-3, rtol=0)
                    np.testing.assert_allclose(np.linalg.norm(data[..., :3], axis=-1), 1.0, atol=1e-5)
                    self.assertGreater(data[..., 2].min(), 0)
        self.assertEqual(seen, set(slopes))

    def test_every_function_has_pythons_values_on_the_gpu(self):
        got = self.answer("functions", calls=json.dumps(CALLS))
        self.assertEqual(sorted(got["names"]), sorted(DEFAULT_FABRIC.expanded_fns))
        for name, (params, _) in DEFAULT_FABRIC.expanded_fns.items():
            seen = np.frombuffer(got["files"][name], "<f4").reshape(64, 64, 4).astype(float)
            (x0, y0, w, h), at = CALLS[name]["domain"], np.arange(64) / 64
            a, b = np.meshgrid(x0 + w * at, y0 + h * at, indexing="xy")
            want = np.broadcast_to(DEFAULT_FABRIC.call(name, *[a, b, *CALLS[name]["rest"]][:len(params)]), a.shape)
            slope = re.search(r"_(d[uvxz]|laplacian|curl_[xy])$", name)
            most = float(np.abs(want).max())
            with self.subTest(function=name):
                self.assertGreater(np.ptp(want), 0)                    # a call that shows something
                np.testing.assert_allclose(seen[..., 0], want, atol=max(2e-3, 2e-4 * most) if slope else 2e-4 * max(1.0, most), rtol=0)

    def test_larger_maps_are_pythons_too(self):
        # every surface above one strip; the largest sizes are too slow without a GPU
        sizes = [[k, 512 if chrome.software() else 1024] for k in ("strata", *BUILDING_SURFACES)] + ([] if chrome.software() else [["glass", 2048], ["plate", 4096]])
        got = self.answer("sizes", sizes=json.dumps(sizes))
        for key, size in sizes:
            n = min(size, 1024)                                # above that, every second or fourth texel is one of Python's 1024 px map
            step = size // n
            albedo, _, normals = synthesize_tileable_textures("desert", n, 42) if key == "strata" else synthesize_building_surface(key, n, 42)
            u = np.arange(n) * 2 * math.pi / n
            raw = np.asarray(DEFAULT_FABRIC.call("fbm_weave" if key == "strata" else f"{key}_height", *np.meshgrid(u, u, indexing="xy"), 42 * 0.173))
            with self.subTest(surface=key, size=size):
                whole = {name: self.decode(got, f"{key}-{size}-{name}") for name in ("albedo.png", "normal.png", "normal.exr", "height.png", "height.exr")}
                self.assertEqual({m.shape[:2] for m in whole.values()}, {(size, size)})
                read = lambda name: whole[name][::step, ::step]  # noqa: B023, E731
                low, high = whole["height.exr"].min(), whole["height.exr"].max()
                self.assertLessEqual(np.abs(read("albedo.png")[..., :3].astype(int) - albedo.astype(int)).max(), 1)
                np.testing.assert_allclose(read("height.exr"), raw, atol=2e-4, rtol=0)
                self.assertLessEqual(np.abs(read("height.png")[..., 0] - 255 * (raw - low) / (high - low)).max(), 0.7)
                np.testing.assert_allclose(read("normal.exr"), normals, atol=1e-3, rtol=0)
                self.assertLessEqual(np.abs(read("normal.png")[..., :3] - 255 * (0.5 + 0.5 * normals)).max(), 0.7)

    def decode(self, got, name):
        need(cv2, "OpenCV")
        img = cv2.imdecode(np.frombuffer(got["files"][name], np.uint8), cv2.IMREAD_UNCHANGED)
        self.assertIsNotNone(img, name)
        return cv2.cvtColor(img, cv2.COLOR_BGRA2RGBA if img.shape[-1] == 4 else cv2.COLOR_BGR2RGB) if img.ndim == 3 else img

    def test_exported_files_read_back_as_pythons_maps(self):
        got = self.answer("exports", large=not chrome.software())
        for key, seed in (("strata", 42), ("concrete", 11), ("block", 42), ("corrugated", 42), ("plate", 42), ("glass", 42)):
            albedo, height, normals = synthesize_tileable_textures("desert", 256, seed) if key == "strata" else synthesize_building_surface(key, 256, seed)
            with self.subTest(surface=key):
                png = {m: self.decode(got, f"{key}-{m}.png") for m in ("albedo", "height", "normal")}
                exr = {m: self.decode(got, f"{key}-{m}.exr") for m in ("albedo", "height", "normal")}
                for m in png:
                    self.assertEqual((png[m].shape, png[m].dtype, exr[m].dtype), ((256, 256, 4), np.uint8, np.float32))
                    self.assertTrue((png[m][..., 3] == 255).all() and np.isfinite(exr[m]).all())
                # Python cuts to 8 bits where the page rounds, so one step apart is the same colour
                self.assertLessEqual(np.abs(png["albedo"][..., :3].astype(int) - albedo.astype(int)).max(), 1)
                srgb = np.where(exr["albedo"] <= 0.0031308, exr["albedo"] * 12.92, 1.055 * np.maximum(exr["albedo"], 1e-9) ** (1 / 2.4) - 0.055)
                self.assertLessEqual(np.abs(srgb * 255 - png["albedo"][..., :3]).max(), 0.51)
                raw = np.asarray(DEFAULT_FABRIC.call("fbm_weave" if key == "strata" else f"{key}_height", *np.meshgrid(*[np.arange(256) * 2 * math.pi / 256] * 2, indexing="xy"), (seed % 997) * 0.173))
                np.testing.assert_allclose(exr["height"], raw, atol=2e-4)
                level = (raw - raw.min()) / (raw.max() - raw.min())
                self.assertLessEqual(np.abs(png["height"][..., 0] - 255 * level).max(), 0.6)
                np.testing.assert_allclose(exr["normal"], normals, atol=1e-3)
                np.testing.assert_allclose(np.linalg.norm(exr["normal"], axis=-1), 1.0, atol=1e-4)
                self.assertGreater(exr["normal"][..., 2].min(), 0)
                self.assertLessEqual(np.abs(png["normal"][..., :3] - 255 * (0.5 + 0.5 * normals)).max(), 0.7)
                # the last column leads on to the first instead of repeating it
                self.assertGreater(np.abs(exr["height"][:, 0] - exr["height"][:, -1]).max(), 0)
        tall = self.decode(got, "tall.exr")
        self.assertEqual(tall.shape, (512, 512))
        uu, vv = np.meshgrid(*[np.arange(512) * 2 * math.pi / 512] * 2, indexing="xy")
        np.testing.assert_allclose(tall, DEFAULT_FABRIC.call("concrete_height", uu, vv, 42 * 0.173), atol=2e-4)
        self.assertEqual(self.decode(got, "tall.png").shape, (512, 512, 4))
        if not chrome.software():                              # the largest size, too slow without a GPU
            normal, large = self.decode(got, "large.png"), self.decode(got, "large.exr")
            self.assertEqual((normal.shape, large.shape), ((4096, 4096, 4), (4096, 4096)))
            np.testing.assert_allclose(large[::8, ::8], tall, atol=2e-5)

    @staticmethod
    def notes(data):
        """The text a PNG or an EXR carries, read as the formats define it."""
        out = {}
        if data[:4] == b"\x89PNG":
            at = 8
            while at < len(data):
                size, kind = int.from_bytes(data[at:at + 4], "big"), data[at + 4:at + 8]
                if kind == b"iTXt":
                    key, rest = data[at + 8:at + 8 + size].split(b"\0", 1)
                    assert rest[:4] == b"\0\0\0\0"       # not compressed, no language, no translated name
                    out[key.decode("latin-1")] = rest[4:].decode("utf-8")
                at += size + 12
            return out
        at = 8
        while data[at]:
            name, at = data[at:data.index(b"\0", at)].decode(), data.index(b"\0", at) + 1
            kind, at = data[at:data.index(b"\0", at)].decode(), data.index(b"\0", at) + 1
            size, at = int.from_bytes(data[at:at + 4], "little"), at + 4
            assert len(name) <= 31
            if kind == "string":
                out[name] = data[at:at + size].decode("utf-8")
            at += size
        return out

    def test_a_file_says_how_to_make_it_again(self):
        got = self.answer("exports", large=not chrome.software())
        for name in ("own-height.png", "own-height.exr", "own-normal.png", "own-normal.exr", "terrain-height.png", "terrain-height.exr", "terrain-normal.png", "terrain-normal.exr", "glass-albedo.png", "strata-albedo.exr"):
            with self.subTest(file=name):
                notes, png = self.notes(got["files"][name]), name.endswith("png")
                made = json.loads(notes["StrataWeave" if png else "strataweave"])
                source, built_in = (notes.get(k) for k in (("Selection Calculus", "Selection Calculus built in") if png else ("selSource", "selBuiltIn")))
                if made["map"] == "albedo":
                    self.assertEqual({k: made[k] for k in ("material", "biome") if k in made}, {"material": "glass"} if "glass" in name else {"biome": "desert"})
                    continue
                if name.startswith("own"):
                    self.assertIn("∂h/∂u, naïve", source)
                    self.assertEqual((made["seed"], made["frequency"], made["parameters"]), (1234, 2.5, {"k": 4.35}))
                n, f = made["size"], python_fabric(source)
                if made["surface"] not in f.expanded_fns:
                    f = python_fabric(built_in)
                x0, y0, w, h = made.get("domain") or (0, 0, 2 * math.pi * made["frequency"], 2 * math.pi * made["frequency"])
                a, b = np.meshgrid(x0 + w * np.arange(n) / n, y0 + h * np.arange(n) / n, indexing="xy")
                rest = [{**made["parameters"], **{k: made[k] for k in ("phase", "seed", "time")}}[p] for p in f.expanded_fns[made["surface"]][0][2:]]
                z = f.call(made["surface"], a, b, *rest)
                img = self.decode(got, name)
                if made["map"] == "height":
                    if png:
                        lo, hi = map(float, notes["Height range"].split())
                        self.assertLessEqual(np.abs(img[..., 0] - 255 * (z - lo) / (hi - lo)).max(), 0.6)
                    else:
                        np.testing.assert_allclose(img, z, rtol=0, atol=2e-4 * max(1.0, np.abs(z).max()))
                    continue
                # the slope of what was recorded, by central differences; the studio scales it by the frequency too
                e = 1e-5 if name.startswith("own") else 1e-2
                du, dv = ((f.call(made["surface"], a + i * e, b + j * e, *rest) - f.call(made["surface"], a - i * e, b - j * e, *rest)) / (2 * e) for i, j in ((1, 0), (0, 1)))
                k = made["normalScale"] * made["frequency"]
                want = np.stack([-du * k, dv * k, np.ones_like(du)], -1)
                want /= np.linalg.norm(want, axis=-1, keepdims=True)
                if png:
                    self.assertLessEqual(np.abs(img[..., :3] - 255 * (0.5 + 0.5 * want)).max(), 0.7)
                else:
                    np.testing.assert_allclose(img, want, rtol=0, atol=1e-3)

    def test_a_file_that_borrows_the_land_carries_its_sea_level(self):
        got = self.answer("exports", large=not chrome.software())
        for name, kept, borrowed in (("sky-albedo.png", "Selection Calculus", "Selection Calculus built in"), ("sky-albedo.exr", "selSource", "selBuiltIn")):
            with self.subTest(file=name):
                notes = self.notes(got["files"][name])
                self.assertNotIn("sea_level", notes[kept])         # the sky's own source has none
                self.assertRegex(notes[borrowed], r"(?m)^sea_level = -8\.5$")
                self.assertIn("terrain_seeded", python_fabric(notes[borrowed]).expanded_fns)

    def test_the_export_button(self):
        got = self.answer("exports", large=not chrome.software())
        self.assertRegex(got["said"]["tiles"], r"^Saved albedo, height, normal at 256 px, [\d.]+ MB\.$")
        self.assertIn("seam", got["said"]["seam"])
        for name in ("kink", "tone"):                          # only the slope, or only the tone, differs between opposite edges
            self.assertIn("seam", got["said"][name], name)
        self.assertIn("Terrain does not repeat", got["said"]["terrain"])
        self.assertNotIn("seam", got["said"]["whole"])
        self.assertIn("Fix the source first", got["said"]["stale"])
        self.assertIn("not finite", got["said"]["infinite"])
        self.assertIn("at least one map", got["said"]["none"])
        self.assertEqual(got["saved"], [f"{n}_{m}_256.png" for n in ("concrete_height", "silk_manifold", "terrain_seeded", "h", "h", "concrete_height") for m in ("albedo", "height", "normal")])

    def test_editing(self):
        got = self.answer("editing")
        s = got["steps"]
        self.assertEqual(s["typing"]["status"], "Waiting for you to finish typing")
        for k in ("start", "edited", "accepted", "last", "reset", "plate"):
            with self.subTest(step=k):
                self.assertRegex(s[k]["status"], "^Compiled ")
                self.assertEqual((s[k]["error"], s[k]["stale"], s[k]["list"], s[k]["invalid"]), (False, False, "", "false"))
        self.assertGreater(got["changed"], 50)
        for k in ("broken", "empty"):
            with self.subTest(step=k):
                self.assertEqual((s[k]["error"], s[k]["stale"]), (True, True))
                self.assertTrue(s[k]["list"])
        self.assertTrue(got["kept"] and got["keptRefused"] and got["camera"])
        self.assertEqual((s["refused"]["status"], s["refused"]["error"], s["refused"]["stale"]), ("The GPU rejected this shader", True, True))
        self.assertRegex(s["refused"]["list"], r"nonsense|line \d+")
        self.assertRegex(s["broken"]["list"], r"^Line 1, column \d+: ")
        self.assertTrue(got["reveal"][0] and got["reveal"][1] > 10)
        self.assertAlmostEqual(got["lastValue"], 0.021, places=9)        # 0.021 * sin(12 * pi / 24)
        self.assertEqual((got["restored"], got["remembered"], got["extra"], got["extraMoved"], got["dead"]), (True, True, "k", True, []))

    def test_a_slow_machine_gets_motion_and_fewer_pixels(self):
        got = self.answer("slow")
        self.assertRegex(got["rate"], r", \d\.\d fps, ")
        self.assertTrue(got["moved"])
        self.assertAlmostEqual((got["then"] / got["width"]) ** 2, 0.75, delta=0.02)          # three quarters of the pixels

    def test_edits_outlive_a_reload(self):
        got = self.answer("reload")
        self.assertEqual(got["address"], f"?backend={self.backend}&preset=plate")
        self.assertEqual(got["stored"], {"strataweave:source:own": "own", "strataweave:source:plate": "plate"})
        self.assertEqual(got["back"], {"preset": "plate", "kept": True, "status": got["back"]["status"], "address": got["address"]})
        self.assertRegex(got["back"]["status"], "^Compiled ")
        self.assertTrue(got["other"])
        self.assertEqual((got["broken"]["kept"], got["broken"]["stale"], got["broken"]["height"]), (True, True, "h"))
        self.assertRegex(got["broken"]["status"], r"error")
        self.assertGreater(got["broken"]["deviation"], 1)
        self.assertEqual(got["restored"], [True, True, []])
        self.assertEqual(got["refused"], [True, True])

    def test_many_sliders_draw(self):
        got = self.answer("reload")
        self.assertEqual((got["many"]["count"], got["many"]["error"]), (30, False))
        at, r = got["many"]["at"], got["many"]["raw"]
        self.assertEqual(len(set(at)), 30)
        u = 2 * math.pi * np.arange(64) / 64
        want = 0.02 * sum(k * np.sin((i + 1) * u) for i, k in enumerate(at))
        seen = np.frombuffer(got["files"][r["name"]], "<f4").reshape(64, 64, 4)[..., 0]
        np.testing.assert_allclose(seen, np.broadcast_to(want, (64, 64)), atol=2e-4 * float(np.abs(want).max()), rtol=0)

    def test_keys_pressed_during_startup_cost_no_stored_work(self):
        got = self.answer("startup")
        for when in ("starting", "none", "recovering"):
            with self.subTest(when=when):
                g = got[when]
                self.assertTrue(g["presses"])
                self.assertEqual((g["stored"], g["text"], g["preset"]), (True, True, "own"))
                if when == "none":                             # nothing can be drawn: the work can be read, not changed
                    self.assertEqual((g["locked"], g["height"]), ([True] * 9, None))
                    self.assertFalse(g["taken"])
                else:
                    self.assertEqual(g["first"], [True] * 9)          # the editor, two menus, Restore, and the view with its four buttons
                    self.assertEqual((g["locked"], g["stale"], g["height"], g["after"], g["reset"]), ([False] * 9, when == "recovering" or g["taken"], "h", True, True))

        self.assertEqual(got["early"], {"empty": True, "first": [True] * 9, "then": ["plate", True, "plate_height"], "kept": True, "refused": None,
                                        "unknown": ["there is no preset 'nonesuch'", "there is no preset 'toString'"], "unchanged": True})

    def test_two_tabs_do_not_replace_each_others_edits_unasked(self):
        got = self.answer("tabs")
        first = got["other"]["b"]                             # the first line of the preset
        want = {
            "other": ([False, True], "-- a1", first, "-- a1"), "typed": ([False, True], "-- a1", "-- b1", "-- a1"), "reset": ([False, True], "-- a1", first, "-- a1"),
            "away": ([False, False], "-- a1", None, "-- a1"), "back": ([False, True], "-- a1", "-- b2", "-- a1"), "mine": ([True, False], "-- a1", "-- b2", "-- b2"),
            "theirs": ([False, False], "-- b2", "-- b2", "-- b2"), "same": ([False, False], "-- b2", "-- b2", "-- b2"), "removed": ([False, True], first, "-- b2", None),
            "agreed": ([False, False], first, first, None),
        }
        for when, (told, a, b, kept) in want.items():
            with self.subTest(when=when):
                g = got[when]
                self.assertEqual((g["told"], g["a"], g["b"] if b else None, g["kept"]), (told, a, b, kept))
        self.assertTrue(got["stock"])
        self.assertEqual(got["plate"], [False, True, True])

    def test_keyboard_names_and_layout(self):
        got = self.answer("editing")
        self.assertEqual(got["keys"], [True] * 6)
        self.assertEqual((got["unnamed"], got["valueText"], got["unreachable"], got["live"]), ([], 0, 0, ["status", "status"]))
        self.assertLessEqual(got["overflow"], 0)
        self.assertEqual(got["resources"], [])

    def test_nothing_is_missing_from_the_page(self):
        paths = {p.split("?")[0] for p in self.answer("editing")["paths"]} - {"/job", "/favicon.ico"}
        self.assertTrue(all((ROOT / p.lstrip("/")).exists() for p in paths), paths)
        self.assertIn("/viewer/world_fabric.sel", paths)


class TestBackendsAgree(unittest.TestCase):
    def test_webgpu_and_webgl2_have_the_same_values(self):
        need(chrome.find(), "Chrome")
        if chrome.software():
            self.skipTest("the two software backends are not one GPU")
        a, b = [chrome.run({"mode": "functions", "backend": k, "calls": json.dumps(CALLS)}) for k in ("webgpu", "webgl2")]
        self.assertEqual((a["backend"], b["backend"], a["errors"], b["errors"]), ("WebGPU", "WebGL2", [], []))
        for name in DEFAULT_FABRIC.expanded_fns:
            with self.subTest(function=name):
                np.testing.assert_allclose(*[np.frombuffer(x["files"][name], "<f4").reshape(-1, 4)[:, 0].astype(float) for x in (a, b)], atol=2e-5, rtol=0)
        # the same for the shaders the page draws and exports with: normal and height, then height, slopes and laplacian
        a, b = [chrome.run({"mode": "raws", "backend": k}) for k in ("webgpu", "webgl2")]
        self.assertEqual((a["backend"], b["backend"], a["errors"], b["errors"], a["raw"]), ("WebGPU", "WebGL2", [], [], b["raw"]))
        self.assertEqual(len(a["raw"]), 20)
        for r in a["raw"]:
            with self.subTest(preset=r["preset"], map=r["map"]):
                np.testing.assert_allclose(*[np.frombuffer(x["files"][r["name"]], "<f4").astype(float) for x in (a, b)], atol=2e-5, rtol=0)


class TestWebGPU(Browser, unittest.TestCase):
    backend = "webgpu"

    def test_webgl2_takes_over_when_the_gpu_is_lost(self):
        got = self.answer("fallback", missing=False)
        self.assertEqual(got["first"], "WebGPU")
        self.assertRegex(got["then"], r"^WebGL2 \(WebGPU stopped: test loss\)$")
        self.assertRegex(got["status"], "^Compiled ")
        self.assertFalse(got["bad"])
        self.assertGreater(got["deviation"], 5)


    def test_a_lost_gpu_leaves_a_picture_behind_a_half_finished_edit(self):
        compiled, broken = "h(u, v) = 0.2 * sin(3.0 * u)", "h(u, v) = 0.2 * sin(3.0 * u"
        for view, height, source in ((None, "h", compiled), ("caustics", "plate_height", None)):      # in a view it was never drawn in, the preset
            with self.subTest(view=view):
                got = self.answer("fallback", missing=False, compiled=compiled, broken=broken, view=view)
                self.assertRegex(got["then"], r"^WebGL2 \(WebGPU stopped: test loss\)$")
                self.assertEqual((got["text"], got["kept"], got["stale"], got["bad"], got["height"]), (broken, broken, True, True, height))
                self.assertGreater(got["deviation"], 1)
                if source:
                    self.assertEqual(got["source"], source)


class TestWebGL2(Browser, unittest.TestCase):
    backend = "webgl2"

    def test_the_page_opens_without_webgpu(self):
        got = self.answer("fallback", missing=True)
        self.assertRegex(got["then"], "^WebGL2")
        self.assertRegex(got["status"], "^Compiled ")
        self.assertGreater(got["deviation"], 5)


if __name__ == "__main__":
    unittest.main()
