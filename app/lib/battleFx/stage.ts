/**
 * The battle stage: a live canvas that draws the arena, the two code-built
 * fighters and every effect, frame by frame.
 *
 * Nothing here is an image file. The arena, the fighters and the particles are
 * all drawn from code each frame. Two offscreen 2D canvases hold the arena
 * (at half resolution, it is soft anyway) and the foreground, and the shader
 * pass in gl.ts composites them with bloom, heat shimmer and the dissolve.
 * Without WebGL the same two layers are stacked in plain 2D.
 *
 * The React arena drives it with a handful of calls (lunge, impact, dodge,
 * finish, reset) and keeps the numbers, health bars and timing itself.
 */
import { ARENAS, ELEMENT_COLOR, elementKey, type ArenaKind } from "./arena";
import type { Feel } from "./feel";
import { GlCompositor, type GlUniforms, type Rect } from "./gl";
import {
  AMBIENT_RATE, emitDissolve, emitImpact, emitMiss, lightningPath, spawnAmbient,
  ParticlePool, type Particle,
} from "./particles";
import { mulberry32, range, type Rng } from "./rng";
import { BONES, points, pose, type Pose, type Vec } from "./rig";

export type Side = "attacker" | "defender";

export type StageOptions = {
  attacker: { element?: string | null; hp: number };
  defender: { element?: string | null; hp: number };
  arena: ArenaKind;
  /** Draw one still frame and never animate. */
  still: boolean;
  seed?: number;
};

type FighterState = {
  side: Side;
  element: string;
  facing: 1 | -1;
  lunge: number;
  style: 0 | 1;
  recoil: number;
  dodge: number;
  ko: number;
  dissolve: number;
  /** Seconds since the knockout finished. */
  down: number;
  hp: number;
  hitFlash: number;
  heat: number;
  trail: Vec[];
  auraAcc: number;
  dissolveAcc: number;
  pose: Pose;
  /** Screen bounds of the last drawn frame, in canvas pixels. */
  box: [number, number, number, number];
};

type Bolt = { pts: number[]; x1: number; y1: number; x2: number; y2: number; life: number; max: number; regen: number; width: number; color: string };

const LUNGE_S = 0.32;
const KO_S = 0.8;
const DISSOLVE_S = 1.5;
const DODGE_S = 0.34;
const BODY = "#07060b";

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

function hexRgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
}

/** A soft round light, drawn once per color and reused as a sprite. */
const sprites = new Map<string, HTMLCanvasElement>();
function softSprite(color: string): HTMLCanvasElement {
  let s = sprites.get(color);
  if (s) return s;
  s = document.createElement("canvas");
  s.width = s.height = 64;
  const c = s.getContext("2d")!;
  const [r, g, b] = hexRgb(color).map((v) => Math.round(v * 255));
  const grad = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  grad.addColorStop(0, `rgba(${r},${g},${b},1)`);
  grad.addColorStop(0.35, `rgba(${r},${g},${b},0.45)`);
  grad.addColorStop(1, `rgba(${r},${g},${b},0)`);
  c.fillStyle = grad;
  c.fillRect(0, 0, 64, 64);
  sprites.set(color, s);
  return s;
}

export class BattleStage {
  private canvas!: HTMLCanvasElement;
  private gl: GlCompositor | null = null;
  private view: CanvasRenderingContext2D | null = null;
  private bgCanvas = document.createElement("canvas");
  private bg = this.bgCanvas.getContext("2d")!;
  private fgCanvas = document.createElement("canvas");
  private fg: CanvasRenderingContext2D;

  private w = 1;
  private h = 1;
  private dpr = 1;
  private maxDpr = 2;
  private bgScale = 0.5;

  private fx = new ParticlePool(460);
  private amb = new ParticlePool(170);
  private bolts: Bolt[] = [];
  private rng: Rng;
  private ambAcc = 0;

  private fighters: Record<Side, FighterState>;
  private simT = 0;
  private realT = 0;
  private last = 0;
  private freezeUntil = 0;
  private slowUntil = 0;
  private slowScale = 1;

  private trauma = 0;
  private zoom = 1;
  private zoomTarget = 1;
  private zoomHold = 0;
  private focus: Vec = { x: 0, y: 0 };
  private cam = { z: 1, fx: 0, fy: 0, sx: 0, sy: 0 };
  private flash = 0;
  private flashColor: [number, number, number] = [1, 1, 1];
  private aberration = 0;
  private skyFlash = 0;

  private horizon: number[] = [];
  private raf = 0;
  private running = false;
  private visible = true;
  private destroyed = false;
  private slowFrames = 0;
  private lowQuality = false;
  private ro: ResizeObserver | null = null;
  private io: IntersectionObserver | null = null;

  private constructor(private host: HTMLElement, private opts: StageOptions) {
    const fg = this.fgCanvas.getContext("2d");
    if (!fg) throw new Error("no 2d canvas");
    this.fg = fg;
    this.rng = mulberry32(opts.seed ?? (Math.random() * 2 ** 32) >>> 0);
    this.fighters = {
      attacker: this.makeFighter("attacker", opts.attacker.element, 1, opts.attacker.hp),
      defender: this.makeFighter("defender", opts.defender.element, -1, opts.defender.hp),
    };
    this.mountCanvas(true);
    this.resize();
    if (typeof ResizeObserver !== "undefined") {
      this.ro = new ResizeObserver(() => { this.resize(); if (this.opts.still) this.renderFrame(); });
      this.ro.observe(host);
    }
    if (typeof IntersectionObserver !== "undefined") {
      this.io = new IntersectionObserver((es) => { this.visible = es.some((e) => e.isIntersecting); this.updateLoop(); });
      this.io.observe(host);
    }
    document.addEventListener("visibilitychange", this.updateLoop);
    if (opts.still) this.renderFrame();
    else this.updateLoop();
  }

