/**
 * The shader pass. The stage draws the arena and the fighters on two plain 2D
 * canvases; this composites them on the GPU and adds what 2D drawing can't do
 * cheaply: bloom on anything bright, heat shimmer that bends the air around
 * fire, a noise dissolve with a burning edge on a defeated fighter, chromatic
 * split on big hits, a screen flash and a vignette.
 *
 * WebGL 1 only, so it runs on every phone that has WebGL at all. When it can't
 * start, or the context is lost, the stage falls back to plain 2D.
 */

/** A rectangle in canvas fractions, y pointing down: [x0, y0, x1, y1]. */
export type Rect = [number, number, number, number];

export type GlUniforms = {
  time: number;
  shimmer: [Rect, Rect];
  shimmerAmt: [number, number];
  dissolveRect: Rect;
  dissolve: number;
  dissolveColor: [number, number, number];
  flash: number;
  flashColor: [number, number, number];
  aberration: number;
  bloom: number;
};

const VERT = `
attribute vec2 aPos;
varying vec2 vUv;
void main() { vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }
`;

const FRAG = `
precision mediump float;
varying vec2 vUv;
uniform sampler2D uBg;
uniform sampler2D uFg;
uniform vec2 uRes;
uniform float uTime;
uniform vec4 uShimRect[2];
uniform float uShimAmt[2];
uniform vec4 uDisRect;
uniform float uDis;
uniform vec3 uDisColor;
uniform float uFlash;
uniform vec3 uFlashColor;
uniform float uAberr;
uniform float uBloom;

float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = hash(i);
  float b = hash(i + vec2(1.0, 0.0));
  float c = hash(i + vec2(0.0, 1.0));
  float d = hash(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}
float rectMask(vec2 p, vec4 r, float soft) {
  vec2 a = smoothstep(r.xy, r.xy + soft, p) * (1.0 - smoothstep(r.zw - soft, r.zw, p));
  return a.x * a.y;
}

void main() {
  vec2 p = vec2(vUv.x, 1.0 - vUv.y);

  // Heat shimmer: the air inside each rectangle wavers and rises.
  vec2 off = vec2(0.0);
  for (int i = 0; i < 2; i++) {
    float m = rectMask(p, uShimRect[i], 0.05) * uShimAmt[i];
    if (m > 0.0) {
      float n = noise(vec2(p.x * 38.0, p.y * 22.0 + uTime * 3.2));
      off += vec2(sin(p.y * 90.0 + uTime * 9.0 + n * 6.0) * 0.0035, (n - 0.5) * 0.004) * m;
    }
  }
  vec2 uv = vUv + vec2(off.x, -off.y);

  vec3 bg = texture2D(uBg, uv + vec2(off.x, -off.y) * 0.5).rgb;
  vec4 fg = texture2D(uFg, uv);
  if (uAberr > 0.0) {
    vec2 d = (vUv - 0.5) * uAberr;
    fg.r = texture2D(uFg, uv + d).r;
    fg.b = texture2D(uFg, uv - d).b;
  }

  // Dissolve: noise eats the fighter, with a burning edge in their element's color.
  if (uDis > 0.0) {
    float m = rectMask(p, uDisRect, 0.002);
    if (m > 0.0) {
      vec2 q = (p - uDisRect.xy) * uRes / 7.0;
      float rise = (p.y - uDisRect.y) / max(uDisRect.w - uDisRect.y, 0.001);
      float n = noise(q) * 0.55 + noise(q * 3.1) * 0.25 + rise * 0.2;
      float cut = uDis * 1.05;
      float keep = smoothstep(cut, cut + 0.02, n);
      float band = smoothstep(cut - 0.02, cut + 0.02, n) - smoothstep(cut + 0.03, cut + 0.11, n);
      vec4 burned = fg * keep;
      burned.rgb += uDisColor * max(band, 0.0) * fg.a * 1.8;
      fg = mix(fg, burned, m);
    }
  }

  // The canvases upload premultiplied, so this is a plain "over".
  vec3 col = bg * (1.0 - fg.a) + fg.rgb;

  // Bloom: light from the bright parts of the foreground spills around them.
  vec3 bl = vec3(0.0);
  vec2 px = 1.0 / uRes;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * 0.785398;
    vec2 o = vec2(cos(a), sin(a));
    bl += max(texture2D(uFg, uv + o * px * 4.0).rgb - 0.45, 0.0) * 0.6;
    bl += max(texture2D(uFg, uv + o * px * 11.0).rgb - 0.45, 0.0) * 0.4;
  }
  col += bl * (uBloom / 8.0);

  col = mix(col, uFlashColor, clamp(uFlash, 0.0, 1.0));
  vec2 v = vUv - 0.5;
  col *= 1.0 - dot(v, v) * 0.9;
  gl_FragColor = vec4(col, 1.0);
}
`;

