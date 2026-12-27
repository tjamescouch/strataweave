# StrataWeave

![Analytical Gradient Silk & Thin-Film Normal Manifold](files/images/01_analytical_silk_manifold.png)

100% MIT procedural differential fabric, analytical tangent-space bump normals, spectral wave caustics, and multi-strata surface weaves authored directly in **Selection Calculus (`.sel`)** ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)) and lowered AST-to-AST to **Apple Metal (`.metal`) / C++**, **WebGL2 GLSL (`#version 300 es`)**, **WebGPU WGSL**, **JavaScript ESM**, and **NumPy**.

## Pure `.sel` Differential Manifolds & Weaves

### 1. Second-Order Laplacian (`'[u] '[u] + '[v] '[v]`) & Symplectic Curl Caustics
![Second-Order Laplacian & Symplectic Curl Caustics](files/images/02_laplacian_curl_caustics.png)

### 2. Six Pure-`.sel` Tactile Micro-Relief Strata Swatches
![Six Pure-SEL Tactile Micro-Relief Swatches](files/images/03_six_strata_micro_reliefs.png)

## Repository Layout

- [`.github/`](.github/) — Continuous Integration workflow testing pure-`.sel` AST symbolic differentiation, procedural texture/skybox weaving, and multi-target GPU shader emission.
- [`files/`](files/) — Pure Selection Calculus procedural fabric specifications ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)) and rendered abstract mathematical plates ([`files/images/`](files/images/)).
- [`src/`](src/) — Standalone `.sel` symbolic differentiator (`'[u]`, `'[v]`, `'[x]`, `'[z]`), multi-target GPU/native compiler, and gallery renderer ([`src/scripts/render_abstract_gallery.py`](src/scripts/render_abstract_gallery.py)).
- [`test/`](test/) — Automated analytical derivative, unit-length normal map, skybox, and multi-target shader emission test suite.

## License

MIT.