  /** Null when the browser can't draw on a canvas at all; the arena then shows its plain fallback. */
  static create(host: HTMLElement, opts: StageOptions): BattleStage | null {
    try {
      return new BattleStage(host, opts);
    } catch {
      return null;
    }
  }

  /** Whether the shader pass is running, for the fallback label and tests by hand. */
  get usingWebGL() {
    return !!this.gl;
  }

  private makeFighter(side: Side, element: string | null | undefined, facing: 1 | -1, hp: number): FighterState {
    const f: FighterState = {
      side, element: elementKey(element), facing, lunge: -1, style: 0, recoil: 0, dodge: -1, ko: -1,
      dissolve: 0, down: 0, hp: clamp01(hp), hitFlash: 0, heat: 0, trail: [], auraAcc: 0, dissolveAcc: 0,
      pose: null as unknown as Pose, box: [0, 0, 0, 0],
    };
    f.pose = this.poseOf(f);
    return f;
  }

  private mountCanvas(tryGl: boolean) {
    this.canvas?.remove();
    const c = document.createElement("canvas");
    c.className = "absolute inset-0 w-full h-full block";
    c.setAttribute("aria-hidden", "true");
    this.host.insertBefore(c, this.host.firstChild);
    this.canvas = c;
    this.gl = tryGl ? GlCompositor.create(c) : null;
    this.view = this.gl ? null : c.getContext("2d");
    if (!this.gl && !this.view) throw new Error("no canvas");
    if (this.w > 1) this.resize();
  }

  private resize() {
    const rect = this.host.getBoundingClientRect();
    this.w = Math.max(1, Math.round(rect.width));
    this.h = Math.max(1, Math.round(rect.height));
    const dpr = Math.min(this.lowQuality ? 1 : this.maxDpr, typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1);
    this.dpr = dpr;
    this.canvas.width = this.fgCanvas.width = Math.round(this.w * dpr);
    this.canvas.height = this.fgCanvas.height = Math.round(this.h * dpr);
    this.bgCanvas.width = Math.max(1, Math.round(this.w * dpr * this.bgScale));
    this.bgCanvas.height = Math.max(1, Math.round(this.h * dpr * this.bgScale));
    this.buildHorizon();
  }

  // ---------------------------------------------------------------- layout

  private get ground() { return this.h * 0.86; }
  private get size() { return Math.min(this.h * 0.6, this.w * 0.26); }
  private home(s: Side) { return this.w * (s === "attacker" ? 0.27 : 0.73); }

  private poseOf(f: FighterState): Pose {
    const dodge = f.dodge >= 0 ? Math.sin(Math.PI * clamp01(f.dodge)) : 0;
    return pose({ t: this.simT + (f.side === "defender" ? 0.9 : 0), lunge: f.lunge, style: f.style, recoil: f.recoil, dodge, ko: f.ko, hp: f.hp });
  }

  /** Where a fighter stands this frame, with the lunge carrying them toward the other. */
  private rootX(f: FighterState) {
    const gap = Math.abs(this.home("defender") - this.home("attacker")) - this.size * 0.82;
    return this.home(f.side) + f.facing * f.pose.advance * Math.max(0, gap);
  }

  private toScreen(f: FighterState, v: Vec): Vec {
    return { x: this.rootX(f) + f.facing * v.x * this.size, y: this.ground - v.y * this.size };
  }

  private chest(f: FighterState): Vec {
    const p = f.pose;
    return this.toScreen(f, { x: (p.hip.x + p.chest.x) / 2, y: (p.hip.y + p.chest.y) / 2 });
  }

  // ---------------------------------------------------------------- commands

  /** The striker starts their swing. The blow lands with impact() or misses with dodge(). */
  lunge(side: Side, style: 0 | 1) {
    const f = this.fighters[side];
    f.lunge = 0;
    f.style = style;
    f.trail = [];
  }

  impact(e: { by: Side; target: Side; element?: string | null; advantage: boolean; lethal: boolean; feel: Feel; hpAfter: number }) {
    if (this.opts.still) return;
    const striker = this.fighters[e.by];
    const target = this.fighters[e.target];
    target.hp = clamp01(e.hpAfter);
    target.recoil = e.advantage || e.lethal ? 1.3 : 1;
    target.hitFlash = 1;
    const at = this.chest(target);
    const dir = striker.facing;
    emitImpact(this.fx, this.rng, { x: at.x, y: at.y, dir, element: e.element, strong: e.advantage || e.lethal, scale: this.size });

    const el = elementKey(e.element);
    if (el === "fire") target.heat = 1;
    if (el === "energy") {
      const from = this.toScreen(striker, striker.pose.tip);
      this.addBolt(from.x, from.y, at.x, at.y, 0.32, 2.2, "#ffe14d");
      this.addBolt(from.x, from.y - this.size * 0.1, at.x, at.y + this.size * 0.08, 0.26, 1.4, "#fffbe0");
      for (let i = 0; i < 3; i++) {
        const a = range(this.rng, 0, Math.PI * 2);
        const d = this.size * range(this.rng, 0.25, 0.45);
        this.addBolt(at.x, at.y, at.x + Math.cos(a) * d, at.y + Math.sin(a) * d, 0.2, 1, "#ffe14d");
      }
    }

    const now = this.realT;
    const f = e.feel;
    this.freezeUntil = now + f.hitStopMs / 1000;
    this.trauma = Math.min(1, this.trauma + f.trauma);
    if (f.zoom > 1) {
      this.zoomTarget = f.zoom;
      this.zoomHold = f.hitStopMs / 1000 + (f.slowMo ? f.slowMo.ms / 1000 : 0.3);
      this.focus = at;
    }
    if (f.flash > 0) {
      this.flash = Math.max(this.flash, f.flash);
      this.flashColor = el === "darkness" ? [0.08, 0, 0.16] : (ELEMENT_COLOR[el].rgb.map((c) => 0.6 + c * 0.4) as [number, number, number]);
    }
    if (e.advantage || e.lethal) this.aberration = 1;
    if (f.slowMo) {
      this.slowScale = f.slowMo.scale;
      this.slowUntil = this.freezeUntil + f.slowMo.ms / 1000;
    }
    if (e.lethal) target.ko = 0;
  }

