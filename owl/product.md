# strataweave

procedural differential surfaces, analytical bump normals, architectural weaves, caustics, continental terrain, and atmospheric skyboxes authored in selection calculus for offline synthesis and live browser shader preview.

## components

- [world-fabric](components/world-fabric.md) - pure mathematical definitions for terrain, waves, weaves, caustics, skies, flora, and building surfaces
- [sel-parser](components/sel-parser.md) - lexical analyzer and pratt parser producing immutable syntax trees from surface definitions
- [symbolic-compiler](components/symbolic-compiler.md) - symbolic partial differentiator and multi-target expression code generator
- [texture-synthesizer](components/texture-synthesizer.md) - biome and architectural map baker producing tileable albedos, heights, unit normals, and skyboxes
- [webgpu-fabric-studio](components/webgpu-fabric-studio.md) - zero-backend browser workbench for live selection calculus shader authoring, 3D PBR preview, and client-side texture export [not-implemented: zero-backend webgpu studio]

## behaviors

- [fabric-lowering](behaviors/fabric-lowering.md) - end-to-end compilation from differential surface source to closed-form target functions
- [surface-synthesis](behaviors/surface-synthesis.md) - baking periodic surface definitions and analytical derivatives into textures and skyboxes
- [interactive-shader-authoring](behaviors/interactive-shader-authoring.md) - live in-browser symbolic differentiation and hot-swapped GPU shader preview with fallback-safe error handling [not-implemented: zero-backend webgpu studio]

## constraints

see [constraints.md](constraints.md)
