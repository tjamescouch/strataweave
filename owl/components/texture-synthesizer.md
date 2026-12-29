# texture-synthesizer

procedural texture, analytical normal-map, equirectangular skybox, and mathematical plate synthesizer driven by compiled fabric functions.

## state

- six immutable biome palettes (`beach`, `desert`, `jungle`, `volcanic`, `arctic`, `martian`) specifying zenith/horizon/sea colors, four elevation strata colors, grass density, cloud cover, and polar aurora intensity
- five immutable architectural building surface specs (`concrete`, `block`, `corrugated`, `plate`, `glass`) specifying dark/light base colors, optional rust color, and physical tile size in meters

## capabilities

- bake seamless tileable `(size, size, 3)` `uint8` biome albedo maps, normalized `[0, 1]` `float32` bump maps, and `(size, size, 3)` `float32` unit tangent-space normal maps from `fbm_weave`, `bump_du`, `bump_dv`, and `strata_channel`
- bake `(height, width, 3)` `uint8` equirectangular atmospheric skyboxes combining rayleigh elevation gradients, seeded cloud cover masks above elevation `0.04`, and polar aurora ribbons for biomes with `aurora > 0`
- bake seamless tileable `(size, size, 3)` `uint8` architectural building albedo maps, `float32` height fields, and `float32` analytical unit normal maps from `<key>_height`, `<key>_du`, `<key>_dv`, and `<key>_tone` (or `corrugated_rust` blended over `concrete_mottle`)
- bake separate scalar roughness maps for architectural building surfaces [partial: synthesize_building_surface returns albedo, height, and normal maps only; tone fields are not yet exported as standalone roughness textures]
- render multi-panel reference plates illustrating thin-film silk manifolds, laplacian curl caustics, six biome micro-relief swatches, and side-by-side seamless tiled building surfaces

## interfaces

exposes:
- `BIOMES` and `BiomePalette` - biome palette catalog
- `BUILDING_SURFACES` and `BuildingSurface` - architectural surface catalog
- `synthesize_tileable_textures(biome_key, size, seed)` - returns `(albedo, bump, normals)`
- `synthesize_equirect_skybox(biome_key, width, height, seed)` - returns `skybox`
- `synthesize_building_surface(key, size, seed)` - returns `(albedo, height, normals)`

depends on:
- [symbolic-compiler](symbolic-compiler.md)
- [world-fabric](world-fabric.md)

## invariants

- periodic UV grids sample `[0, 2 * pi)` with the upper endpoint excluded (`endpoint=False`) so opposite edges tile without duplicate texels
- tangent-space normals are constructed directly from symbolic derivatives (`normalize(-du, -dv, 1)` for biome weaves and `normalize(-du / 16, -dv / 16, 1)` for building surfaces) with unit Euclidean length (`1.0` within `1e-4` on biomes and `1e-5` on building surfaces) and strictly positive `z`
- all RGB8 image outputs are clamped to `[0, 255]` `uint8` with no `NaN` or `Inf` values