  /** The target steps back from a swing that misses. */
  dodge(side: Side, by: Side) {
    if (this.opts.still) return;
    const f = this.fighters[side];
    f.dodge = 0;
    const at = this.chest(f);
    emitMiss(this.fx, this.rng, at.x, at.y, this.fighters[by].facing, this.size);
    this.trauma = Math.min(1, this.trauma + 0.08);
  }

  /** Jump straight to the end: used by tap to skip and reduced motion. */
  finish(final: { attackerHp: number; defenderHp: number; attackerKilled: boolean; defenderKilled: boolean }) {
    this.fx.clear();
    this.bolts = [];
    this.freezeUntil = this.slowUntil = 0;
    this.trauma = this.flash = this.aberration = 0;
    this.zoom = this.zoomTarget = 1;
    for (const [side, hp, killed] of [["attacker", final.attackerHp, final.attackerKilled], ["defender", final.defenderHp, final.defenderKilled]] as const) {
      const f = this.fighters[side];
      Object.assign(f, { lunge: -1, recoil: 0, dodge: -1, hitFlash: 0, heat: 0, trail: [], hp: clamp01(hp) });
      if (killed) Object.assign(f, { ko: 1, dissolve: 1, down: 10 });
      f.pose = this.poseOf(f);
    }
    if (this.opts.still) this.renderFrame();
  }

  /** Back to the start, for Replay. */
  reset(attackerHp: number, defenderHp: number) {
    this.fx.clear();
    this.bolts = [];
    this.freezeUntil = this.slowUntil = 0;
    this.trauma = this.flash = this.aberration = 0;
    this.zoom = this.zoomTarget = 1;
    for (const [side, hp] of [["attacker", attackerHp], ["defender", defenderHp]] as const) {
      const f = this.fighters[side];
      Object.assign(f, { lunge: -1, recoil: 0, dodge: -1, ko: -1, dissolve: 0, down: 0, hitFlash: 0, heat: 0, trail: [], hp: clamp01(hp) });
      f.pose = this.poseOf(f);
    }
    if (this.opts.still) this.renderFrame();
  }

  destroy() {
    this.destroyed = true;
    this.running = false;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.io?.disconnect();
    document.removeEventListener("visibilitychange", this.updateLoop);
    this.gl?.destroy();
    this.canvas.remove();
  }

  private addBolt(x1: number, y1: number, x2: number, y2: number, max: number, width: number, color: string) {
    this.bolts.push({ pts: lightningPath(x1, y1, x2, y2, this.rng), x1, y1, x2, y2, life: 0, max, regen: 0, width, color });
  }

  // ---------------------------------------------------------------- loop

  private updateLoop = () => {
    const want = !this.destroyed && !this.opts.still && this.visible && document.visibilityState !== "hidden";
    if (want && !this.running) {
      this.running = true;
      this.last = performance.now();
      this.raf = requestAnimationFrame(this.frame);
    } else if (!want && this.running) {
      this.running = false;
      cancelAnimationFrame(this.raf);
    }
  };

  private frame = (now: number) => {
    if (!this.running) return;
    const realDt = Math.min(0.05, Math.max(0, (now - this.last) / 1000));
    this.last = now;
    this.realT += realDt;
    this.adaptQuality(realDt);
    const rt = this.realT;
    const scale = rt < this.freezeUntil ? 0 : rt < this.slowUntil ? this.slowScale : 1;
    this.update(realDt * scale, realDt);
    this.renderFrame();
    this.raf = requestAnimationFrame(this.frame);
  };

  /** A phone that can't keep up drops to 1x pixels and fewer particles, once. */
  private adaptQuality(realDt: number) {
    if (this.lowQuality) return;
    this.slowFrames = realDt > 0.03 ? this.slowFrames + 1 : Math.max(0, this.slowFrames - 2);
    if (this.slowFrames > 45) {
      this.lowQuality = true;
      this.fx.density = 0.6;
      this.resize();
    }
  }

