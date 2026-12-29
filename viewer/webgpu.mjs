// WebGPU backend: compiles a linked view into pipelines, draws it, and renders maps into 32-bit float targets.
import { UNIFORM_FLOATS } from "./shaders.mjs";

const SAMPLES = 4, STRIP = 256;

/** Triangle indices of a grid of n by n cells; vertex k is column k % (n + 1), row floor(k / (n + 1)). */
export function gridIndices(n) {
  const out = new Uint32Array(n * n * 6);
  for (let y = 0, k = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const a = y * (n + 1) + x, b = a + n + 1;
    out.set([a, b, a + 1, a + 1, b, b + 1], k);
    k += 6;
  }
  return out;
}

export class WebGPUBackend {
  static async create(canvas, grid, onLost) {
    if (!navigator.gpu) throw new Error("this browser has no WebGPU");
    const adapter = await navigator.gpu.requestAdapter({ powerPreference: "high-performance" });
    if (!adapter) throw new Error("WebGPU found no adapter");
    const device = await adapter.requestDevice(), self = new WebGPUBackend();
    // a device can be offered and then fail at its first piece of work, so give it one before trusting it
    const probe = device.createBuffer({ size: 16, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    await probe.mapAsync(GPUMapMode.READ);
    probe.destroy();
    Object.assign(self, { name: "WebGPU", canvas, device, grid, gone: false, onLost, format: navigator.gpu.getPreferredCanvasFormat(), info: adapter.info ?? {} });
    device.lost.then((i) => { self.gone = true; if (i.reason !== "destroyed") onLost(i.message || "the GPU device was lost"); });
    self.context = canvas.getContext("webgpu");
    self.context.configure({ device, format: self.format, alphaMode: "opaque" });
    self.uniforms = device.createBuffer({ size: UNIFORM_FLOATS * 4, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    self.layout = device.createBindGroupLayout({ entries: [{ binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: {} }] });
    self.bind = device.createBindGroup({ layout: self.layout, entries: [{ binding: 0, resource: { buffer: self.uniforms } }] });
    const idx = gridIndices(grid);
    self.indexCount = idx.length;
    self.indices = device.createBuffer({ size: idx.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(self.indices, 0, idx);
    return self;
  }

  /** Compile off the main thread. Rejects with the driver's message and leaves whatever was drawing alone. */
  async build({ wgsl }) {
    const d = this.device;
    d.pushErrorScope("validation");
    d.pushErrorScope("internal");
    let out, failure;
    try {
      const module = d.createShaderModule({ code: wgsl }), layout = d.createPipelineLayout({ bindGroupLayouts: [this.layout] });
      const bad = (await module.getCompilationInfo()).messages.find((m) => m.type === "error");
      if (bad) throw new Error(`${bad.message} (generated WGSL line ${bad.lineNum}: ${wgsl.split("\n")[bad.lineNum - 1]?.trim().slice(0, 120)})`);
      const make = (vs, fs, format, depth, count) => d.createRenderPipelineAsync({
        layout, vertex: { module, entryPoint: vs }, fragment: { module, entryPoint: fs, targets: [{ format }] }, primitive: { topology: "triangle-list" }, multisample: { count },
        ...(depth && { depthStencil: { format: "depth24plus", depthWriteEnabled: depth === "less", depthCompare: depth } }),
      });
      const [mesh, sky, bake] = await Promise.all([make("vs_mesh", "fs_mesh", this.format, "less", SAMPLES), make("vs_flat", "fs_sky", this.format, "less-equal", SAMPLES), make("vs_flat", "fs_bake", "rgba32float", null, 1)]);
      out = { mesh, sky, bake };
    } catch (e) { failure = e; }
    const errors = [await d.popErrorScope(), await d.popErrorScope()].filter(Boolean);
    if (failure || errors.length) throw new Error((failure ?? errors[0]).message);
    if (this.gone) throw new Error("the GPU device was lost");
    return out;
  }

  targets(w, h) {
    if (this.size === `${w}x${h}`) return;
    this.color?.destroy();
    this.depth?.destroy();
    const make = (format) => this.device.createTexture({ size: [w, h], format, sampleCount: SAMPLES, usage: GPUTextureUsage.RENDER_ATTACHMENT });
    this.color = make(this.format);
    this.depth = make("depth24plus");
    this.size = `${w}x${h}`;
  }

  draw(program, data) {
    const d = this.device, c = this.canvas, enc = d.createCommandEncoder();
    this.targets(c.width, c.height);
    d.queue.writeBuffer(this.uniforms, 0, data);
    const pass = enc.beginRenderPass({
      colorAttachments: [{ view: this.color.createView(), resolveTarget: this.context.getCurrentTexture().createView(), loadOp: "clear", storeOp: "discard", clearValue: [0, 0, 0, 1] }],
      depthStencilAttachment: { view: this.depth.createView(), depthLoadOp: "clear", depthStoreOp: "discard", depthClearValue: 1 },
    });
    pass.setBindGroup(0, this.bind);
    pass.setPipeline(program.mesh);
    pass.setIndexBuffer(this.indices, "uint32");
    pass.drawIndexed(this.indexCount);
    pass.setPipeline(program.sky);
    pass.draw(3);
    pass.end();
    d.queue.submit([enc.finish()]);
  }
  finish() { return this.device.queue.onSubmittedWorkDone(); }

  /** Yields { row, rows, data } strips of RGBA float32 texels. uniforms(row) returns the uniform block for a strip. */
  async *bake(program, size, uniforms) {
    const d = this.device, rows = Math.min(STRIP, size), pitch = size * 16;
    const texture = d.createTexture({ size: [size, rows], format: "rgba32float", usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC });
    const buffer = d.createBuffer({ size: pitch * rows, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ });
    try {
      for (let row = 0; row < size; row += rows) {
        d.queue.writeBuffer(this.uniforms, 0, uniforms(row));
        const enc = d.createCommandEncoder(), pass = enc.beginRenderPass({ colorAttachments: [{ view: texture.createView(), loadOp: "clear", storeOp: "store" }] });
        pass.setPipeline(program.bake);
        pass.setBindGroup(0, this.bind);
        pass.draw(3);
        pass.end();
        enc.copyTextureToBuffer({ texture }, { buffer, bytesPerRow: pitch }, [size, rows]);
        d.queue.submit([enc.finish()]);
        await buffer.mapAsync(GPUMapMode.READ);
        const data = new Float32Array(buffer.getMappedRange().slice(0));
        buffer.unmap();
        yield { row, rows, data };
      }
    } finally { texture.destroy(); buffer.destroy(); }
  }
  dispose() { this.device.destroy(); }
}
