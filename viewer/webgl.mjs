// WebGL2 backend: the same interface as webgpu.mjs, for browsers without WebGPU.
import { gridIndices } from "./webgpu.mjs";
import { UNIFORM_FLOATS } from "./shaders.mjs";

const STRIP = 256;

export class WebGLBackend {
  static async create(canvas, grid, onLost) {
    const gl = canvas.getContext("webgl2", { antialias: true, alpha: false, powerPreference: "high-performance" });
    if (!gl) throw new Error("this browser has no WebGL2");
    const self = Object.assign(new WebGLBackend(), { name: "WebGL2", canvas, gl, grid, gone: false, parallel: gl.getExtension("KHR_parallel_shader_compile"), float: gl.getExtension("EXT_color_buffer_float") });
    const dbg = gl.getExtension("WEBGL_debug_renderer_info");
    self.info = { description: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : "" };
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); self.gone = true; onLost("the WebGL2 context was lost"); });
    self.vao = gl.createVertexArray();
    gl.bindVertexArray(self.vao);
    const idx = gridIndices(grid);
    self.indexCount = idx.length;
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, idx, gl.STATIC_DRAW);
    self.ubo = gl.createBuffer();
    gl.bindBufferBase(gl.UNIFORM_BUFFER, 0, self.ubo);
    gl.bufferData(gl.UNIFORM_BUFFER, UNIFORM_FLOATS * 4, gl.DYNAMIC_DRAW);
    gl.depthFunc(gl.LEQUAL);
    return self;
  }

  async build({ glsl }) {
    const gl = this.gl, made = {}, shaders = [];
    try {
      for (const [name, pair] of Object.entries(glsl)) {
        const program = made[name] = gl.createProgram();
        pair.forEach((code, k) => {
          const s = gl.createShader(k ? gl.FRAGMENT_SHADER : gl.VERTEX_SHADER);
          gl.shaderSource(s, code);
          gl.compileShader(s);
          gl.attachShader(program, s);
          shaders.push([s, code]);
        });
        gl.linkProgram(program);
      }
      if (this.parallel) while (Object.values(made).some((p) => !gl.getProgramParameter(p, this.parallel.COMPLETION_STATUS_KHR)) && !gl.isContextLost()) await new Promise((r) => setTimeout(r, 4));
      if (gl.isContextLost()) throw new Error("the WebGL2 context was lost");
      for (const p of Object.values(made)) if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
        for (const [s, code] of shaders) if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
          const log = gl.getShaderInfoLog(s) ?? "", line = Number(/ERROR: \d+:(\d+)/.exec(log)?.[1]);
          throw new Error(`${log.split("\n")[0]}${line ? ` (generated GLSL line ${line}: ${code.split("\n")[line - 1]?.trim().slice(0, 120)})` : ""}`);
        }
        throw new Error(gl.getProgramInfoLog(p) || "the shader program did not link");
      }
      for (const p of Object.values(made)) gl.uniformBlockBinding(p, gl.getUniformBlockIndex(p, "Uniforms"), 0);
      return made;
    } catch (e) {
      Object.values(made).forEach((p) => gl.deleteProgram(p));
      throw e;
    } finally { shaders.forEach(([s]) => gl.deleteShader(s)); }
  }

  draw(program, data) {
    const gl = this.gl;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, data);
    gl.enable(gl.DEPTH_TEST);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program.mesh);
    gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
    gl.useProgram(program.sky);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  async finish() { this.gl.readPixels(0, 0, 1, 1, this.gl.RGBA, this.gl.UNSIGNED_BYTE, new Uint8Array(4)); }

  async *bake(program, size, uniforms) {
    const gl = this.gl, rows = Math.min(STRIP, size);
    if (!this.float) throw new Error("this browser's WebGL2 cannot render 32-bit float maps");
    const texture = gl.createTexture(), fb = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, size, rows);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    try {
      for (let row = 0; row < size; row += rows) {
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.viewport(0, 0, size, rows);
        gl.disable(gl.DEPTH_TEST);
        gl.bufferSubData(gl.UNIFORM_BUFFER, 0, uniforms(row));
        gl.useProgram(program.bake);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        const data = new Float32Array(size * rows * 4);
        gl.readPixels(0, 0, size, rows, gl.RGBA, gl.FLOAT, data);
        if (gl.isContextLost()) throw new Error("the WebGL2 context was lost");
        yield { row, rows, data };
        await new Promise((r) => setTimeout(r));      // let the page breathe between strips
      }
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.deleteFramebuffer(fb);
      gl.deleteTexture(texture);
    }
  }
  dispose() { this.gl.getExtension("WEBGL_lose_context")?.loseContext(); }
}