  private update(dt: number, realDt: number) {
    this.simT += dt;
    for (const f of Object.values(this.fighters)) {
      if (f.lunge >= 0) {
        f.lunge += dt / LUNGE_S;
        if (f.lunge >= 1) { f.lunge = -1; f.trail = []; }
      }
      if (f.dodge >= 0) {
        f.dodge += dt / DODGE_S;
        if (f.dodge >= 1) f.dodge = -1;
      }
      f.recoil *= Math.exp(-dt * 7);
      f.hitFlash = Math.max(0, f.hitFlash - dt * 6);
      f.heat = Math.max(0, f.heat - dt * 0.9);
      if (f.ko >= 0 && f.ko < 1) f.ko = Math.min(1, f.ko + dt / KO_S);
      if (f.ko >= 1) {
        f.down += dt;
        if (f.down > 0.15 && f.dissolve < 1) {
          f.dissolve = Math.min(1, f.dissolve + dt / DISSOLVE_S);
          f.dissolveAcc += dt * 60 * this.fx.density;
          const [x0, y0, x1, y1] = f.box;
          while (f.dissolveAcc >= 1) {
            f.dissolveAcc -= 1;
            emitDissolve(this.fx, this.rng, x0, y0, x1 - x0, y1 - y0, f.element, this.size);
          }
        }
      }
      f.pose = this.poseOf(f);
      this.emitAura(f, dt);
      if (f.pose.swinging) {
        f.trail.push(this.toScreen(f, f.pose.tip));
        if (f.trail.length > 7) f.trail.shift();
      } else if (f.trail.length) {
        f.trail.shift();
      }
    }

    this.fx.step(dt);
    this.amb.step(dt);
    this.ambAcc += dt * AMBIENT_RATE[this.opts.arena] * (this.lowQuality ? 0.6 : 1);
    while (this.ambAcc >= 1) { this.ambAcc -= 1; spawnAmbient(this.amb, this.rng, this.opts.arena, this.w, this.h); }

    for (const b of this.bolts) {
      b.life += dt;
      b.regen -= dt;
      if (b.regen <= 0) { b.regen = 0.05; b.pts = lightningPath(b.x1, b.y1, b.x2, b.y2, this.rng); }
    }
    this.bolts = this.bolts.filter((b) => b.life < b.max);

    if (this.opts.arena === "storm") {
      if (this.rng() < dt * 0.18) this.skyFlash = 1;
      this.skyFlash = Math.max(0, this.skyFlash - dt * 3.5);
    }

    // The camera answers in real time, so it still shakes while a hit-stop holds the frame.
    this.trauma = Math.max(0, this.trauma - realDt * 1.5);
    this.flash = Math.max(0, this.flash - realDt * 3.2);
    this.aberration = Math.max(0, this.aberration - realDt * 3);
    this.zoomHold -= realDt;
    if (this.zoomHold <= 0) this.zoomTarget = 1;
    this.zoom += (this.zoomTarget - this.zoom) * Math.min(1, realDt * (this.zoomTarget > this.zoom ? 18 : 5));
  }

  /** The glow each fighter gives off, by element. */
  private emitAura(f: FighterState, dt: number) {
    if (f.dissolve > 0.3 || dt <= 0) return;
    f.auraAcc += dt * 7 * this.fx.density;
    if (f.auraAcc < 1) return;
    f.auraAcc -= 1;
    const p = f.pose;
    const k = this.size / 100;
    const at = this.toScreen(f, { x: p.hip.x + range(this.rng, -0.12, 0.12), y: range(this.rng, 0.1, p.head.y) });
    const c = ELEMENT_COLOR[f.element];
    const r = this.rng;
    switch (f.element) {
      case "fire":
        this.fx.spawn({ kind: "glow", x: at.x, y: at.y, vx: range(r, -10, 10) * k, vy: range(r, -60, -30) * k, drag: 1, max: range(r, 0.4, 0.8), size: range(r, 4, 8) * k, size1: 0.5 * k, color: "#ff8a2a", alpha: 0.7 });
        break;
      case "energy":
        this.fx.spawn({ kind: "spark", x: at.x, y: at.y, vx: range(r, -120, 120) * k, vy: range(r, -120, 120) * k, drag: 8, max: 0.12, size: 1 * k, color: "#ffe14d" });
        break;
      case "darkness":
        this.fx.spawn({ kind: "smoke", x: at.x, y: at.y, vx: range(r, -8, 8) * k, vy: range(r, -30, -10) * k, drag: 1, max: range(r, 0.8, 1.3), size: 6 * k, size1: 16 * k, color: "#12001f", alpha: 0.5 });
        break;
      case "ice":
      case "water":
        this.fx.spawn({ kind: "glow", x: at.x, y: at.y, vx: range(r, -6, 6) * k, vy: range(r, 4, 16) * k, drag: 1, max: range(r, 0.6, 1), size: range(r, 1.5, 3) * k, size1: 0, color: c.core, alpha: 0.8 });
        break;
      default:
        this.fx.spawn({ kind: "glow", x: at.x, y: at.y, vx: range(r, -6, 6) * k, vy: range(r, -30, -10) * k, drag: 1, max: range(r, 0.5, 0.9), size: range(r, 1.5, 3) * k, size1: 0, color: c.glow, alpha: 0.7 });
    }
  }

  // ---------------------------------------------------------------- drawing

  private buildHorizon() {
    const r = mulberry32(this.opts.arena.length * 7919 + 17);
    const look = ARENAS[this.opts.arena];
    const pts: number[] = [];
    const base = this.h * 0.7;
    const steps = 14;
    for (let i = 0; i <= steps; i++) {
      const x = (i / steps) * (this.w + 80) - 40;
      const y = base - (range(r, 0.15, 1) * look.rough + 0.1) * this.h * 0.18;
      pts.push(x, y);
    }
    this.horizon = pts;
  }

  private renderFrame() {
    if (this.gl?.lost) {
      // Lost the GPU context (a phone under memory pressure): carry on in plain 2D.
      this.gl = null;
      try { this.mountCanvas(false); } catch { this.destroy(); return; }
    }
    this.computeCamera();
    this.drawBackground();
    if (this.gl) {
      this.drawForeground(this.fg, true);
      this.gl.render(this.bgCanvas, this.fgCanvas, this.uniforms());
    } else if (this.view) {
      const v = this.view;
      v.setTransform(1, 0, 0, 1, 0, 0);
      v.globalCompositeOperation = "source-over";
      v.globalAlpha = 1;
      v.drawImage(this.bgCanvas, 0, 0, this.canvas.width, this.canvas.height);
      this.drawForeground(v, false);
      this.drawOverlay2d(v);
    }
  }

