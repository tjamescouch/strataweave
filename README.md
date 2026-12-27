# StrataWeave

100% MIT procedural texture, bump-normal, skybox, flora, and continental terrain fabric authored directly in **Selection Calculus (`.sel`)** ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)) and lowered AST-to-AST to **Apple Metal (`.metal`) / C++**, **WebGL2 GLSL (`#version 300 es`)**, **WebGPU WGSL**, **JavaScript**, and **NumPy**.

## Repository Layout

- [`.github/`](.github/) — Continuous Integration workflow testing pure-`.sel` AST differentiation, procedural texture/skybox weaving, and multi-target GPU shader emission.
- [`files/`](files/) — Pure Selection Calculus procedural fabric specifications ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)).
- [`src/`](src/) — Standalone `.sel` symbolic differentiator (`'[u]`, `'[v]`, `'[x]`, `'[z]`), multi-target GPU/native compiler, and 6-biome procedural texture/skybox synthesizer.
- [`test/`](test/) — Automated analytical derivative, seamless texture/normal map, skybox, and multi-target shader emission test suite.

## Highlights

- **Pure `.sel` Texture & Terrain Source ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)):** Every procedural heightfield, wind-coupled ocean wave, tileable `2*pi` multi-octave FBM texture weave (`fbm_weave`), analytical gradient normal (`'[x]`, `'[z]`, `'[u]`, `'[v]`), atmospheric cloud/aurora field, and 3D wind-swaying grass displacement is authored in Selection Calculus with zero handwritten JavaScript source.
- **6 MIT Procedural Biome Palettes:** `beach`, `desert`, `jungle`, `volcanic`, `arctic`, and `martian` strata woven over analytical TBN bump normals derived from [`HeightMap`](https://github.com/tjamescouch/HeightMap).
- **Multi-Target GPU & Native Codegen:** Compiles `world_fabric.sel` directly into Metal/C++, WebGL2 GLSL, WebGPU WGSL, JavaScript ESM, and vectorized NumPy.

## License

MIT.
