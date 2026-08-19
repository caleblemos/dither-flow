/**
 * dither-flow — a 1-bit dithered flow field.
 *
 * Sim: a low-res density field advected along curl noise (ping-pong FBOs).
 * Splats inject density (from your pointer, or an autonomous walker);
 * density decays and drifts.
 * Render: a full-res pass quantizes the field through an 8x8 Bayer matrix
 * at a chunky cell size — pure ink pixels on transparency, no grays.
 *
 * Optional mask: draw anything white into a canvas (text, shapes, logos) and
 * the field will interact with it — smoke crossing a masked pixel knocks it
 * to paper ("pass"), erodes it into the flow ("erode"), or ignores it ("over").
 *
 * Optional hidden image: the field becomes a window that reveals it, either
 * as a 1-bit halftone ("halftone") or in full color ("color").
 *
 * Raw WebGL2. No dependencies. MIT.
 * Extracted from the hero of https://caleblemos.com
 */

export type FieldVariant = "pass" | "erode" | "over";
export type RevealMode = "ink" | "halftone" | "color";
export type AutoFlow = "off" | "on" | "idle";

export interface DitherFlowOptions {
  /** Ink color — hex string or [r,g,b] in 0..1. Default #121110. */
  ink?: string | [number, number, number];
  /** Paper color used where the field knocks masked pixels out. Default #faf9f4. */
  paper?: string | [number, number, number];
  /** Dither cell size in device pixels. Default 2. */
  cell?: number;
  /** Density kept per frame (higher = longer trails). Default 0.962. */
  decay?: number;
  /** Advection speed. Default 1.0. */
  flowSpeed?: number;
  /** Swirl frequency of the curl-noise field. Default 4.2. */
  noiseScale?: number;
  /** Constant rise (+) or sink (-). Default 0.06. */
  drift?: number;
  /** Pointer ink radius, as a fraction of canvas height. Default 0.075. */
  splatRadius?: number;
  /** Pointer ink amount. Default 0.85. */
  splatStrength?: number;
  /** How the field meets the mask. Default "pass". */
  variant?: FieldVariant;
  /** What the field shows. Default "ink" (no image needed). */
  reveal?: RevealMode;
  /** Luminance contrast applied to the hidden image. Default 1.6. */
  imageContrast?: number;
  /**
   * Autonomous walker that stirs the field without a pointer.
   * "on": from the first frame. "idle": desktop-style — only after the user
   * has interacted once and then left it alone for ~2.6s. Default "off".
   */
  autoFlow?: AutoFlow;
  /** Cap the frame rate (e.g. 30 on mobile). 0 = uncapped. Default 0. */
  maxFps?: number;
  /** Device pixel ratio. Default: window.devicePixelRatio capped at 2. */
  dpr?: number;
  /** Track the canvas size with a ResizeObserver. Default true. */
  autoResize?: boolean;
  /** Pause when the tab is hidden. Default true. */
  autoPause?: boolean;
  /** Debug: tint the mask red so you can check alignment. Default false. */
  debugMask?: boolean;
  powerPreference?: WebGLPowerPreference;
}

type Splat = { x: number; y: number; r: number; s: number };
type RGB = [number, number, number];

const MAX_SPLATS = 12;

const DEFAULTS = {
  ink: "#121110" as string | RGB,
  paper: "#faf9f4" as string | RGB,
  cell: 2,
  decay: 0.962,
  flowSpeed: 1.0,
  noiseScale: 4.2,
  drift: 0.06,
  splatRadius: 0.075,
  splatStrength: 0.85,
  variant: "pass" as FieldVariant,
  reveal: "ink" as RevealMode,
  imageContrast: 1.6,
  autoFlow: "off" as AutoFlow,
  maxFps: 0,
  autoResize: true,
  autoPause: true,
  debugMask: false,
};