function compile(gl: WebGLRenderingContext, type: number, src: string) {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
  return s;
}

export class GlCompositor {
  lost = false;
  private loc: Record<string, WebGLUniformLocation | null> = {};
  private texBg: WebGLTexture;
  private texFg: WebGLTexture;

  private constructor(private gl: WebGLRenderingContext, private canvas: HTMLCanvasElement, prog: WebGLProgram) {
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    // One triangle that covers the screen.
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, "aPos");
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    for (const n of ["uBg", "uFg", "uRes", "uTime", "uShimRect", "uShimAmt", "uDisRect", "uDis", "uDisColor", "uFlash", "uFlashColor", "uAberr", "uBloom"]) {
      this.loc[n] = gl.getUniformLocation(prog, n);
    }
    this.texBg = this.makeTexture(0);
    this.texFg = this.makeTexture(1);
    gl.uniform1i(this.loc.uBg, 0);
    gl.uniform1i(this.loc.uFg, 1);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true);
    canvas.addEventListener("webglcontextlost", this.onLost, false);
  }

  static create(canvas: HTMLCanvasElement): GlCompositor | null {
    let gl: WebGLRenderingContext | null = null;
    try {
      gl = canvas.getContext("webgl", { alpha: false, antialias: false, depth: false, stencil: false, premultipliedAlpha: true, preserveDrawingBuffer: false }) as WebGLRenderingContext | null;
    } catch { gl = null; }
    if (!gl) return null;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    if (!prog) return null;
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return null;
    return new GlCompositor(gl, canvas, prog);
  }

  private onLost = (e: Event) => { e.preventDefault(); this.lost = true; };

  private makeTexture(unit: number) {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  render(bg: HTMLCanvasElement, fg: HTMLCanvasElement, u: GlUniforms) {
    const gl = this.gl;
    if (this.lost || gl.isContextLost()) { this.lost = true; return; }
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texBg);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bg);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.texFg);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, fg);
    gl.uniform2f(this.loc.uRes, fg.width, fg.height);
    gl.uniform1f(this.loc.uTime, u.time);
    gl.uniform4fv(this.loc.uShimRect, new Float32Array([...u.shimmer[0], ...u.shimmer[1]]));
    gl.uniform1fv(this.loc.uShimAmt, new Float32Array(u.shimmerAmt));
    gl.uniform4fv(this.loc.uDisRect, new Float32Array(u.dissolveRect));
    gl.uniform1f(this.loc.uDis, u.dissolve);
    gl.uniform3fv(this.loc.uDisColor, new Float32Array(u.dissolveColor));
    gl.uniform1f(this.loc.uFlash, u.flash);
    gl.uniform3fv(this.loc.uFlashColor, new Float32Array(u.flashColor));
    gl.uniform1f(this.loc.uAberr, u.aberration);
    gl.uniform1f(this.loc.uBloom, u.bloom);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  destroy() {
    this.canvas.removeEventListener("webglcontextlost", this.onLost, false);
    const ext = this.gl.getExtension("WEBGL_lose_context");
    ext?.loseContext();
  }
}
