# surface-synthesis

evaluation of compiled `.sel` surface fields and analytical partial derivatives into tileable textures, unit normal maps, and equirectangular skyboxes.

## flow

1. caller requests a biome texture set, equirectangular skybox, or architectural building surface by key, resolution, and integer seed from [texture-synthesizer](../components/texture-synthesizer.md).
2. [texture-synthesizer](../components/texture-synthesizer.md) looks up the requested palette or surface spec and samples one period of `u` and `v` (or the `[0, 2 * pi) x [pi / 2, -pi / 2]` spherical angle grid for skyboxes) at the phase the seed gives.
3. [texture-synthesizer](../components/texture-synthesizer.md) evaluates the height or weave field and its symbolically differentiated `u` and `v` partial derivatives through [symbolic-compiler](../components/symbolic-compiler.md).
4. [texture-synthesizer](../components/texture-synthesizer.md) turns the partial derivatives of each texel into a unit-length `float32` normal map without finite-difference neighbor sampling.
5. [texture-synthesizer](../components/texture-synthesizer.md) blends biome strata channels (or architectural dark/light/rust tone fields, or Rayleigh sky + cloud mask + optional polar aurora) and returns clamped `uint8` RGB imagery alongside `float32` height and normal arrays.

## failure modes

- unknown biome key or building surface key: lookup raises `KeyError` immediately rather than substituting a silent fallback material.
- flat constant height field (`max == min` during biome bump normalization): [texture-synthesizer](../components/texture-synthesizer.md) floors the normalization divisor at `1e-6` so bump values remain finite `0.0` and normals resolve cleanly to `(0, 0, 1)`.