function toRGB(c: string | RGB): RGB {
  if (Array.isArray(c)) return c;
  const hex = c.replace("#", "");
  const full = hex.length === 3 ? hex.split("").map((h) => h + h).join("") : hex;
  const n = parseInt(full, 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

const VERT = `#version 300 es
layout(location=0) in vec2 aPos;
out vec2 vUv;
void main(){ vUv = aPos*0.5+0.5; gl_Position = vec4(aPos,0.,1.); }`;

const SIM_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uPrev;
uniform sampler2D uMask;
uniform float uAspect, uTime, uDecay, uFlowSpeed, uNoiseScale, uDrift, uDt;
uniform vec2 uGravity;
uniform int uSplatCount, uVariant;
uniform vec4 uSplats[${MAX_SPLATS}];
in vec2 vUv; out vec4 outC;

float hash(vec2 p){ p = fract(p*vec2(234.34,435.345)); p += dot(p,p+34.23); return fract(p.x*p.y); }
float noise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f*f*(3.-2.*f);
  float a = hash(i), b = hash(i+vec2(1,0)), c = hash(i+vec2(0,1)), d = hash(i+vec2(1,1));
  return mix(mix(a,b,f.x), mix(c,d,f.x), f.y);
}
vec2 curl(vec2 p){
  float e = 0.06;
  float n1 = noise(p+vec2(0.,e)), n2 = noise(p-vec2(0.,e));
  float n3 = noise(p+vec2(e,0.)), n4 = noise(p-vec2(e,0.));
  return vec2(n1-n2, n4-n3) / (2.*e);
}
void main(){
  vec2 p = vUv * vec2(uAspect, 1.);
  vec2 vel = curl(p*uNoiseScale + vec2(0., uTime*0.07))
           + 0.45*curl(p*uNoiseScale*2.7 + vec2(uTime*0.11, 0.));
  vel.y += uDrift;
  vel += uGravity*0.55*vec2(uAspect, 1.0);
  vec2 src = vUv - vel * uFlowSpeed * uDt * 0.06 * vec2(1./uAspect, 1.);
  float d = texture(uPrev, clamp(src, 0., 1.)).r * uDecay - 0.0012;
  d = max(d, 0.);
  for(int i=0;i<${MAX_SPLATS};i++){
    if(i>=uSplatCount) break;
    vec4 s = uSplats[i];
    vec2 dd = (vUv - s.xy) * vec2(uAspect, 1.);
    float g = exp(-dot(dd,dd)/(s.z*s.z));
    float inj = s.w * g;
    if(uVariant==1){
      float m = texture(uMask, vec2(vUv.x, 1.-vUv.y)).r;
      inj += s.w * g * m * 1.6;
    }
    d += inj;
  }
  outC = vec4(clamp(d, 0.0, 1.6), 0., 0., 1.);
}`;

const RENDER_FRAG = `#version 300 es
precision highp float;
uniform sampler2D uDensity;
uniform sampler2D uMask;
uniform sampler2D uImage;
uniform vec2 uRes;
uniform vec2 uImgFit;
uniform float uCell, uShowMask, uHasImage, uImgContrast;
uniform int uVariant;  // 0 pass, 1 erode, 2 over
uniform int uReveal;   // 0 ink, 1 halftone, 2 color
uniform vec3 uInk, uPaper;
in vec2 vUv; out vec4 outC;

float bayer8(ivec2 p){
  int x = p.x & 7, y = p.y & 7, v = 0;
  for(int i=0;i<3;i++){
    int xi = (x >> (2-i)) & 1, yi = (y >> (2-i)) & 1;
    v = (v << 2) | ((yi << 1) | (xi ^ yi));
  }
  return (float(v)+0.5)/64.;
}
void main(){
  vec2 cellIdx = floor(gl_FragCoord.xy / uCell);
  vec2 cuv = (cellIdx*uCell + uCell*0.5) / uRes;
  float d = texture(uDensity, cuv).r;
  float t = bayer8(ivec2(cellIdx));
  float m = texture(uMask, vec2(vUv.x, 1.-vUv.y)).r;
  bool inside = m > 0.5;

  // hidden image, cover-fit, sampled per dither cell (authentic halftone)
  vec2 iuv = vec2(0.5) + (cuv - 0.5) * uImgFit;
  vec3 img = texture(uImage, vec2(iuv.x, 1.-iuv.y)).rgb;
  float lum = dot(img, vec3(0.299, 0.587, 0.114));
  lum = clamp((lum - 0.5) * uImgContrast + 0.5, 0.0, 1.0);

  bool useImage = uHasImage > 0.5 && uReveal != 0;
  vec4 c = vec4(0.);

  if(!useImage){
    // pure 1-bit smoke
    if(uVariant==2){
      if(d > t) c = vec4(uInk, 1.);
    } else if(uVariant==0){
      if(d > t) c = inside ? vec4(uPaper, 1.) : vec4(uInk, 1.);
    } else {
      if(inside){ if(d > t*0.5) c = vec4(uPaper, 1.); }
      else if(d > t) c = vec4(uInk, 1.);
    }
  } else {
    bool insideEat = inside && (uVariant==1 ? d > t*0.5 : d > t);
    if(inside && uVariant != 2){
      // Smoke-over-mask is always paper-white; image luminance never changes it.
      if(insideEat) c = vec4(1.0);
    } else if(uReveal == 1){
      // halftone: dark image areas become the ink dots as smoke develops them
      float r = smoothstep(0.02, 0.65, d);
      float v = mix(1.0, lum, r);
      if(v < t) c = vec4(uInk, 1.);
    } else {
      // color: the smoke is a dithered window straight into the image
      if(d > t) c = vec4(img, 1.);
    }
  }

  if(uShowMask > 0.5 && inside){
    c = vec4(mix(c.rgb, vec3(1.,0.,0.), 0.4), max(c.a, 0.35));
  }

  outC = c;
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const sh = gl.createShader(type)!;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    const log = gl.getShaderInfoLog(sh);
    gl.deleteShader(sh);
    throw new Error(`dither-flow: shader compile failed: ${log}`);
  }
  return sh;
}

