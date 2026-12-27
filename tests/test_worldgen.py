import unittest
import numpy as np
from sel_worldgen import (
    BIOMES,
    SEL_TERRAIN_SPEC,
    emit_shader_targets,
    evaluate_terrain,
    generate_instanced_grass_tufts,
    synthesize_equirect_skybox,
    synthesize_tileable_textures,
)


class TestSelWorldgen(unittest.TestCase):
    def test_seeded_terrain_and_ocean_shelf(self) -> None:
        self.assertIn("terrain_seeded", SEL_TERRAIN_SPEC)
        h_center_a = evaluate_terrain(0.0, 0.0, seed=101.0, c0=1.15)
        h_center_b = evaluate_terrain(0.0, 0.0, seed=909.0, c0=0.85)
        h_ocean = evaluate_terrain(1650.0, 0.0, seed=101.0)
        self.assertGreater(h_center_a, 80.0)
        self.assertGreater(abs(h_center_a - h_center_b), 1.0)
        self.assertLess(h_ocean, -8.5)

    def test_all_six_mit_biomes_textures_skybox_and_grass(self) -> None:
        self.assertEqual(set(BIOMES.keys()), {"beach", "desert", "jungle", "volcanic", "arctic", "martian"})
        for key in BIOMES:
            albedo, bump = synthesize_tileable_textures(key, size=64, seed=7)
            self.assertEqual(albedo.shape, (64, 64, 3))
            self.assertEqual(bump.shape, (64, 64))
            sky = synthesize_equirect_skybox(key, width=128, height=64, seed=7)
            self.assertEqual(sky.shape, (64, 128, 3))
        tufts = generate_instanced_grass_tufts("jungle", count=512, seed=7)
        self.assertGreater(tufts.shape[0], 100)
        self.assertEqual(tufts.shape[1], 5)

    def test_multi_target_shader_lowering(self) -> None:
        targets = emit_shader_targets()
        self.assertIn("inline float sel_terrain_seeded", targets["cpp_metal"])
        self.assertIn("#version 300 es", targets["webgl2_glsl"])
        self.assertIn("fn sel_terrain_seeded", targets["webgpu_wgsl"])


if __name__ == "__main__":
    unittest.main()
