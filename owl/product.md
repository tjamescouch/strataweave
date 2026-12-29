# strataweave

procedural differential surfaces, analytical bump normals, architectural weaves, caustics, continental terrain, and atmospheric skyboxes authored in selection calculus for offline synthesis and live browser shader preview.

## components

- [world-fabric](components/world-fabric.md) - pure mathematical surface equations for terrain, ocean waves, weaves, caustics, skies, flora, and architectural materials
- [sel-parser](components/sel-parser.md) - lexical scanner and pratt parser producing immutable syntax trees across python and browser javascript
- [symbolic-compiler](components/symbolic-compiler.md) - symbolic partial differentiator and multi-target expression code generator
- [texture-synthesizer](components/texture-synthesizer.md) - biome and architectural map baker producing tileable albedos, heights, OpenGL `+Y` unit normals, and skyboxes
- [webgpu-fabric-studio](components/webgpu-fabric-studio.md) - zero-backend browser studio for live selection calculus shader authoring, 3d pbr preview, and strip-streamed png/exr export

## behaviors

- [fabric-lowering](behaviors/fabric-lowering.md) - compilation from differential surface source to closed-form target functions
- [surface-synthesis](behaviors/surface-synthesis.md) - baking periodic surface definitions and analytical derivatives into textures and skyboxes
- [interactive-shader-authoring](behaviors/interactive-shader-authoring.md) - live in-browser symbolic differentiation, hot-swapped gpu shader preview, and strip-streamed pbr map export

## constraints

see [constraints.md](constraints.md)