function link(gl: WebGL2RenderingContext, vs: string, fs: string): WebGLProgram {
  const p = gl.createProgram()!;
  const v = compile(gl, gl.VERTEX_SHADER, vs);
  const f = compile(gl, gl.FRAGMENT_SHADER, fs);
  gl.attachShader(p, v);
  gl.attachShader(p, f);
  gl.linkProgram(p);
  gl.deleteShader(v);
  gl.deleteShader(f);
  if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
    throw new Error(`dither-flow: program link failed: ${gl.getProgramInfoLog(p)}`);
  }
  return p;
}

export class DitherFlow {
  private gl: WebGL2RenderingContext;
  private simProg: WebGLProgram;
  private renderProg: WebGLProgram;
  private uni = new Map<string, WebGLUniformLocation | null>();
  private texA: WebGLTexture | null = null;
  private texB: WebGLTexture | null = null;
  private fboA: WebGLFramebuffer | null = null;
  private fboB: WebGLFramebuffer | null = null;
  private maskTex: WebGLTexture;
  private imageTex: WebGLTexture;
  private hasImage = false;
  private imgAspect = 1;
  private halfFloat: boolean;

  private opts: typeof DEFAULTS;
  private ink: RGB;
  private paper: RGB;
  private dprValue: number;

  private simW = 2;
  private simH = 2;
  private cssW = 2;
  private cssH = 2;
  private aspect = 1;

  private pending: Splat[] = [];
  private splatArr = new Float32Array(MAX_SPLATS * 4);
  private lastP: { x: number; y: number } | null = null;
  private lastPointerTs = 0;
  private interacted = false;
  private gravity = { x: 0, y: 0 };

  private running = false;
  private raf = 0;
  private t0 = 0;
  private lastFrame = 0;
  private minFrameMs = 0;
  private started = false;
  private destroyed = false;
  private wasRunning = false;

  private ro: ResizeObserver | null = null;
  private unbinders: (() => void)[] = [];

  /** True when the current browser can run the field. */
  static isSupported(): boolean {
    try {
      return !!document.createElement("canvas").getContext("webgl2");
    } catch {
      return false;
    }
  }

  constructor(
    private canvas: HTMLCanvasElement,
    options: DitherFlowOptions = {},
  ) {
    this.opts = { ...DEFAULTS, ...options };
    this.ink = toRGB(this.opts.ink);
    this.paper = toRGB(this.opts.paper);
    this.dprValue = options.dpr ?? Math.min(2, window.devicePixelRatio || 1);
    this.minFrameMs = this.opts.maxFps > 0 ? 1000 / this.opts.maxFps : 0;

    const gl = canvas.getContext("webgl2", {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: true,
      powerPreference: options.powerPreference ?? "high-performance",
    });
    if (!gl) throw new Error("dither-flow: WebGL2 unavailable");
    this.gl = gl;
    this.halfFloat = !!gl.getExtension("EXT_color_buffer_float");

    this.simProg = link(gl, VERT, SIM_FRAG);
    this.renderProg = link(gl, VERT, RENDER_FRAG);

    // fullscreen triangle
    const vao = gl.createVertexArray();
    gl.bindVertexArray(vao);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

    // 1x1 empty mask / mid-gray image stand-ins
    this.maskTex = this.makeTex();
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
    this.imageTex = this.makeTex();
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([128, 128, 128, 255]));