  private computeCamera() {
    const t = this.realT;
    const s = this.trauma * this.trauma * Math.max(6, this.size * 0.12);
    this.cam = {
      z: this.zoom,
      fx: this.focus.x || this.w / 2,
      fy: this.focus.y || this.h / 2,
      sx: s * (Math.sin(t * 47.3) * 0.6 + Math.sin(t * 91.7) * 0.4),
      sy: s * (Math.sin(t * 53.1 + 1.3) * 0.6 + Math.sin(t * 83.9 + 0.7) * 0.4),
    };
  }

  private applyCamera(ctx: CanvasRenderingContext2D, scale: number, amount: number) {
    const z = 1 + (this.cam.z - 1) * amount;
    const { fx, fy } = this.cam;
    const sx = this.cam.sx * amount;
    const sy = this.cam.sy * amount;
    ctx.setTransform(scale * z, 0, 0, scale * z, scale * (fx - fx * z + sx), scale * (fy - fy * z + sy));
  }

  private screenRect(x0: number, y0: number, x1: number, y1: number): Rect {
    const { z, fx, fy, sx, sy } = this.cam;
    const tx = (x: number) => ((x - fx) * z + fx + sx) / this.w;
    const ty = (y: number) => ((y - fy) * z + fy + sy) / this.h;
    return [tx(x0), ty(y0), tx(x1), ty(y1)];
  }

