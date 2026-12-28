# StrataWeave

![Analytical Gradient Silk & Thin-Film Normal Manifold](files/images/01_analytical_silk_manifold.png)

100% MIT procedural differential fabric, analytical tangent-space bump normals, spectral wave caustics, and multi-strata surface weaves authored directly in **Selection Calculus (`.sel`)** ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)) and lowered AST-to-AST to **Apple Metal (`.metal`) / C++**, **WebGL2 GLSL (`#version 300 es`)**, **WebGPU WGSL**, **JavaScript ESM**, and **NumPy**.

## Pure `.sel` Differential Manifolds & Weaves

### 1. Second-Order Laplacian (`'[u] '[u] + '[v] '[v]`) & Symplectic Curl Caustics
![Second-Order Laplacian & Symplectic Curl Caustics](files/images/02_laplacian_curl_caustics.png)

### 2. Six Pure-`.sel` Tactile Micro-Relief Strata Swatches
![Six Pure-SEL Tactile Micro-Relief Swatches](files/images/03_six_strata_micro_reliefs.png)

### 3. Building Surfaces: Cast Concrete, Concrete Block, Corrugated Steel, Riveted Plate & Glass Curtain Wall
![Building surfaces: albedo, SEL bump normals, lit](files/images/04_building_surfaces.png)

Section 9 of `world_fabric.sel`. Each surface has a height field and a tone (or rust) field.
Every frequency is a whole number, so the tiles repeat without a seam. The bump normals are the
height's own `'[u]` / `'[v]` derivatives, differentiated symbolically from the `.sel` and lowered to
every target. `synthesize_building_surface(key)` bakes one into albedo, height and normal maps.
The tests check those derivatives against finite differences and check that every surface is periodic.
Columns: albedo, normal map, and two tiles lit side by side.

| key | surface | tile |
| --- | --- | --- |
| `concrete` | board-formed cast concrete: 8 form boards, tie holes, bug holes, runoff streaks | 4 m |
| `block` | concrete block: 8 courses of 4, alternate courses offset by half a block | 3.2 m |
| `corrugated` | corrugated galvanised steel: 24 ribs, lapped sheets, rust streaks from the laps | 6 m |
| `plate` | riveted steel plate: 4 x 2 plates, rivet rows along each seam | 8 m |
| `glass` | glass curtain wall: 6 bays x 4 floors, proud mullions and transoms, spandrel bands, slightly bowed panes | 13 m |

## Repository Layout

- [`.github/`](.github/) — Continuous Integration workflow testing pure-`.sel` AST symbolic differentiation, procedural texture/skybox weaving, and multi-target GPU shader emission.
- [`files/`](files/) — Pure Selection Calculus procedural fabric specifications ([`files/sel/world_fabric.sel`](files/sel/world_fabric.sel)) and rendered abstract mathematical plates ([`files/images/`](files/images/)).
- [`src/`](src/) — Standalone `.sel` symbolic differentiator (`'[u]`, `'[v]`, `'[x]`, `'[z]`), multi-target GPU/native compiler, and gallery renderer ([`src/scripts/render_abstract_gallery.py`](src/scripts/render_abstract_gallery.py)).
- [`test/`](test/) — Automated analytical derivative, unit-length normal map, skybox, and multi-target shader emission test suite.

## License

MIT.
