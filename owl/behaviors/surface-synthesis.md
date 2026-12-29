# surface-synthesis

evaluation of compiled `.sel` surface fields and analytical partial derivatives into tileable textures, unit normal maps, and equirectangular skyboxes.

## flow

1. caller requests a biome texture set, equirectangular skybox, or architectural building surface by key, resolution, and integer seed from [texture-synthesizer](../components/texture-synthesizer.md).
2. [texture-synthesizer](../components/texture-synthesizer.md) looks up the requested palette in `BIOMES` or surface metadata in `BUILDING_SURFACES` and constructs a periodic `[0, 2 * pi)` UV meshgrid (or `[0, 2 * pi) x [pi / 2, -pi / 2]` spherical angle grid for skyboxes) plus a deterministic phase offset derived from `seed`.
3. [texture-synthesizer](../components/texture-synthesizer.md) evaluates the height or weave field and its symbolically differentiated `u` and `v` partial derivatives through [symbolic-compiler](../components/symbolic-compiler.md).
4. [texture-synthesizer](../components/texture-synthesizer.md) normalizes the tangent vector `(-du * scale, -dv * scale, 1)` per texel into a unit-length `float32` normal map without finite-difference neighbor sampling.
5. [texture-synthesizer](../components/texture-synthesizer.md) blends biome strata channels (or architectural dark/light/rust tone fields, or rayleigh sky + cloud mask + optional polar aurora) and returns clamped `uint8` RGB imagery alongside `float32` height and normal arrays.

## failure modes

- unknown `biome_key` or building surface `key`: lookup in `BIOMES` or `BUILDING_SURFACES` raises `KeyError` immediately rather than substituting a silent fallback material.
- flat constant height field (`max == min` during biome bump normalization): [texture-synthesizer](../components/texture-synthesizer.md) floors the normalization divisor at `1e-6` so bump values remain finite `0.0` and normals resolve cleanly to `(0, 0, 1)`.