  private drawBackground() {
    const ctx = this.bg;
    const look = ARENAS[this.opts.arena];
    const s = this.dpr * this.bgScale;
    const w = this.w;
    const h = this.h;
    const t = this.simT;
    this.applyCamera(ctx, s, 0.5);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;

    const sky = ctx.createLinearGradient(0, 0, 0, h * 0.75);
    sky.addColorStop(0, look.sky[0]);
    sky.addColorStop(1, look.sky[1]);
    ctx.fillStyle = sky;
    ctx.fillRect(-40, -40, w + 80, h + 80);

    ctx.globalCompositeOperation = "lighter";
    switch (this.opts.arena) {
      case "radiant":
        // Slow beams of light from above.
        for (let i = 0; i < 3; i++) {
          const x = w * (0.2 + i * 0.3) + Math.sin(t * 0.3 + i * 2) * w * 0.05;
          ctx.globalAlpha = 0.07 + 0.03 * Math.sin(t * 0.8 + i);
          ctx.fillStyle = "#fff2a8";
          ctx.beginPath();
          ctx.moveTo(x - w * 0.03, -10);
          ctx.lineTo(x + w * 0.03, -10);
          ctx.lineTo(x + w * 0.14, h);
          ctx.lineTo(x - w * 0.05, h);
          ctx.fill();
        }
        break;
      case "frost": {
        // An aurora ribbon.
        ctx.lineWidth = h * 0.06;
        ctx.strokeStyle = "#5fffd0";
        ctx.globalAlpha = 0.12;
        ctx.beginPath();
        for (let x = -20; x <= w + 20; x += 12) {
          const y = h * 0.18 + Math.sin(x * 0.012 + t * 0.5) * h * 0.05 + Math.sin(x * 0.031 - t * 0.3) * h * 0.02;
          if (x === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        }
        ctx.stroke();
        break;
      }
      case "ember": {
        // Lava glow at the horizon.
        const g = ctx.createLinearGradient(0, h * 0.5, 0, h * 0.72);
        g.addColorStop(0, "rgba(255,80,20,0)");
        g.addColorStop(1, "rgba(255,80,20,0.35)");
        ctx.globalAlpha = 0.8 + 0.2 * Math.sin(t * 1.7);
        ctx.fillStyle = g;
        ctx.fillRect(-40, h * 0.5, w + 80, h * 0.25);
        break;
      }
      case "storm":
        if (this.skyFlash > 0) {
          ctx.globalAlpha = this.skyFlash * 0.5;
          ctx.fillStyle = "#c9c2ff";
          ctx.fillRect(-40, -40, w + 80, h * 0.8);
        }
        break;
    }

    // The horizon: mountains, ruins or dunes, by how rough the arena is.
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    ctx.fillStyle = look.horizon;
    ctx.beginPath();
    ctx.moveTo(-40, h);
    for (let i = 0; i < this.horizon.length; i += 2) ctx.lineTo(this.horizon[i], this.horizon[i + 1]);
    ctx.lineTo(w + 40, h);
    ctx.fill();

    // Drifting fog banks.
    const fog = softSprite(look.fog);
    ctx.globalCompositeOperation = "lighter";
    for (let i = 0; i < 4; i++) {
      const fw = w * 0.9;
      const speed = 6 + i * 4;
      const x = ((i * 0.37 * (w + fw) + t * speed) % (w + fw)) - fw;
      const y = h * (0.52 + i * 0.08);
      ctx.globalAlpha = look.fogAlpha * (0.7 + 0.3 * Math.sin(t * 0.4 + i));
      ctx.drawImage(fog, x, y - h * 0.12, fw, h * 0.26);
    }

    // The ground, with a faint line of light along its edge.
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
    const g = this.ground;
    const gr = ctx.createLinearGradient(0, g, 0, h);
    gr.addColorStop(0, look.ground[0]);
    gr.addColorStop(1, look.ground[1]);
    ctx.fillStyle = gr;
    ctx.fillRect(-40, g, w + 80, h - g + 40);
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = 0.35;
    ctx.fillStyle = look.fog;
    ctx.fillRect(-40, g, w + 80, 1);

    this.drawParticles(ctx, this.amb.items);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  private drawForeground(ctx: CanvasRenderingContext2D, clear: boolean) {
    if (clear) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.fgCanvas.width, this.fgCanvas.height);
    }
    this.applyCamera(ctx, this.dpr, 1);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;

    for (const f of Object.values(this.fighters)) this.drawShadow(ctx, f);
    for (const f of Object.values(this.fighters)) this.drawAura(ctx, f);
    for (const f of Object.values(this.fighters)) this.drawFighter(ctx, f, !clear);
    for (const f of Object.values(this.fighters)) this.drawTrail(ctx, f);
    this.drawParticles(ctx, this.fx.items);
    this.drawBolts(ctx);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  private drawShadow(ctx: CanvasRenderingContext2D, f: FighterState) {
    const x = this.rootX(f) + f.facing * f.pose.hip.x * this.size;
    const spread = f.ko >= 0 ? 0.55 : 0.3;
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.5 * (1 - f.dissolve * 0.7);
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.ellipse(x - f.facing * (f.ko >= 0 ? this.size * 0.3 * f.ko : 0), this.ground + 2, this.size * spread, this.size * 0.05, 0, 0, Math.PI * 2);
    ctx.fill();
    if (f.dissolve >= 1) {
      // What's left once the dissolve finishes: a smouldering scorch in their color.
      const c = ELEMENT_COLOR[f.element];
      ctx.globalCompositeOperation = "lighter";
      ctx.globalAlpha = 0.35 + 0.15 * Math.sin(this.simT * 4);
      const spr = softSprite(c.glow);
      ctx.drawImage(spr, x - this.size * 0.9, this.ground - this.size * 0.08, this.size * 0.9, this.size * 0.16);
    }
  }

  private drawAura(ctx: CanvasRenderingContext2D, f: FighterState) {
    if (f.dissolve >= 1) return;
    const c = ELEMENT_COLOR[f.element];
    const at = this.chest(f);
    const pulse = 0.22 + 0.08 * Math.sin(this.simT * 3 + (f.side === "defender" ? 1.4 : 0)) + f.hitFlash * 0.25;
    const r = this.size * (0.75 + 0.05 * Math.sin(this.simT * 2));
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = pulse * (1 - f.dissolve);
    ctx.drawImage(softSprite(c.glow), at.x - r, at.y - r * 1.15, r * 2, r * 2.3);
  }

  private drawFighter(ctx: CanvasRenderingContext2D, f: FighterState, fallback: boolean) {
    // Without the shader the dissolve becomes a fade and a sink into the ground.
    const alpha = fallback ? 1 - f.dissolve : 1;
    if (alpha <= 0.01 || (!fallback && f.dissolve >= 1)) { f.box = [0, 0, 0, 0]; return; }
    const H = this.size;
    const p = f.pose;
    const sink = fallback ? f.dissolve * H * 0.08 : 0;
    const S = (v: Vec) => { const s = this.toScreen(f, v); return { x: s.x, y: s.y + sink }; };
    const c = ELEMENT_COLOR[f.element];
    const rim = f.hitFlash > 0.4 ? "#ffffff" : c.glow;

    const segs: [Vec, Vec, number][] = [
      [p.shoulder, p.elbows[1], 0.06], [p.elbows[1], p.hands[1], 0.05],
      [p.hip, p.knees[1], 0.08], [p.knees[1], p.feet[1], 0.065],
      [p.hip, p.chest, 0.15], [p.chest, p.neck, 0.055],
      [p.hip, p.knees[0], 0.08], [p.knees[0], p.feet[0], 0.065],
      [p.shoulder, p.elbows[0], 0.06], [p.elbows[0], p.hands[0], 0.05],
    ];
    const head = S(p.head);
    const neck = S(p.neck);
    const upLen = Math.hypot(head.x - neck.x, head.y - neck.y) || 1;
    const up = { x: (head.x - neck.x) / upLen, y: (head.y - neck.y) / upLen };
    // "Forward" across the head, the way the fighter faces.
    const fwd = { x: -up.y * f.facing, y: up.x * f.facing };
    const crest = crestFor(f.element).map((poly) => poly.map(([u, v]) => ({ x: head.x + (up.x * u + fwd.x * v) * H, y: head.y + (up.y * u + fwd.y * v) * H })));

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalCompositeOperation = "source-over";
    // Two passes: a glowing rim in the element's color, then the dark body over it.
    for (const pass of [0, 1] as const) {
      const extra = pass === 0 ? 0.035 * H : 0;
      ctx.globalAlpha = alpha * (pass === 0 ? 0.9 : 1);
      ctx.strokeStyle = ctx.fillStyle = pass === 0 ? rim : BODY;
      for (const [a, b, wdt] of segs) {
        const A = S(a), B = S(b);
        ctx.lineWidth = wdt * H + extra;
        ctx.beginPath();
        ctx.moveTo(A.x, A.y);
        ctx.lineTo(B.x, B.y);
        ctx.stroke();
      }
      ctx.beginPath();
      ctx.arc(head.x, head.y, BONES.head * H + extra / 2, 0, Math.PI * 2);
      ctx.fill();
      for (const poly of crest) {
        ctx.beginPath();
        poly.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
        ctx.closePath();
        if (pass === 0) { ctx.lineWidth = extra; ctx.stroke(); }
        ctx.fillStyle = pass === 0 ? rim : c.glow;
        ctx.fill();
      }
    }

    // The weapon: a rim-lit blade.
    const hand = S(p.hands[0]);
    const tip = S(p.tip);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = rim;
    ctx.lineWidth = 0.045 * H;
    ctx.beginPath(); ctx.moveTo(hand.x, hand.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();
    ctx.strokeStyle = "#e9edf5";
    ctx.lineWidth = 0.018 * H;
    ctx.beginPath(); ctx.moveTo(hand.x, hand.y); ctx.lineTo(tip.x, tip.y); ctx.stroke();

    // Eyes and the emblem on the chest glow.
    ctx.globalCompositeOperation = "lighter";
    const eye = { x: head.x + fwd.x * 0.045 * H + up.x * 0.01 * H, y: head.y + fwd.y * 0.045 * H + up.y * 0.01 * H };
    ctx.fillStyle = c.core;
    ctx.globalAlpha = alpha * (f.ko >= 0.4 ? 0.2 : 1);
    ctx.beginPath(); ctx.arc(eye.x, eye.y, 0.016 * H, 0, Math.PI * 2); ctx.fill();
    const em = S({ x: p.hip.x + (p.chest.x - p.hip.x) * 0.62, y: p.hip.y + (p.chest.y - p.hip.y) * 0.62 });
    const e = 0.03 * H;
    ctx.globalAlpha = alpha * (0.7 + 0.3 * Math.sin(this.simT * 4));
    ctx.fillStyle = c.glow;
    ctx.beginPath();
    ctx.moveTo(em.x, em.y - e); ctx.lineTo(em.x + e * 0.7, em.y); ctx.lineTo(em.x, em.y + e); ctx.lineTo(em.x - e * 0.7, em.y);
    ctx.closePath(); ctx.fill();
    if (f.hitFlash > 0) {
      ctx.globalAlpha = f.hitFlash * 0.5 * alpha;
      ctx.drawImage(softSprite("#ffffff"), em.x - H * 0.35, em.y - H * 0.45, H * 0.7, H * 0.9);
    }

    // Bounds for the shader's dissolve and shimmer.
    const pts = points(p).map(S);
    const pad = H * 0.12;
    f.box = [
      Math.min(...pts.map((q) => q.x)) - pad, Math.min(...pts.map((q) => q.y), head.y - BONES.head * H) - pad * 1.6,
      Math.max(...pts.map((q) => q.x)) + pad, Math.max(...pts.map((q) => q.y)) + pad * 0.5,
    ];
  }

  private drawTrail(ctx: CanvasRenderingContext2D, f: FighterState) {
    const t = f.trail;
    if (t.length < 2) return;
    const c = ELEMENT_COLOR[f.element];
    ctx.globalCompositeOperation = "lighter";
    ctx.lineCap = "round";
    for (let i = 1; i < t.length; i++) {
      const k = i / t.length;
      ctx.globalAlpha = k * 0.8;
      ctx.strokeStyle = i === t.length - 1 ? c.core : c.glow;
      ctx.lineWidth = this.size * 0.05 * k;
      ctx.beginPath();
      ctx.moveTo(t[i - 1].x, t[i - 1].y);
      ctx.lineTo(t[i].x, t[i].y);
      ctx.stroke();
    }
  }

  private drawParticles(ctx: CanvasRenderingContext2D, items: Particle[]) {
    // Solid pieces first, then everything that adds light.
    ctx.globalCompositeOperation = "source-over";
    for (const p of items) {
      if (!p.alive) continue;
      const k = p.life / p.max;
      const fade = (1 - k) * (p.fadeIn ? clamp01(k * 5) : 1) * p.alpha;
      switch (p.kind) {
        case "smoke": {
          const s = p.size + (p.size1 - p.size) * k;
          ctx.globalAlpha = fade;
          ctx.drawImage(softSprite(p.color), p.x - s, p.y - s, s * 2, s * 2);
          break;
        }
        case "shard":
        case "rock": {
          const s = p.size + (p.size1 ? (p.size1 - p.size) * k : 0);
          ctx.globalAlpha = Math.min(1, fade * 1.4);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          const c = Math.cos(p.rot), sn = Math.sin(p.rot);
          const verts = p.kind === "shard" ? [[0, -1.6], [0.6, 0.8], [-0.6, 0.8]] : [[-1, -0.7], [0.9, -0.9], [1, 0.6], [-0.7, 1]];
          verts.forEach(([x, y], i) => {
            const X = p.x + (x * c - y * sn) * s;
            const Y = p.y + (x * sn + y * c) * s;
            if (i) ctx.lineTo(X, Y); else ctx.moveTo(X, Y);
          });
          ctx.closePath();
          ctx.fill();
          break;
        }
        case "drop":
        case "rain": {
          const v = Math.hypot(p.vx, p.vy) || 1;
          const len = p.kind === "rain" ? p.size : Math.max(p.size * 1.5, v * 0.018);
          ctx.globalAlpha = fade;
          ctx.strokeStyle = p.color;
          ctx.lineCap = "round";
          ctx.lineWidth = p.kind === "rain" ? 1 : p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - (p.vx / v) * len, p.y - (p.vy / v) * len);
          ctx.stroke();
          break;
        }
      }
    }
    ctx.globalCompositeOperation = "lighter";
    for (const p of items) {
      if (!p.alive) continue;
      const k = p.life / p.max;
      const fade = (1 - k) * (p.fadeIn ? clamp01(k * 5) : 1) * p.alpha;
      switch (p.kind) {
        case "glow": {
          const s = Math.max(0.3, p.size + (p.size1 - p.size) * k);
          ctx.globalAlpha = fade;
          ctx.drawImage(softSprite(p.color), p.x - s, p.y - s, s * 2, s * 2);
          break;
        }
        case "spark": {
          ctx.globalAlpha = fade;
          ctx.strokeStyle = p.color;
          ctx.lineCap = "round";
          ctx.lineWidth = p.size;
          ctx.beginPath();
          ctx.moveTo(p.x, p.y);
          ctx.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
          ctx.stroke();
          break;
        }
        case "ring": {
          const e = 1 - (1 - k) * (1 - k);
          ctx.globalAlpha = fade;
          ctx.strokeStyle = p.color;
          ctx.lineWidth = 0.5 + 3.5 * (1 - k);
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size + (p.size1 - p.size) * e, 0, Math.PI * 2);
          ctx.stroke();
          break;
        }
      }
    }
  }

