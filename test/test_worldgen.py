import unittest
import numpy as np
from strataweave import (
    BIOMES,
    DEFAULT_FABRIC,
    WORLD_FABRIC_SEL_PATH,
    synthesize_equirect_skybox,
    synthesize_tileable_textures,
)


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


if __name__ == "__main__":
    unittest.main()
