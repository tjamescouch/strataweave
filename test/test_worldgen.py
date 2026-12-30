import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import unittest
import numpy as np
from strataweave import (
    CompiledSelFabric,
    BIOMES,
    BUILDING_SURFACES,
    DEFAULT_FABRIC,
    WORLD_FABRIC_SEL_PATH,
    synthesize_building_roughness,
    synthesize_building_surface,
    synthesize_equirect_skybox,
    synthesize_tileable_textures,
)
import math


class TestStrataWeavePureSel(unittest.TestCase):
    def test_pure_sel_source_and_analytical_gradient_binders(self) -> None:
        sel_text = WORLD_FABRIC_SEL_PATH.read_text(encoding="utf-8")
        self.assertIn("'[u] fbm_weave", sel_text)
        self.assertIn("'[x] terrain_seeded", sel_text)

        # Verify symbolic '[u] derivative matches finite difference to <1e-5!
        eps = 1e-6
        u0, v0, ph = 1.1, 0.7, 0.4
        f_plus = float(DEFAULT_FABRIC.call("fbm_weave", u0 + eps, v0, ph))
        f_minus = float(DEFAULT_FABRIC.call("fbm_weave", u0 - eps, v0, ph))
        fd_du = (f_plus - f_minus) / (2.0 * eps)
        sel_du = float(DEFAULT_FABRIC.call("bump_du", u0, v0, ph))
        self.assertAlmostEqual(fd_du, sel_du, places=5)

        # Verify symbolic '[x] terrain slope derivative matches finite difference!
        h_plus = float(DEFAULT_FABRIC.call("terrain_seeded", 120.0 + eps, -80.0, 7.0, 1.1, 0.9, 5.0))
        h_minus = float(DEFAULT_FABRIC.call("terrain_seeded", 120.0 - eps, -80.0, 7.0, 1.1, 0.9, 5.0))
        fd_dx = (h_plus - h_minus) / (2.0 * eps)
        sel_dx = float(DEFAULT_FABRIC.call("terrain_dx", 120.0, -80.0, 7.0, 1.1, 0.9, 5.0))
        self.assertAlmostEqual(fd_dx, sel_dx, places=4)

    def test_pure_sel_textures_normals_and_skybox_across_biomes(self) -> None:
        self.assertEqual(set(BIOMES.keys()), {"beach", "desert", "jungle", "volcanic", "arctic", "martian"})
        for key in BIOMES:
            albedo, bump, normals = synthesize_tileable_textures(key, size=64, seed=11)
            self.assertEqual(albedo.shape, (64, 64, 3))
            self.assertEqual(bump.shape, (64, 64))
            self.assertEqual(normals.shape, (64, 64, 3))
            norms = np.linalg.norm(normals, axis=-1)
            self.assertTrue(np.allclose(norms, 1.0, atol=1e-4))
            sky = synthesize_equirect_skybox(key, width=128, height=64, seed=11)
            self.assertEqual(sky.shape, (64, 128, 3))

    def test_multi_target_lowering_from_sel_ast(self) -> None:
        targets = DEFAULT_FABRIC.emit_targets()
        self.assertIn("inline float sel_fbm_weave", targets["cpp_metal"])
        self.assertIn("inline float sel_bump_du", targets["cpp_metal"])
        self.assertIn("#version 300 es", targets["webgl2_glsl"])
        self.assertIn("fn sel_sky_cloud_field", targets["webgpu_wgsl"])
        self.assertIn("export function sel_grass_sway_x", targets["javascript_esm"])

    def _compile_for_every_target(self, source: str) -> dict:
        """Compile SEL text and return a `call(name, *args)` for NumPy and each emitted target."""
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "gradient_calls.sel"
            path.write_text(source, encoding="utf-8")
            fabric = CompiledSelFabric(path)

        # Evaluate the emitted source of every target: its bodies are plain arithmetic and calls.
        evaluators = {"numpy": fabric.call}
        for target, text in fabric.emit_targets().items():
            env: dict = {"Math": math, "sin": math.sin, "cos": math.cos, "exp": math.exp, "sqrt": math.sqrt, "pow": math.pow}
            found = re.findall(r"sel_(\w+)\(([^)]*)\)[^{\n]*\{\s*return (.*);\s*\}", text)
            self.assertEqual({f"sel_{name}" for name, _, _ in found} - set(fabric._powers.values()), {f"sel_{name.replace('__', '_x5f_')}" for name in fabric.expanded_fns}, target)
            for name, params, expr in found:
                names = params.replace("float ", "").replace(": f32", "")
                env[f"sel_{name}"] = eval(f"lambda {names}: {expr}", env)
            evaluators[target] = lambda name, *args, env=env: env[f"sel_{name}"](*args)
        return evaluators

    def test_derivative_through_a_gradient_function_called_with_other_arguments(self) -> None:
        source = """
f(u, v) = u * u * v + sin(u * v)
fu(u, v) = '[u] f(u, v)
swapped(u, v) = fu(v, u)
scaled(u, v) = fu(2.0 * u, v)
nested(u, v) = scaled(v, u * v)
swapped_du(u, v) = '[u] swapped(u, v)
swapped_dv(u, v) = '[v] swapped(u, v)
scaled_du(u, v) = '[u] scaled(u, v)
scaled_dv(u, v) = '[v] scaled(u, v)
nested_du(u, v) = '[u] nested(u, v)
nested_dv(u, v) = '[v] nested(u, v)
p(u, v) = u * u * v
pu(u, v) = '[u] p(u, v)
g(u, v) = pu(v, u)
s(u, v) = '[u] g(u, v)
"""
        evaluators = self._compile_for_every_target(source)
        eps = 1e-6
        u, v = 0.7, 1.3
        for target, call in evaluators.items():
            with self.subTest(target=target):
                self.assertAlmostEqual(float(call("g", 2.0, 3.0)), 12.0)
                self.assertAlmostEqual(float(call("s", 2.0, 3.0)), 6.0)
                for name in ("swapped", "scaled", "nested"):
                    fd_u = (call(name, u + eps, v) - call(name, u - eps, v)) / (2.0 * eps)
                    fd_v = (call(name, u, v + eps) - call(name, u, v - eps)) / (2.0 * eps)
                    self.assertAlmostEqual(float(fd_u), float(call(f"{name}_du", u, v)), places=6, msg=name)
                    self.assertAlmostEqual(float(fd_v), float(call(f"{name}_dv", u, v)), places=6, msg=name)

    def test_parameters_and_gradient_variables_hide_constants_of_the_same_name(self) -> None:
        source = """
k = 2.0
low = -3.0
id(k) = k
f(u) = k * u + low
g(k) = f(k)
g_dk(k) = '[k] f(k)
hidden(k, u) = '[k] (k * k * u)
"""
        expected = [
            ("id", (5.0,), 5.0),
            ("f", (5.0,), 7.0),
            ("g", (5.0,), 7.0),
            ("g_dk", (5.0,), 2.0),  # not 2k: the k inside f is the constant
            ("hidden", (5.0, 3.0), 30.0),
        ]
        for target, call in self._compile_for_every_target(source).items():
            for name, args, want in expected:
                with self.subTest(target=target, function=name):
                    self.assertAlmostEqual(float(call(name, *args)), want)

    def test_whole_powers_are_products_in_every_target(self) -> None:
        cases = {-7: -1, -2: 1, -1: -1, 0: 1, 1: 1, 2: 1, 3: 1, 4: 1, 5: 1, 7: 1, 12: 1, 31: 1}
        source = "".join(f"p{i}(u, v) = u^{k} * v\nd{i}(u, v) = '[u] p{i}(u, v)\n" for i, k in enumerate(cases))
        source += "far(u) = u^1024\nhalf(u) = (u * u)^0.5\nsum_power(u) = u^(1.0 + 1.0)\n"
        for target, call in self._compile_for_every_target(source).items():
            for i, k in enumerate(cases):
                with self.subTest(target=target, power=k):
                    for u in (-1.3, 0.7):
                        self.assertAlmostEqual(float(call(f"p{i}", u, 2.0)) / (2.0 * u ** k), 1.0, places=12)
                        self.assertAlmostEqual(float(call(f"d{i}", u, 2.0)), 2.0 * k * u ** (k - 1), delta=1e-12 * max(1.0, abs(2.0 * k * u ** (k - 1))))
            self.assertAlmostEqual(float(call("far", -1.001)), 1.001 ** 1024, places=10)
            self.assertAlmostEqual(float(call("half", -1.5)), 1.5)
            self.assertAlmostEqual(float(call("sum_power", -1.5)), 2.25)
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "powers.sel"
            path.write_text(source, encoding="utf-8")
            for target, text in CompiledSelFabric(path).emit_targets().items():
                self.assertEqual(len(re.findall(r"\bpow\(", text)), 1, target)       # only the square root is not a product

    def test_names_a_target_reserves_and_negative_constants(self) -> None:
        source = """
low = -3.0
np(lambda, float) = lambda - -low * float
input__a(sin, in) = np(in, sin) + ipow4(sin)
ipow4(x) = x^4
"""
        for target, call in self._compile_for_every_target(source).items():
            with self.subTest(target=target):
                self.assertAlmostEqual(float(call("np", 1.0, 2.0)), -5.0)
                self.assertAlmostEqual(float(call("ipow4", 2.0)), 16.0)

    def test_a_program_too_large_or_too_deep_is_refused_by_name(self) -> None:
        doubling = "f0(u) = u * u\n" + "".join(f"f{i}(u) = f{i - 1}(u) * f{i - 1}(u + 1.0)\n" for i in range(1, 30))
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "large.sel"
            path.write_text(doubling, encoding="utf-8")
            CompiledSelFabric(path)                         # thirty short functions are no trouble
            for source, said in ((doubling + "g(u) = '[u] f29(u)", "line 31, col 8: this gradient expands to more than"),
                                 ("h(u) = " + "sin(" * 3000 + "u" + ")" * 3000, "nested too deeply"), ("h(u) = " + " + ".join("u" * 3000), "nested too deeply")):
                path.write_text(source, encoding="utf-8")
                with self.assertRaisesRegex(ValueError, said):
                    CompiledSelFabric(path)

    def test_a_parser_without_positions_still_gives_the_line(self) -> None:
        import types
        from unittest import mock

        import strataweave

        def bare(e: object) -> object:      # an equal tree, built afresh
            if isinstance(e, (tuple, list)):
                return type(e)(map(bare, e))
            return type(e)(**{f: bare(getattr(e, f)) for f in e.__dataclass_fields__}) if hasattr(e, "__dataclass_fields__") else e

        other = types.SimpleNamespace(parse=lambda source: bare(strataweave._bundled.parse(source)))
        with tempfile.TemporaryDirectory() as tmp, mock.patch.object(strataweave, "sel", other):
            path = Path(tmp) / "bad.sel"
            path.write_text("f(u) = u\ng(u) = u +\n  tan(u)\n", encoding="utf-8")
            with self.assertRaisesRegex(ValueError, "line 3, col 3: the function 'tan'"):
                CompiledSelFabric(path)

    def test_constants_keep_the_precision_of_each_target(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "constant.sel"
            path.write_text("k = 1.2345678901234567\nf(u) = k * u\n", encoding="utf-8")
            fabric = CompiledSelFabric(path)
        self.assertEqual(fabric.call("f", 1.0), 1.2345678901234567)
        targets = fabric.emit_targets()
        self.assertIn("1.2345678901234567", targets["javascript_esm"])
        for name in ("cpp_metal", "webgl2_glsl", "webgpu_wgsl"):
            literal = re.search(r"1\.2345\d+", targets[name]).group()
            self.assertEqual(np.float32(literal), np.float32(1.2345678901234567), name)

    def test_the_cpp_source_compiles_alone_and_has_numpys_values(self) -> None:
        cxx = shutil.which("c++") or shutil.which("clang++") or shutil.which("g++")
        if cxx is None:
            if os.environ.get("STRATAWEAVE_REQUIRE_BROWSER"):
                raise RuntimeError("a C++ compiler is missing")
            self.skipTest("a C++ compiler is missing")
        rng, n = np.random.default_rng(8), 500
        ranges = {"x": (-1300, 1300), "z": (-1300, 1300), "seed": (0, 99), "phase": (0, 40), "phi": (-1.5, 1.5), "sharp": (1, 60), "sa": (1, 60), "sb": (1, 60)}
        fns = {name: [rng.uniform(*ranges.get(p, (0.0, 1.0) if p.endswith(("_c", "_t")) or p == "elev" else (0.1, 6.2)), n).astype(np.float32) for p in ps]
               for name, (ps, _) in DEFAULT_FABRIC.expanded_fns.items()}
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            # the emitted text comes first, so nothing before it can lend it a header
            main = "\n".join(f"  run({len(a)}, [](const float* a) {{ return sel_{name}({', '.join(f'a[{i}]' for i in range(len(a)))}); }});" for name, a in fns.items())
            (tmp_path / "all.cpp").write_text(DEFAULT_FABRIC.emit_targets()["cpp_metal"] + f"""
#include <cstdio>
static void run(int k, float (*f)(const float*)) {{
  float a[16];
  for (int i = 0; i < {n}; i++) {{ if (fread(a, 4, k, stdin) != (size_t)k) return; float y = f(a); fwrite(&y, 4, 1, stdout); }}
}}
int main() {{
{main}
}}
""", encoding="utf-8")
            built = subprocess.run([cxx, "-std=c++14", "-O1", str(tmp_path / "all.cpp"), "-o", str(tmp_path / "all")], capture_output=True, text=True)
            self.assertEqual(built.returncode, 0, built.stderr)
            sent = b"".join(np.stack(a, axis=1).tobytes() for a in fns.values())
            out = np.frombuffer(subprocess.run([str(tmp_path / "all")], input=sent, capture_output=True, check=True).stdout, np.float32).reshape(len(fns), n)
        for (name, args), got in zip(fns.items(), out):
            with self.subTest(function=name):
                want = np.broadcast_to(DEFAULT_FABRIC.call(name, *(a.astype(np.float64) for a in args)), n)
                slope = re.search("_(du|dv|dx|dz|laplacian|curl_x|curl_y)$", name)
                largest = float(np.abs(want).max())
                # the bounds the studio's shaders are held to: these are 32-bit numbers too
                np.testing.assert_allclose(got, want, rtol=0, atol=max(2e-3, 2e-4 * largest) if slope else 2e-4 * max(1.0, largest))

    def test_every_periodic_surface_repeats(self) -> None:
        rng = np.random.default_rng(4)
        u, v = rng.uniform(0.0, 2.0 * math.pi, (2, 2000))
        names = ["fbm_weave", "bump_du", "bump_dv", "corrugated_rust", "concrete_mottle"]
        names += [f"{key}_{part}" for key in BUILDING_SURFACES for part in ("height", "du", "dv", "tone") if f"{key}_{part}" in DEFAULT_FABRIC.expanded_fns]
        for name in names:
            with self.subTest(function=name):
                f = lambda a, b: np.asarray(DEFAULT_FABRIC.call(name, a, b, 0.7))
                self.assertLess(float(np.abs(f(u + 2.0 * math.pi, v) - f(u, v)).max()), 1e-9)
                self.assertLess(float(np.abs(f(u, v + 2.0 * math.pi) - f(u, v)).max()), 1e-9)

    def test_every_declared_derivative(self) -> None:
        """Against fourth-order central differences, and against a complex step, which loses no precision where a slope is near zero."""
        fns = DEFAULT_FABRIC.expanded_fns
        gradients = [("terrain_seeded", "terrain_dx", 0), ("terrain_seeded", "terrain_dz", 1), ("fbm_weave", "bump_du", 0), ("fbm_weave", "bump_dv", 1),
                     ("silk_manifold", "silk_du", 0), ("silk_manifold", "silk_dv", 1), ("caustic_psi", "caustic_curl_y", 0),
                     *((f"{k}_height", f"{k}_{d}", i) for k in BUILDING_SURFACES for i, d in enumerate(("du", "dv")))]
        call = DEFAULT_FABRIC.call
        cases = [(d, lambda *a, f=f: call(f, *a), i, f) for f, d, i in gradients]
        cases.append(("caustic_curl_x", lambda *a: -call("caustic_psi", *a), 1, "caustic_psi"))
        declared = set(re.findall(r"^(\w+)\([^)]*\) = .*'\[", WORLD_FABRIC_SEL_PATH.read_text(encoding="utf-8"), re.M))
        self.assertEqual(declared, {c[0] for c in cases} | {"caustic_laplacian"})
        rng, n = np.random.default_rng(6), 5000

        def points(name: str) -> list[np.ndarray]:
            span = {"x": (-1300, 1300), "z": (-1300, 1300), "seed": (0, 99), "phase": (0, 40), "c2": (1, 9)}
            return [rng.uniform(*span.get(p, (0.1, 6.2)), n) for p in fns[name][0]]

        def shifted(a: list, i: int, by: complex) -> list:
            return [x + by if j == i else x for j, x in enumerate(a)]

        def differences(f, a: list, i: int, h: float) -> np.ndarray:
            return (8.0 * (f(*shifted(a, i, h)) - f(*shifted(a, i, -h))) - (f(*shifted(a, i, 2 * h)) - f(*shifted(a, i, -2 * h)))) / (12.0 * h)

        def complex_step(f, a: list, i: int) -> np.ndarray:
            return np.imag(f(*shifted(a, i, 1e-30j))) / 1e-30

        for name, f, i, of in cases:
            with self.subTest(derivative=name):
                a, h = points(of), {"terrain_seeded": 1e-2}.get(of, 1e-5)
                exact = np.asarray(call(name, *a))
                np.testing.assert_allclose(differences(f, a, i, h), exact, rtol=0, atol=1e-6 * float(np.abs(exact).max()))
                np.testing.assert_allclose(complex_step(f, a, i), exact, rtol=1e-6, atol=0)
        with self.subTest(derivative="caustic_laplacian"):
            a = points("caustic_psi")
            exact = np.asarray(call("caustic_laplacian", *a))
            curl_x, curl_y = (lambda *p: call("caustic_curl_x", *p)), (lambda *p: call("caustic_curl_y", *p))
            np.testing.assert_allclose(differences(curl_y, a, 0, 1e-4) - differences(curl_x, a, 1, 1e-4), exact, rtol=0, atol=1e-6 * float(np.abs(exact).max()))
            np.testing.assert_allclose(complex_step(curl_y, a, 0) - complex_step(curl_x, a, 1), exact, rtol=1e-6, atol=0)

    def test_normal_maps_are_opengl_ones(self) -> None:
        """Green is bright where the surface faces the top of the image: where the height falls towards row 0."""
        for name, make in ((k, synthesize_building_surface) for k in BUILDING_SURFACES):
            with self.subTest(surface=name):
                _, height, normals = make(name, 512, 3)
                down, right = np.roll(height, -1, 0) - np.roll(height, 1, 0), np.roll(height, -1, 1) - np.roll(height, 1, 1)
                self.assertGreater(np.corrcoef(normals[..., 1].ravel(), down.ravel())[0, 1], 0.5)
                self.assertLess(np.corrcoef(normals[..., 0].ravel(), right.ravel())[0, 1], -0.5)
        _, bump, normals = synthesize_tileable_textures("jungle", 256, 3)
        down = np.roll(bump, -1, 0) - np.roll(bump, 1, 0)
        self.assertGreater(np.corrcoef(normals[..., 1].ravel(), down.ravel())[0, 1], 0.5)

    def test_building_surfaces_tile_and_their_bump_normals_are_the_sel_derivatives(self) -> None:
        self.assertEqual(set(BUILDING_SURFACES), {"concrete", "block", "corrugated", "plate", "glass"})
        rng = np.random.default_rng(3)
        u = rng.uniform(0.0, 2.0 * math.pi, 400)
        v = rng.uniform(0.0, 2.0 * math.pi, 400)
        eps = 1e-6
        for key in BUILDING_SURFACES:
            h = lambda a, b: np.asarray(DEFAULT_FABRIC.call(f"{key}_height", a, b, 0.7))
            # the '[u] and '[v] derivatives against central differences
            fd_u = (h(u + eps, v) - h(u - eps, v)) / (2.0 * eps)
            fd_v = (h(u, v + eps) - h(u, v - eps)) / (2.0 * eps)
            scale = max(1.0, float(np.abs(fd_u).max()), float(np.abs(fd_v).max()))
            self.assertLess(float(np.abs(fd_u - DEFAULT_FABRIC.call(f"{key}_du", u, v, 0.7)).max()) / scale, 1e-6, key)
            self.assertLess(float(np.abs(fd_v - DEFAULT_FABRIC.call(f"{key}_dv", u, v, 0.7)).max()) / scale, 1e-6, key)
            # whole-number frequencies: the surface repeats every 2*pi in u and in v
            self.assertLess(float(np.abs(h(u + 2.0 * math.pi, v) - h(u, v)).max()), 1e-9, key)
            self.assertLess(float(np.abs(h(u, v - 2.0 * math.pi) - h(u, v)).max()), 1e-9, key)
            albedo, height, normals = synthesize_building_surface(key, size=64, seed=5)
            self.assertEqual(albedo.shape, (64, 64, 3))
            self.assertEqual(height.shape, (64, 64))
            self.assertTrue(np.allclose(np.linalg.norm(normals, axis=-1), 1.0, atol=1e-5))
            rough = synthesize_building_roughness(key, size=64, seed=5)
            dark, light = BUILDING_SURFACES[key].rough
            self.assertEqual((rough.shape, rough.dtype), ((64, 64), np.float32))
            self.assertTrue(min(dark, light) - 1e-6 <= rough.min() < rough.max() <= max(dark, light, 0.9 if key == "corrugated" else 0.0) + 1e-6, key)
            # each texel is as far from the dark end's roughness as its colour is from the dark colour
            surf, uv = BUILDING_SURFACES[key], np.meshgrid(*[np.arange(64) * 2.0 * math.pi / 64] * 2, indexing="xy")
            bare = np.asarray(DEFAULT_FABRIC.call("corrugated_rust", *uv, 5 * 0.173)) < 0.25 if surf.rust else np.ones((64, 64), bool)
            self.assertGreater(bare.mean(), 0.5)
            span = np.array(surf.light) - surf.dark
            tone = np.mean((albedo / 255.0 - surf.dark) / span, axis=-1)
            step = float(np.mean(1.0 / 255.0 / span))           # colours are cut to whole steps of 1/255
            np.testing.assert_allclose(rough[bare], (dark + (light - dark) * tone)[bare], rtol=0, atol=step * abs(light - dark) + 1e-6, err_msg=key)
        # rust is as rough as rust wherever it covers the steel
        albedo, rough = synthesize_building_surface("corrugated", 256, 5)[0].astype(int), synthesize_building_roughness("corrugated", 256, 5)
        self.assertGreater(rough.max(), max(BUILDING_SURFACES["corrugated"].rough) + 0.2)
        rusty = albedo[..., 0] - albedo[..., 2] > 60
        self.assertGreater(rough[rusty].min(), rough[~rusty].mean())
        targets = DEFAULT_FABRIC.emit_targets()
        for key in BUILDING_SURFACES:
            self.assertIn(f"float sel_{key}_du(", targets["webgl2_glsl"])
            self.assertIn(f"export function sel_{key}_dv(", targets["javascript_esm"])


if __name__ == "__main__":
    unittest.main()