  private drawBolts(ctx: CanvasRenderingContext2D) {
    if (!this.bolts.length) return;
    ctx.globalCompositeOperation = "lighter";
    ctx.lineJoin = "round";
    for (const b of this.bolts) {
      const fade = 1 - b.life / b.max;
      for (const [wm, color, a] of [[4, b.color, 0.3], [1, "#ffffff", 1]] as const) {
        ctx.globalAlpha = fade * a;
        ctx.strokeStyle = color;
        ctx.lineWidth = b.width * wm;
        ctx.beginPath();
        for (let i = 0; i < b.pts.length; i += 2) {
          if (i) ctx.lineTo(b.pts[i], b.pts[i + 1]); else ctx.moveTo(b.pts[i], b.pts[i + 1]);
        }
        ctx.stroke();
      }
    }
  }

  private drawOverlay2d(ctx: CanvasRenderingContext2D) {
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    if (this.flash > 0) {
      const [r, g, b] = this.flashColor.map((v) => Math.round(v * 255));
      ctx.globalCompositeOperation = "source-over";
      ctx.globalAlpha = this.flash;
      ctx.fillStyle = `rgb(${r},${g},${b})`;
      ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    }
    ctx.globalAlpha = 1;
    const W = this.canvas.width, Hh = this.canvas.height;
    const v = ctx.createRadialGradient(W / 2, Hh / 2, Math.min(W, Hh) * 0.35, W / 2, Hh / 2, Math.max(W, Hh) * 0.75);
    v.addColorStop(0, "rgba(0,0,0,0)");
    v.addColorStop(1, "rgba(0,0,0,0.55)");
    ctx.fillStyle = v;
    ctx.fillRect(0, 0, W, Hh);
  }

