# sel-worldgen

100% MIT Pure-Procedural World Generator uniting **Selection Calculus (`.sel`)** AST lowering with **`HeightMap`** TBN strata, procedural biome palettes, tileable FBM diffuse + bump texture synthesis, equirectangular atmospheric skyboxes, and GPU-instanced wind-swaying 3D flora.

## Features

- **Single `.sel` Spec, Multi-Target Lowering:** Lowers seeded continental heightfields, ocean waves, and 3D wind vector fields directly to **C++ / Apple Metal (`.metal`)**, **WebGL2 GLSL (`#version 300 es`)**, **WebGPU WGSL**, **JavaScript (ESM)**, and **Python / NumPy**.
- **6 Pure-MIT Procedural Biomes:** `beach` (Tropical Coral Atoll), `desert` (Red-Rock Badlands), `jungle` (Emerald Rainforest), `volcanic` (Obsidian Caldera), `arctic` (Glacial Fjord), and `martian` (Ochre Rift).
- **Zero External Asset Dependencies:** Synthesizes seamless tileable `256x256` diffuse + bump heightmap textures, `768x384` equirectangular Rayleigh/Mie + FBM cloud/star/aurora skyboxes, and wind-swaying 3D instanced grass tuft buffers cleanly under the MIT license.
