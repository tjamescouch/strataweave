from pathlib import Path
import re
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
            env: dict = {"Math": math, "sin": math.sin, "cos": math.cos, "pow": math.pow}
            found = re.findall(r"sel_(\w+)\(([^)]*)\)[^{\n]*\{\s*return (.*);\s*\}", text)
            self.assertEqual({name for name, _, _ in found}, set(fabric.expanded_fns), target)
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
by_const(u) = '[k] (k * k * u)
by_const_dk(k) = '[k] by_const(k)
other_scope(u) = '[k] f(u)
"""
        expected = [
            ("id", (5.0,), 5.0),
            ("f", (5.0,), 7.0),
            ("g", (5.0,), 7.0),
            ("g_dk", (5.0,), 2.0),  # not 2k: the k inside f is the constant
            ("hidden", (5.0, 3.0), 30.0),
            ("by_const", (3.0,), 12.0),  # 2ku at the constant k
            ("by_const_dk", (3.0,), 4.0),
            ("other_scope", (5.0,), 0.0),
        ]
        for target, call in self._compile_for_every_target(source).items():
            for name, args, want in expected:
                with self.subTest(target=target, function=name):
                    self.assertAlmostEqual(float(call(name, *args)), want)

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