  private uniforms(): GlUniforms {
    const shim = (f: FighterState): [Rect, number] => {
      const amt = (f.element === "fire" ? 0.55 : 0) + f.heat;
      const [x0, y0, x1, y1] = f.box;
      if (amt <= 0 || x1 <= x0) return [[0, 0, 0, 0], 0];
      // The air above and around them wavers.
      return [this.screenRect(x0, y0 - this.size * 0.35, x1, y1), Math.min(1.4, amt)];
    };
    const [r0, a0] = shim(this.fighters.attacker);
    const [r1, a1] = shim(this.fighters.defender);
    const dying = [this.fighters.attacker, this.fighters.defender].find((f) => f.dissolve > 0 && f.dissolve < 1);
    const dyingBox = dying?.box ?? [0, 0, 0, 0];
    return {
      time: this.simT,
      shimmer: [r0, r1],
      shimmerAmt: [a0, a1],
      dissolveRect: dying ? this.screenRect(dyingBox[0], dyingBox[1], dyingBox[2], dyingBox[3]) : [0, 0, 0, 0],
      dissolve: dying?.dissolve ?? 0,
      dissolveColor: dying ? ELEMENT_COLOR[dying.element].rgb : [1, 1, 1],
      flash: this.flash,
      flashColor: this.flashColor,
      aberration: this.aberration * 0.012,
      bloom: 1.1,
    };
  }
}

/** The shape on each fighter's head, in (up, forward) fighter units from the head's center. */
function crestFor(el: string): [number, number][][] {
  switch (el) {
    case "fire": // a tuft of flame swept back
      return [[[0.06, 0.02], [0.2, -0.05], [0.09, -0.04], [0.17, -0.11], [0.05, -0.07]]];
    case "ice": // crystal spikes
      return [[[0.07, -0.02], [0.19, 0.0], [0.08, 0.025]], [[0.05, -0.06], [0.15, -0.1], [0.07, -0.02]]];
    case "water": // a fin
      return [[[0.08, 0.03], [0.14, -0.02], [0.1, -0.12], [0.06, -0.06]]];
    case "earth": // a heavy flat helm
      return [[[0.03, 0.1], [0.11, 0.08], [0.11, -0.09], [0.03, -0.1]]];
    case "air": // streamers
      return [[[0.05, -0.05], [0.07, -0.24], [0.03, -0.08]], [[0.02, -0.07], [0.0, -0.22], [-0.01, -0.08]]];
    case "energy": // a zigzag antenna
      return [[[0.08, 0.0], [0.15, 0.03], [0.14, -0.01], [0.22, 0.02], [0.13, -0.04], [0.14, 0.0], [0.08, -0.03]]];
    case "light": // a halo
      return [[[0.16, 0.08], [0.19, 0.0], [0.16, -0.08], [0.14, -0.08], [0.165, 0.0], [0.14, 0.08]]];
    case "darkness": // horns
      return [[[0.07, 0.03], [0.17, 0.08], [0.2, 0.0], [0.1, 0.0]], [[0.07, -0.05], [0.15, -0.06], [0.17, -0.13], [0.09, -0.08]]];
    default: // kies: a hood drawn back to a point
      return [[[0.08, 0.05], [0.02, -0.18], [-0.04, -0.06]]];
  }
}
