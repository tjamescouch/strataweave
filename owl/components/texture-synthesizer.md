# texture-synthesizer

procedural texture, analytical OpenGL `+Y` normal-map, equirectangular skybox, and mathematical plate synthesizer driven by compiled fabric functions.

## state

- six immutable biome palettes (`beach`, `desert`, `jungle`, `volcanic`, `arctic`, `martian`) specifying zenith, horizon, sea, and four elevation strata colors, grass density, cloud cover, and polar aurora intensity
- five immutable architectural building surface specs (`concrete`, `block`, `corrugated`, `plate`, `glass`) specifying dark and light base colors, optional rust color, and physical tile size in meters

## capabilities

- bake seamless tileable `(size, size, 3)` `uint8` biome albedo maps, normalized `[0, 1]` `float32` bump maps, and `(size, size, 3)` `float32` OpenGL `+Y` unit tangent-space normal maps from `fbm_weave`, `bump_du`, `bump_dv`, and `strata_channel`
- bake `(height, width, 3)` `uint8` equirectangular atmospheric skyboxes combining Rayleigh elevation gradients, seeded cloud cover masks above elevation `0.04`, and polar aurora ribbons for biomes with `aurora > 0`
- bake seamless tileable `(size, size, 3)` `uint8` architectural building albedo maps, `float32` height fields, and `float32` analytical OpenGL `+Y` unit normal maps from `<key>_height`, `<key>_du`, `<key>_dv`, and `<key>_tone` (or `corrugated_rust` blended over `concrete_mottle`)
- bake separate scalar roughness maps for architectural building surfaces [partial: synthesize_building_surface returns albedo, height, and normal maps; tone fields are not yet exported as standalone roughness channels]
- render multi-panel reference gallery plates illustrating thin-film silk manifolds, Laplacian curl caustics, six biome micro-relief swatches, and side-by-side seamless tiled building surfaces

## interfaces

exposes:
- biome palette (`BIOMES`) and architectural surface (`BUILDING_SURFACES`) catalogs mirrored identically between Python and `viewer/palettes.mjs`
- `synthesize_tileable_textures`, `synthesize_equirect_skybox`, and `synthesize_building_surface` synthesis functions

depends on:
- [symbolic-compiler](symbolic-compiler.md)
- [world-fabric](world-fabric.md)

## invariants

- periodic UV grids sample `[0, 2 * pi)` with the upper endpoint excluded so opposite edges tile without duplicate boundary texels
- tangent-space normals follow the OpenGL `+Y` convention `normalize(-du, -dv, 1)` for biome weaves (`normalize(-du / 16, -dv / 16, 1)` for building surfaces) with unit Euclidean length (`1.0` within `1e-4` on biomes and `1e-5` on building surfaces) and strictly positive `z`
- all RGB8 image outputs are clamped to `[0, 255]` `uint8` with zero `NaN` or `Inf` values