    gl.disable(gl.BLEND);
    gl.disable(gl.DEPTH_TEST);

    const rect = canvas.getBoundingClientRect();
    this.resize(rect.width || canvas.width, rect.height || canvas.height);

    if (this.opts.autoResize && typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver((entries) => {
        const r = entries[0]?.contentRect;
        if (r && r.width >= 4 && r.height >= 4) this.resize(r.width, r.height);
      });
      this.ro.observe(canvas);
    }

    if (this.opts.autoPause) {
      const onVis = () => {
        if (document.hidden) {
          this.wasRunning = this.running;
          this.setRunning(false);
        } else if (this.wasRunning) {
          this.setRunning(true);
        }
      };
      document.addEventListener("visibilitychange", onVis);
      this.unbinders.push(() => document.removeEventListener("visibilitychange", onVis));
    }
  }

  /** Update any tunable option live. */
  set(options: DitherFlowOptions) {
    Object.assign(this.opts, options);
    if (options.ink !== undefined) this.ink = toRGB(options.ink);
    if (options.paper !== undefined) this.paper = toRGB(options.paper);
    if (options.dpr !== undefined) {
      this.dprValue = options.dpr;
      this.resize(this.cssW, this.cssH);
    }
    if (options.maxFps !== undefined) {
      this.minFrameMs = options.maxFps > 0 ? 1000 / options.maxFps : 0;
    }
  }

  start() {
    this.wasRunning = true;
    this.setRunning(true);
  }

  stop() {
    this.wasRunning = false;
    this.setRunning(false);
  }

  private setRunning(active: boolean) {
    if (this.destroyed) return;
    if (active && !this.running) {
      if (!this.started) {
        this.started = true;
        this.t0 = performance.now();
      }
      this.running = true;
      this.lastFrame = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    } else if (!active && this.running) {
      this.running = false;
      cancelAnimationFrame(this.raf);
    }
  }

  resize(cssW: number, cssH: number) {
    if (this.destroyed || cssW < 4 || cssH < 4) return;
    this.cssW = cssW;
    this.cssH = cssH;
    this.aspect = cssW / cssH;
    this.canvas.width = Math.round(cssW * this.dprValue);
    this.canvas.height = Math.round(cssH * this.dprValue);
    this.simW = Math.max(144, Math.round(cssW / 5));
    this.simH = Math.max(90, Math.round(cssH / 5));
    this.buildSim();
  }

  /**
   * Feed a pointer position in CSS pixels relative to the canvas box.
   * Movement speed shapes the ink; call pointerEnd() on leave.
   */
  pointer(x: number, y: number) {
    const o = this.opts;
    const nx = x / this.cssW;
    const ny = 1 - y / this.cssH;
    this.lastPointerTs = performance.now();
    this.interacted = true;
    const lp = this.lastP;
    if (lp) {
      const dx = nx - lp.x;
      const dy = ny - lp.y;
      const dist = Math.hypot(dx * this.aspect, dy);
      if (dist < 0.0004) return;
      const speed = Math.min(1.6, dist * 34);
      const n = Math.min(6, Math.max(1, Math.ceil(dist / (o.splatRadius * 0.6))));
      for (let i = 1; i <= n; i++) {
        this.pending.push({
          x: lp.x + (dx * i) / n,
          y: lp.y + (dy * i) / n,
          r: o.splatRadius,
          s: (o.splatStrength * (0.35 + speed * 0.75)) / Math.sqrt(n),
        });
      }
    } else {
      this.pending.push({ x: nx, y: ny, r: o.splatRadius, s: o.splatStrength * 0.6 });
    }
    this.lastP = { x: nx, y: ny };
  }

  pointerEnd() {
    this.lastP = null;
  }

  /** Wire pointermove/pointerleave on an element (default: the canvas). Returns an unbind fn. */
  bindPointer(el: HTMLElement = this.canvas): () => void {
    const move = (e: PointerEvent) => {
      const r = this.canvas.getBoundingClientRect();
      this.pointer(e.clientX - r.left, e.clientY - r.top);
    };
    const leave = () => this.pointerEnd();
    el.addEventListener("pointermove", move, { passive: true });
    el.addEventListener("pointerleave", leave, { passive: true });
    const unbind = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerleave", leave);
    };
    this.unbinders.push(unbind);
    return unbind;
  }

  /** Inject a single splat at CSS-pixel coordinates. */
  splat(x: number, y: number, radius = this.opts.splatRadius, strength = this.opts.splatStrength) {
    this.pending.push({ x: x / this.cssW, y: 1 - y / this.cssH, r: radius, s: strength });
  }

  /**
   * Bias the whole flow in a direction, x/y in -1..1 (screen space, y down).
   * Feed device tilt here and the ink slides down the slope of the phone.
   */
  setGravity(x: number, y: number) {
    this.gravity.x = Math.max(-1, Math.min(1, x));
    this.gravity.y = Math.max(-1, Math.min(1, -y));
  }

  /**
   * Upload the mask: anything white in this canvas participates in the field
   * (see `variant`). Repaint and re-set whenever your layout changes.
   */
  setMask(source: HTMLCanvasElement) {
    if (this.destroyed) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
  }

  clearMask() {
    if (this.destroyed) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([0, 0, 0, 255]));
  }

  /**
   * Upload the hidden image the field reveals (with reveal: "halftone" or
   * "color"). Swap while the field is quiet (see idleMs) — a swap behind an
   * intact surface is invisible.
   */
  setImage(source: TexImageSource & { width: number; height: number }) {
    if (this.destroyed) return;
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, source);
    this.imgAspect = source.width / source.height || 1;
    this.hasImage = true;
  }

  /** Convenience: fetch + decode an image, then setImage. */
  async loadImage(url: string): Promise<void> {
    const im = new Image();
    im.crossOrigin = "anonymous";
    im.src = url;
    await im.decode();
    this.setImage(im);
  }

  /** ms since the last real pointer interaction (the walker doesn't count). */
  idleMs(): number {
    return performance.now() - this.lastPointerTs;
  }

  destroy() {
    this.destroyed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    for (const un of this.unbinders) un();
    const gl = this.gl;
    for (const r of [this.fboA, this.fboB]) if (r) gl.deleteFramebuffer(r);
    for (const t of [this.texA, this.texB, this.maskTex, this.imageTex]) if (t) gl.deleteTexture(t);
    gl.deleteProgram(this.simProg);
    gl.deleteProgram(this.renderProg);
  }

  // ---- internals ----

  private makeTex(): WebGLTexture {
    const gl = this.gl;
    const t = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  private allocSimTex(w: number, h: number): WebGLTexture {
    const gl = this.gl;
    const t = this.makeTex();
    gl.bindTexture(gl.TEXTURE_2D, t);
    if (this.halfFloat) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, w, h, 0, gl.RED, gl.HALF_FLOAT, null);
    } else {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, null);
    }
    return t;
  }

  private buildSim() {
    const gl = this.gl;
    for (const r of [this.fboA, this.fboB]) if (r) gl.deleteFramebuffer(r);
    for (const t of [this.texA, this.texB]) if (t) gl.deleteTexture(t);
    this.texA = this.allocSimTex(this.simW, this.simH);
    this.texB = this.allocSimTex(this.simW, this.simH);
    const mk = (tex: WebGLTexture) => {
      const f = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, f);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      return f;
    };
    this.fboA = mk(this.texA);
    this.fboB = mk(this.texB);
    if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE && this.halfFloat) {
      // half-float attachment refused — rebuild in R8
      this.halfFloat = false;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      this.buildSim();
      return;
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
  }

  private u(prog: WebGLProgram, name: string): WebGLUniformLocation | null {
    const key = `${prog === this.simProg ? "s" : "r"}:${name}`;
    if (!this.uni.has(key)) this.uni.set(key, this.gl.getUniformLocation(prog, name));
    return this.uni.get(key)!;
  }

  private variantIndex(v: FieldVariant): number {
    return v === "pass" ? 0 : v === "erode" ? 1 : 2;
  }

  private tick = (now: number) => {
    if (!this.running || this.destroyed) return;
    this.raf = requestAnimationFrame(this.tick);
    if (this.minFrameMs && now - this.lastFrame + 0.5 < this.minFrameMs) return;
    const gl = this.gl;
    const o = this.opts;
    const dt = Math.min(1 / 30, Math.max(1 / 240, (now - this.lastFrame) / 1000));
    this.lastFrame = now;
    const time = (now - this.t0) / 1000;

    // Autonomous walker
    const flow =
      o.autoFlow === "on" ||
      (o.autoFlow === "idle" && this.interacted && now - this.lastPointerTs > 2600);
    if (flow) {
      const t = time * 0.22 + 7.3;
      this.pending.push({
        x: Math.min(0.94, Math.max(0.06, 0.5 + 0.36 * Math.sin(t * 1.3 + Math.sin(t * 0.7) * 1.2) + this.gravity.x * 0.3)),
        y: Math.min(0.9, Math.max(0.08, 0.45 + 0.3 * Math.sin(t * 0.9 + Math.cos(t * 0.53) * 1.4) + this.gravity.y * 0.3)),
        r: o.splatRadius * 1.25,
        s: o.splatStrength * 0.16 * (dt * 60),
      });
    }

    // ---- sim pass (A -> B) ----
    const splats = this.pending.splice(0, MAX_SPLATS);
    for (let i = 0; i < splats.length; i++) {
      this.splatArr[i * 4] = splats[i].x;
      this.splatArr[i * 4 + 1] = splats[i].y;
      this.splatArr[i * 4 + 2] = splats[i].r;
      this.splatArr[i * 4 + 3] = splats[i].s;
    }
    gl.useProgram(this.simProg);
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.fboB);
    gl.viewport(0, 0, this.simW, this.simH);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texA);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.uniform1i(this.u(this.simProg, "uPrev"), 0);
    gl.uniform1i(this.u(this.simProg, "uMask"), 1);
    gl.uniform1f(this.u(this.simProg, "uAspect"), this.aspect);
    gl.uniform1f(this.u(this.simProg, "uTime"), time);
    gl.uniform1f(this.u(this.simProg, "uDecay"), o.decay);
    gl.uniform1f(this.u(this.simProg, "uFlowSpeed"), o.flowSpeed);
    gl.uniform1f(this.u(this.simProg, "uNoiseScale"), o.noiseScale);
    gl.uniform1f(this.u(this.simProg, "uDrift"), o.drift);
    gl.uniform1f(this.u(this.simProg, "uDt"), dt);
    gl.uniform2f(this.u(this.simProg, "uGravity"), this.gravity.x, this.gravity.y);
    gl.uniform1i(this.u(this.simProg, "uSplatCount"), splats.length);
    gl.uniform1i(this.u(this.simProg, "uVariant"), this.variantIndex(o.variant));
    gl.uniform4fv(this.u(this.simProg, "uSplats"), this.splatArr);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    // swap
    const t2 = this.texA;
    this.texA = this.texB;
    this.texB = t2;
    const f2 = this.fboA;
    this.fboA = this.fboB;
    this.fboB = f2;

    // ---- render pass ----
    gl.useProgram(this.renderProg);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.texA);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.maskTex);
    gl.uniform1i(this.u(this.renderProg, "uDensity"), 0);
    gl.uniform1i(this.u(this.renderProg, "uMask"), 1);
    gl.uniform2f(this.u(this.renderProg, "uRes"), this.canvas.width, this.canvas.height);
    gl.uniform1f(this.u(this.renderProg, "uCell"), Math.max(1, o.cell));
    gl.uniform1f(this.u(this.renderProg, "uShowMask"), o.debugMask ? 1 : 0);
    gl.uniform1i(this.u(this.renderProg, "uVariant"), this.variantIndex(o.variant));
    gl.uniform3f(this.u(this.renderProg, "uInk"), ...this.ink);
    gl.uniform3f(this.u(this.renderProg, "uPaper"), ...this.paper);
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, this.imageTex);
    gl.uniform1i(this.u(this.renderProg, "uImage"), 2);
    gl.uniform1f(this.u(this.renderProg, "uHasImage"), this.hasImage ? 1 : 0);
    gl.uniform1i(
      this.u(this.renderProg, "uReveal"),
      o.reveal === "halftone" ? 1 : o.reveal === "color" ? 2 : 0,
    );
    gl.uniform1f(this.u(this.renderProg, "uImgContrast"), o.imageContrast);
    const canvasAspect = this.canvas.width / Math.max(1, this.canvas.height);
    gl.uniform2f(
      this.u(this.renderProg, "uImgFit"),
      Math.min(1, canvasAspect / this.imgAspect),
      Math.min(1, this.imgAspect / canvasAspect),
    );
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
