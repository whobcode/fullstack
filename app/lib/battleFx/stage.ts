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
import { ARENAS, ELEMENT_COLOR, visualElement, type ArenaKind } from "./arena";
import type { Feel } from "./feel";
import { GlCompositor, type GlUniforms, type Rect } from "./gl";
import {
  AMBIENT_RATE, emitDissolve, emitImpact, emitMiss, lightningPath, spawnAmbient,
  ParticlePool, type Particle,
} from "./particles";
import { mulberry32, range, type Rng } from "./rng";
import { BONES, followPose, points, pose, type Pose, type Vec } from "./rig";

export type Side = "attacker" | "defender";

export type StageOptions = {
  attacker: { element?: string | null; mastery?: string | null; hp: number };
  /** Left out for a story scene, where the one fighter has the stage to themselves. */
  defender?: { element?: string | null; mastery?: string | null; hp: number };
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
  /** The blade's recent sweep: the tip and a point part way down it, frame by frame. */
  trail: { a: Vec; b: Vec }[];
  auraAcc: number;
  dissolveAcc: number;
  /** The pose drawn this frame: it follows the target pose a beat behind, joint by joint. */
  pose: Pose;
  /** Screen bounds of the last drawn frame, in canvas pixels. */
  box: [number, number, number, number];
  /** Walking, for story scenes: how much stride, where in the cycle, and the walk from and to, in pixels from home. */
  walk: number;
  phase: number;
  walkFrom: number;
  walkTo: number;
  walkT: number;
  walkDur: number;
  offsetX: number;
  /** Channelling their element, 0 to 1, and how long it holds. */
  cast: number;
  castHold: number;
  /** The sash at the neck: a short chain that swings and trails behind every move. */
  sash: { x: number; y: number; px: number; py: number }[];
  /** Where the fighter stood when the sash last moved, so a lunge carries the sash with it rather than whipping it. */
  sashRoot: number;
  /** Frost on a fighter that ice just hit, 0 to 1. */
  chill: number;
  breathAcc: number;
};

type Bolt = { pts: number[]; x1: number; y1: number; x2: number; y2: number; life: number; max: number; regen: number; width: number; color: string };

const LUNGE_S = 0.32;
const KO_S = 0.8;
const DISSOLVE_S = 1.5;
const DODGE_S = 0.34;
const SASH_NODES = 7;
const SASH_SEG = 0.045;
const BODY = "#07060b";
const BODY_TOP = "#191622";
const BODY_BACK = "#030206";

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));

/** Adds a capsule that tapers from radius ra at a to rb at b. */
function capsule(path: Path2D, a: Vec, b: Vec, ra: number, rb: number) {
  const th = Math.atan2(b.y - a.y, b.x - a.x);
  const c = Math.cos(th + Math.PI / 2), s = Math.sin(th + Math.PI / 2);
  path.moveTo(a.x + c * ra, a.y + s * ra);
  path.lineTo(b.x + c * rb, b.y + s * rb);
  path.arc(b.x, b.y, rb, th + Math.PI / 2, th - Math.PI / 2, true);
  path.lineTo(a.x - c * ra, a.y - s * ra);
  path.arc(a.x, a.y, ra, th - Math.PI / 2, th + Math.PI / 2, true);
  path.closePath();
}

function circle(path: Path2D, at: Vec, r: number) {
  path.moveTo(at.x + r, at.y);
  path.arc(at.x, at.y, r, 0, Math.PI * 2);
  path.closePath();
}

function ellipse(path: Path2D, at: Vec, rx: number, ry: number, rot: number) {
  path.moveTo(at.x + Math.cos(rot) * ry, at.y + Math.sin(rot) * ry);
  path.ellipse(at.x, at.y, ry, rx, rot, 0, Math.PI * 2);
  path.closePath();
}

/** A closed shape drawn smoothly through the midpoints of its points, so it has no corners. */
function smoothClosed(path: Path2D, pts: Vec[]) {
  const n = pts.length;
  const mid = (i: number) => ({ x: (pts[i % n].x + pts[(i + 1) % n].x) / 2, y: (pts[i % n].y + pts[(i + 1) % n].y) / 2 });
  const m0 = mid(n - 1);
  path.moveTo(m0.x, m0.y);
  for (let i = 0; i < n; i++) {
    const m = mid(i);
    path.quadraticCurveTo(pts[i].x, pts[i].y, m.x, m.y);
  }
  path.closePath();
}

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
  /** Less weather on phones. */
  private ambScale = 1;

  private fighters: Record<Side, FighterState>;
  /** The fighters on stage: both in a battle, one in a story scene. */
  private cast: FighterState[];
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
    // Phones: a small screen or a modest processor starts at lighter settings
    // rather than waiting to stutter. Sharpness tops out at 1.5x pixels, and
    // every burst and the weather use fewer particles.
    const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number }) : null;
    const rect = host.getBoundingClientRect();
    const modest = (nav?.hardwareConcurrency ?? 8) <= 4 || (nav?.deviceMemory ?? 8) <= 4;
    if (rect.width < 480 || modest) {
      this.maxDpr = 1.5;
      this.fx.density = modest ? 0.6 : 0.8;
      this.ambScale = modest ? 0.6 : 0.8;
    }
    const def = opts.defender ?? { element: null, hp: 1 };
    this.fighters = {
      attacker: this.makeFighter("attacker", visualElement(opts.attacker.element, opts.attacker.mastery), 1, opts.attacker.hp),
      defender: this.makeFighter("defender", visualElement(def.element, def.mastery), -1, def.hp),
    };
    this.cast = opts.defender ? [this.fighters.attacker, this.fighters.defender] : [this.fighters.attacker];
    this.mountCanvas(true);
    this.resize();
    for (const f of this.cast) this.settleSash(f);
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

  private makeFighter(side: Side, element: string, facing: 1 | -1, hp: number): FighterState {
    const f: FighterState = {
      side, element, facing, lunge: -1, style: 0, recoil: 0, dodge: -1, ko: -1,
      dissolve: 0, down: 0, hp: clamp01(hp), hitFlash: 0, heat: 0, trail: [], auraAcc: 0, dissolveAcc: 0,
      pose: null as unknown as Pose, box: [0, 0, 0, 0],
      walk: 0, phase: 0, walkFrom: 0, walkTo: 0, walkT: 0, walkDur: 0, offsetX: 0, cast: 0, castHold: 0,
      sash: [], sashRoot: 0, chill: 0, breathAcc: 0,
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
    // The sash lives in pixels, so a new size hangs it again.
    for (const f of this.cast ?? []) if (f.sash.length) this.settleSash(f);
  }

  // ---------------------------------------------------------------- layout

  private get ground() { return this.h * 0.86; }
  private get size() { return Math.min(this.h * 0.6, this.w * 0.26); }
  private home(s: Side) {
    if (!this.opts.defender) return this.w * 0.5;
    return this.w * (s === "attacker" ? 0.27 : 0.73);
  }

  private poseOf(f: FighterState): Pose {
    const dodge = f.dodge >= 0 ? Math.sin(Math.PI * clamp01(f.dodge)) : 0;
    return pose({
      t: this.simT + (f.side === "defender" ? 0.9 : 0), lunge: f.lunge, style: f.style, recoil: f.recoil, dodge, ko: f.ko, hp: f.hp,
      walk: f.walk, phase: f.phase, cast: f.cast,
    });
  }

  /** Where a fighter stands this frame, with the lunge carrying them toward the other. */
  private rootX(f: FighterState) {
    const gap = this.opts.defender ? Math.abs(this.home("defender") - this.home("attacker")) - this.size * 0.82 : this.size * 0.35;
    return this.home(f.side) + f.offsetX + f.facing * f.pose.advance * Math.max(0, gap);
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
    const el = striker.element;
    emitImpact(this.fx, this.rng, { x: at.x, y: at.y, dir, element: el, strong: e.advantage || e.lethal, scale: this.size, ground: this.ground });

    if (el === "fire") target.heat = 1;
    if (el === "glacial" || el === "ice") target.chill = 1;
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

  // ---------------------------------------------------------------- story scenes

  /** Walk from one spot to another, in fractions of the stage's width away from home. */
  walk(from: number, to: number, seconds: number) {
    const f = this.fighters.attacker;
    f.walkFrom = from * this.w;
    f.walkTo = to * this.w;
    f.walkT = 0;
    f.walkDur = Math.max(0.01, seconds);
    f.offsetX = f.walkFrom;
    f.pose = this.poseOf(f);
    this.settleSash(f);
  }

  /** Raise their element: the blade held high, the free hand out, the power drawn in around them. */
  channel(seconds: number) {
    this.fighters.attacker.castHold = seconds;
  }

  /** A strike at the air. Their element bursts where the blade lands. */
  strikeAir(style: 0 | 1, strong = false) {
    if (this.opts.still) return;
    this.lunge("attacker", style);
    this.pendingBursts.push({ at: this.simT + LUNGE_S * 0.42, strong });
  }

  /** The scene's high point: their element erupts from the ground around them, with rings of light. */
  triumph() {
    if (this.opts.still) return;
    const f = this.fighters.attacker;
    const at = this.chest(f);
    const k = this.size / 100;
    const c = ELEMENT_COLOR[f.element];
    emitImpact(this.fx, this.rng, { x: at.x, y: this.ground - this.size * 0.1, dir: 1, element: f.element, strong: true, scale: this.size, ground: this.ground });
    for (let i = 0; i < 3; i++) {
      this.fx.spawn({ kind: "ring", x: at.x, y: at.y, max: 0.7 + i * 0.25, size: 8 * k, size1: (90 + i * 45) * k, color: i ? c.glow : c.core, alpha: 0.8 - i * 0.2 });
    }
    for (let i = 0; i < this.fx.n(26); i++) {
      this.fx.spawn({
        kind: f.element === "glacial" ? "flake" : "glow", x: at.x + range(this.rng, -50, 50) * k, y: this.ground - range(this.rng, 0, 20) * k,
        vx: range(this.rng, -30, 30) * k, vy: range(this.rng, -200, -70) * k, drag: 1.2, max: range(this.rng, 1, 1.8),
        size: range(this.rng, 2, 5) * k, size1: 0, rot: range(this.rng, 0, 6), vrot: range(this.rng, -3, 3),
        color: this.rng() < 0.5 ? c.core : c.glow, alpha: 0.9,
      });
    }
    this.flash = Math.max(this.flash, 0.35);
    this.flashColor = c.rgb.map((v) => 0.6 + v * 0.4) as [number, number, number];
    this.trauma = Math.min(1, this.trauma + 0.35);
    this.zoomTarget = 1.08;
    this.zoomHold = 0.5;
    this.focus = at;
    f.hitFlash = 0.6;
  }

  private pendingBursts: { at: number; strong: boolean }[] = [];

  private firePendingBursts() {
    if (!this.pendingBursts.length) return;
    const f = this.fighters.attacker;
    for (const b of this.pendingBursts.filter((q) => q.at <= this.simT)) {
      const tip = this.toScreen(f, f.pose.tip);
      emitImpact(this.fx, this.rng, { x: tip.x, y: tip.y, dir: f.facing, element: f.element, strong: b.strong, scale: this.size * 0.8, ground: this.ground });
      this.trauma = Math.min(1, this.trauma + (b.strong ? 0.3 : 0.14));
      if (f.element === "fire") f.heat = 0.6;
    }
    this.pendingBursts = this.pendingBursts.filter((q) => q.at > this.simT);
  }

  private stepWalk(f: FighterState, dt: number) {
    if (f.walkDur <= 0) {
      f.walk += (0 - f.walk) * Math.min(1, dt * 6);
      return;
    }
    f.walkT += dt;
    const p = clamp01(f.walkT / f.walkDur);
    f.offsetX = f.walkFrom + (f.walkTo - f.walkFrom) * (p * p * (3 - 2 * p));
    // Speed along the smoothstep, in pixels a second: stride and cadence follow it.
    const speed = Math.abs(f.walkTo - f.walkFrom) * 6 * p * (1 - p) / f.walkDur;
    f.walk = clamp01(speed / (this.size * 0.55));
    f.phase += (dt * Math.PI * speed) / (this.size * 0.3);
    if (p >= 1) f.walkDur = 0;
  }

  // ---------------------------------------------------------------- the sash

  private sashAnchor(f: FighterState): Vec {
    const p = f.pose;
    const a = this.toScreen(f, { x: p.neck.x - 0.02, y: p.neck.y - 0.02 });
    return a;
  }

  /** Hang the sash at rest, so the first frame (or a still one) shows it settled. */
  private settleSash(f: FighterState) {
    const a = this.sashAnchor(f);
    const seg = this.size * SASH_SEG;
    f.sashRoot = this.rootX(f);
    f.sash = Array.from({ length: SASH_NODES }, (_, i) => {
      const x = a.x - f.facing * seg * i * 0.6;
      const y = a.y + seg * i * 0.8;
      return { x, y, px: x, py: y };
    });
    for (let i = 0; i < 40; i++) this.stepSash(f, 1 / 60, true);
  }

  /** Verlet: each node keeps its momentum, gravity and the wind pull it, and the links hold their length. */
  private stepSash(f: FighterState, dt: number, settling = false) {
    if (!f.sash.length || dt <= 0) return;
    const a = this.sashAnchor(f);
    const seg = this.size * SASH_SEG;
    const t = settling ? 0 : this.simT;
    const gust = this.opts.arena === "glacier" || this.opts.arena === "wind" ? 2.4 : 0.8;
    // A steady draught from ahead keeps it trailing behind them, and gusts lift it.
    const wind = (-f.facing * 1.6 + Math.sin(t * 1.7 + (f.side === "defender" ? 2 : 0)) * 0.45 * gust) * this.size * 2.2;
    const lift = -Math.max(0, Math.sin(t * 1.1 + 0.6)) * this.size * 1.2 * (gust > 1 ? 1 : 0.4);
    const grav = this.size * 5;
    const dt2 = dt * dt;
    // The whole fighter sliding across the stage (a lunge, a walk) carries the
    // sash along; only the body's own motion swings it.
    const root = this.rootX(f);
    const slide = (root - f.sashRoot) * (settling ? 1 : 0.85);
    f.sashRoot = root;
    for (const n of f.sash) { n.x += slide; n.px += slide; }
    f.sash[0] = { x: a.x, y: a.y, px: a.x, py: a.y };
    for (let i = 1; i < f.sash.length; i++) {
      const n = f.sash[i];
      // Cloth loses its swing quickly, so it trails a move and settles rather than whipping.
      const vx = (n.x - n.px) * 0.86;
      const vy = (n.y - n.py) * 0.86;
      n.px = n.x; n.py = n.y;
      n.x += vx + wind * dt2 * (i / f.sash.length);
      n.y += vy + (grav + lift) * dt2;
    }
    for (let it = 0; it < 3; it++) {
      for (let i = 1; i < f.sash.length; i++) {
        const p0 = f.sash[i - 1], p1 = f.sash[i];
        const dx = p1.x - p0.x, dy = p1.y - p0.y;
        const d = Math.hypot(dx, dy) || 1;
        const k = (d - seg) / d;
        // The anchored node doesn't move; every other link splits the correction.
        if (i === 1) { p1.x -= dx * k; p1.y -= dy * k; } else {
          p0.x += dx * k * 0.5; p0.y += dy * k * 0.5;
          p1.x -= dx * k * 0.5; p1.y -= dy * k * 0.5;
        }
      }
    }
    // It lies on the ground rather than through it.
    for (const n of f.sash) if (n.y > this.ground) n.y = this.ground;
  }

  private drawSash(ctx: CanvasRenderingContext2D, f: FighterState) {
    const pts = f.sash;
    if (pts.length < 2 || f.dissolve >= 1) return;
    const c = ELEMENT_COLOR[f.element];
    const H = this.size;
    const left: Vec[] = [], right: Vec[] = [];
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      const dx = b.x - a.x, dy = b.y - a.y;
      const l = Math.hypot(dx, dy) || 1;
      // Broad at the neck, narrowing to a point, with a slight ripple along it.
      const w = H * (0.042 - 0.03 * (i / (pts.length - 1))) * (1 + 0.15 * Math.sin(this.simT * 6 - i * 1.3));
      left.push({ x: pts[i].x - (dy / l) * w, y: pts[i].y + (dx / l) * w });
      right.push({ x: pts[i].x + (dy / l) * w, y: pts[i].y - (dx / l) * w });
    }
    const outline = [...left, ...right.reverse()];
    const path = new Path2D();
    smoothClosed(path, outline);
    const end = pts[pts.length - 1];
    const g = ctx.createLinearGradient(pts[0].x, pts[0].y, end.x, end.y);
    g.addColorStop(0, c.glow);
    g.addColorStop(1, BODY);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 0.9 * (1 - f.dissolve);
    ctx.fillStyle = g;
    ctx.fill(path);
  }

  /** In the cold, their breath shows: a small white cloud from the mouth now and then. */
  private emitBreath(f: FighterState, dt: number) {
    if (this.opts.arena !== "glacier" && this.opts.arena !== "frost") return;
    if (f.ko >= 0 || dt <= 0) return;
    f.breathAcc += dt;
    if (f.breathAcc < 2.3) return;
    f.breathAcc = range(this.rng, -0.4, 0.2);
    const p = f.pose;
    const k = this.size / 100;
    const mouth = this.toScreen(f, { x: p.head.x + 0.07, y: p.head.y - 0.04 });
    for (let i = 0; i < 3; i++) {
      this.fx.spawn({ kind: "glow", x: mouth.x, y: mouth.y, vx: f.facing * range(this.rng, 18, 34) * k, vy: range(this.rng, -12, -4) * k, drag: 1.2,
        max: range(this.rng, 0.9, 1.4), size: range(this.rng, 2, 4) * k, size1: range(this.rng, 10, 16) * k, color: "#eaf7ff", alpha: 0.22 });
    }
  }

  /** Jump straight to the end: used by tap to skip and reduced motion. */
  finish(final: { attackerHp: number; defenderHp: number; attackerKilled: boolean; defenderKilled: boolean }) {
    this.fx.clear();
    this.bolts = [];
    this.pendingBursts = [];
    for (const f of this.cast) {
      // A walk or a channel in a story scene ends where it was going.
      if (f.walkDur > 0) f.offsetX = f.walkTo;
      Object.assign(f, { walkDur: 0, walk: 0, castHold: 0, cast: 0 });
    }
    this.freezeUntil = this.slowUntil = 0;
    this.trauma = this.flash = this.aberration = 0;
    this.zoom = this.zoomTarget = 1;
    for (const [side, hp, killed] of [["attacker", final.attackerHp, final.attackerKilled], ["defender", final.defenderHp, final.defenderKilled]] as const) {
      const f = this.fighters[side];
      Object.assign(f, { lunge: -1, recoil: 0, dodge: -1, hitFlash: 0, heat: 0, chill: 0, trail: [], hp: clamp01(hp) });
      if (killed) Object.assign(f, { ko: 1, dissolve: 1, down: 10 });
      f.pose = this.poseOf(f);
      this.settleSash(f);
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
      Object.assign(f, { lunge: -1, recoil: 0, dodge: -1, ko: -1, dissolve: 0, down: 0, hitFlash: 0, heat: 0, chill: 0, trail: [], hp: clamp01(hp) });
      f.pose = this.poseOf(f);
      this.settleSash(f);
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
    for (const f of this.cast) {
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
      f.chill = Math.max(0, f.chill - dt * 0.7);
      this.stepWalk(f, dt);
      if (f.castHold > 0) {
        f.castHold -= dt;
        f.cast += (1 - f.cast) * Math.min(1, dt * 7);
      } else {
        f.cast += (0 - f.cast) * Math.min(1, dt * 5);
      }
      f.pose = followPose(f.pose, this.poseOf(f), dt);
      this.stepSash(f, dt);
      this.emitAura(f, dt);
      this.emitBreath(f, dt);
      if (f.pose.swinging) {
        const p = f.pose;
        const mid = { x: p.hands[0].x + (p.tip.x - p.hands[0].x) * 0.35, y: p.hands[0].y + (p.tip.y - p.hands[0].y) * 0.35 };
        f.trail.push({ a: this.toScreen(f, p.tip), b: this.toScreen(f, mid) });
        if (f.trail.length > 9) f.trail.shift();
      } else if (f.trail.length) {
        f.trail.shift();
      }
    }

    this.firePendingBursts();
    this.fx.step(dt);
    this.amb.step(dt);
    this.ambAcc += dt * AMBIENT_RATE[this.opts.arena] * (this.lowQuality ? 0.6 : 1) * this.ambScale;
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
    if (f.cast > 0.3) this.emitChannel(f, dt);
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
      case "glacial":
        // Frost hangs on them, and now and then a flake of their own ice turns in the air.
        this.fx.spawn(r() < 0.35
          ? { kind: "flake", x: at.x, y: at.y, vx: range(r, -10, 10) * k, vy: range(r, -8, 14) * k, drag: 1, max: range(r, 0.9, 1.5), size: range(r, 2, 3.4) * k, rot: range(r, 0, 6), vrot: range(r, -2, 2), color: "#f4fcff", alpha: 0.85 }
          : { kind: "glow", x: at.x, y: at.y, vx: range(r, -6, 6) * k, vy: range(r, 2, 12) * k, drag: 1, max: range(r, 0.7, 1.1), size: range(r, 1.5, 3) * k, size1: 0, color: c.core, alpha: 0.85 });
        break;
      default:
        this.fx.spawn({ kind: "glow", x: at.x, y: at.y, vx: range(r, -6, 6) * k, vy: range(r, -30, -10) * k, drag: 1, max: range(r, 0.5, 0.9), size: range(r, 1.5, 3) * k, size1: 0, color: c.glow, alpha: 0.7 });
    }
  }

  /** While they channel, motes of their element stream in to the free hand. */
  private emitChannel(f: FighterState, dt: number) {
    const k = this.size / 100;
    const c = ELEMENT_COLOR[f.element];
    const hand = this.toScreen(f, f.pose.hands[1]);
    const n = this.fx.n(dt * 60 * f.cast);
    for (let i = 0; i < n; i++) {
      const a = range(this.rng, 0, Math.PI * 2);
      const d = range(this.rng, 40, 80) * k;
      this.fx.spawn({
        kind: f.element === "glacial" && this.rng() < 0.4 ? "flake" : "glow",
        x: hand.x + Math.cos(a) * d, y: hand.y + Math.sin(a) * d, vx: -Math.cos(a) * d * 3.2, vy: -Math.sin(a) * d * 3.2, drag: 3,
        max: 0.3, size: range(this.rng, 1.5, 3.5) * k, size1: 0.5 * k, rot: a, vrot: 4, color: this.rng() < 0.5 ? c.core : c.glow, alpha: 0.9,
      });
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
      case "glacier": {
        // Two aurora ribbons, green over violet, slowly folding.
        for (const [color, yf, a, ph] of [["#6dffd8", 0.14, 0.16, 0], ["#9a8cff", 0.24, 0.1, 1.7]] as const) {
          ctx.lineWidth = h * 0.07;
          ctx.strokeStyle = color;
          ctx.globalAlpha = a * (0.8 + 0.2 * Math.sin(t * 0.6 + ph));
          ctx.beginPath();
          for (let x = -20; x <= w + 20; x += 12) {
            const y = h * yf + Math.sin(x * 0.011 + t * 0.45 + ph) * h * 0.05 + Math.sin(x * 0.027 - t * 0.28) * h * 0.02;
            if (x === -20) ctx.moveTo(x, y); else ctx.lineTo(x, y);
          }
          ctx.stroke();
        }
        // A cold low sun behind the ice.
        ctx.globalAlpha = 0.35;
        ctx.drawImage(softSprite("#dff6ff"), w * 0.62, h * 0.3, w * 0.3, h * 0.4);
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
    if (this.opts.arena === "glacier") {
      // Snow caps on every peak, and spires of ice standing up out of the plain.
      ctx.fillStyle = "#dcefff";
      ctx.globalAlpha = 0.55;
      for (let i = 2; i < this.horizon.length - 2; i += 2) {
        const x = this.horizon[i], y = this.horizon[i + 1];
        if (y > this.horizon[i - 1] || y > this.horizon[i + 3]) continue;
        const dx = (this.horizon[i + 2] - this.horizon[i - 2]) * 0.18;
        ctx.beginPath();
        ctx.moveTo(x - dx, y + dx * 0.9);
        ctx.lineTo(x, y);
        ctx.lineTo(x + dx, y + dx * 0.9);
        ctx.closePath();
        ctx.fill();
      }
      for (let i = 0; i < 5; i++) {
        const x = w * (0.08 + i * 0.21) + Math.sin(i * 7.3) * w * 0.04;
        const sh = h * (0.12 + 0.07 * ((i * 37) % 5) / 5);
        const base = h * 0.82;
        ctx.globalAlpha = 0.7;
        ctx.fillStyle = "#3d6a8c";
        ctx.beginPath();
        ctx.moveTo(x - sh * 0.16, base);
        ctx.lineTo(x - sh * 0.02, base - sh);
        ctx.lineTo(x + sh * 0.14, base);
        ctx.closePath();
        ctx.fill();
        ctx.globalAlpha = 0.5;
        ctx.fillStyle = "#cfefff";
        ctx.beginPath();
        ctx.moveTo(x - sh * 0.02, base - sh);
        ctx.lineTo(x + sh * 0.14, base);
        ctx.lineTo(x + sh * 0.04, base);
        ctx.closePath();
        ctx.fill();
      }
    }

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
    if (this.opts.arena === "glacier") {
      // The snow glitters where the light catches it.
      for (let i = 0; i < 14; i++) {
        const x = ((i * 0.618 * w * 1.7) % w);
        const y = g + ((i * 0.37) % 1) * (h - g) * 0.8 + 2;
        ctx.globalAlpha = Math.max(0, Math.sin(t * 2.3 + i * 1.9)) * 0.7;
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(x, y, 1.5, 1.5);
      }
    }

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

    for (const f of this.cast) this.drawShadow(ctx, f);
    for (const f of this.cast) this.drawAura(ctx, f);
    for (const f of this.cast) this.drawSash(ctx, f);
    for (const f of this.cast) this.drawFighter(ctx, f, !clear);
    for (const f of this.cast) this.drawTrail(ctx, f);
    this.drawParticles(ctx, this.fx.items);
    this.drawBolts(ctx);
    if (this.opts.arena === "glacier") this.drawFrostEdge(ctx);
    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = 1;
  }

  /** Frost crusted in the corners of the frame: the whole view is cold. */
  private drawFrostEdge(ctx: CanvasRenderingContext2D) {
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = "lighter";
    const spr = softSprite("#cfefff");
    const r = Math.max(this.w, this.h) * 0.32;
    ctx.globalAlpha = 0.22 + 0.04 * Math.sin(this.simT * 0.7);
    for (const [x, y] of [[0, 0], [this.w, 0], [0, this.h], [this.w, this.h]]) ctx.drawImage(spr, x - r, y - r, r * 2, r * 2);
    ctx.restore();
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
    const rim = f.hitFlash > 0.4 ? "#ffffff" : f.chill > 0.5 ? "#e8f9ff" : c.glow;

    const head = S(p.head);
    const neck = S(p.neck);
    const upLen = Math.hypot(head.x - neck.x, head.y - neck.y) || 1;
    const up = { x: (head.x - neck.x) / upLen, y: (head.y - neck.y) / upLen };
    // "Forward" across the head, the way the fighter faces.
    const fwd = { x: -up.y * f.facing, y: up.x * f.facing };
    const crest = crestFor(f.element).map((poly) => poly.map(([u, v]) => ({ x: head.x + (up.x * u + fwd.x * v) * H, y: head.y + (up.y * u + fwd.y * v) * H })));

    // The silhouette, as two shapes: the far limbs, set back in shadow, and the
    // body with the near limbs. Limbs taper from the joint they hang from, the
    // torso narrows to the waist, the head has a jaw, the feet have toes.
    const back = new Path2D();
    const body = new Path2D();
    const limb = (path: Path2D, a: Vec, j: Vec, b: Vec, ra: number, rj: number, rb: number) => {
      capsule(path, S(a), S(j), ra * H, rj * H);
      capsule(path, S(j), S(b), rj * H, rb * H);
    };
    const foot = (path: Path2D, at: Vec) => capsule(path, S(at), S({ x: at.x + 0.062, y: at.y + 0.008 }), 0.025 * H, 0.015 * H);
    limb(back, p.shoulder, p.elbows[1], p.hands[1], 0.034, 0.026, 0.021);
    circle(back, S(p.hands[1]), 0.025 * H);
    limb(back, p.hip, p.knees[1], p.feet[1], 0.048, 0.034, 0.026);
    foot(back, p.feet[1]);

    const hip = S(p.hip);
    const chest = S(p.chest);
    const sp = { x: chest.x - hip.x, y: chest.y - hip.y };
    const spLen = Math.hypot(sp.x, sp.y) || 1;
    const u = { x: sp.x / spLen, y: sp.y / spLen };
    const fr = { x: -u.y * f.facing, y: u.x * f.facing };
    const along = (t: number, side: number, r: number) => ({
      x: hip.x + sp.x * t + fr.x * side * r * H, y: hip.y + sp.y * t + fr.y * side * r * H,
    });
    // Front edge bulges at the chest, back edge follows the spine's curve.
    smoothClosed(body, [
      along(-0.08, 1, 0.046), along(0.35, 1, 0.04), along(0.78, 1, 0.066), along(1.06, 1, 0.045),
      along(1.1, -1, 0.04), along(0.8, -1, 0.05), along(0.4, -1, 0.045), along(-0.08, -1, 0.05),
    ]);
    capsule(body, S(p.chest), neck, 0.03 * H, 0.022 * H);
    const skull = { x: head.x - fwd.x * 0.006 * H, y: head.y - fwd.y * 0.006 * H };
    ellipse(body, skull, BONES.head * 0.93 * H, BONES.head * 1.03 * H, Math.atan2(up.y, up.x));
    circle(body, { x: head.x + (fwd.x * 0.03 - up.x * 0.035) * H, y: head.y + (fwd.y * 0.03 - up.y * 0.035) * H }, 0.048 * H);
    limb(body, p.hip, p.knees[0], p.feet[0], 0.05, 0.036, 0.027);
    foot(body, p.feet[0]);
    limb(body, p.shoulder, p.elbows[0], p.hands[0], 0.036, 0.028, 0.022);
    circle(body, S(p.hands[0]), 0.027 * H);

    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.globalCompositeOperation = "source-over";
    const extra = 0.018 * H;
    // A glowing rim in the element's color, then the dark body over it.
    ctx.globalAlpha = alpha * 0.5;
    ctx.strokeStyle = ctx.fillStyle = rim;
    ctx.lineWidth = extra * 2;
    ctx.stroke(back);
    ctx.globalAlpha = alpha * 0.95;
    ctx.stroke(body);
    // A soft outer halo past the hard rim, so the edge glows instead of looking outlined.
    ctx.globalAlpha = alpha * 0.18;
    ctx.lineWidth = extra * 4.5;
    ctx.stroke(body);
    for (const poly of crest) {
      ctx.beginPath();
      poly.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
      ctx.lineWidth = extra;
      ctx.stroke();
      ctx.fill();
    }
    ctx.globalAlpha = alpha;
    ctx.fillStyle = BODY_BACK;
    ctx.fill(back);
    // The body is lit from above, so it shades toward the ground.
    const shade = ctx.createLinearGradient(head.x, head.y - BONES.head * H, hip.x, this.ground);
    shade.addColorStop(0, BODY_TOP);
    shade.addColorStop(1, BODY);
    ctx.fillStyle = shade;
    ctx.fill(body);
    for (const poly of crest) {
      ctx.beginPath();
      poly.forEach((q, i) => (i ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y)));
      ctx.closePath();
      ctx.fillStyle = c.glow;
      ctx.fill();
    }

    // Light catches the edges that face away: a thin line along the back of the
    // torso, the head and the near limbs, which gives the figure its volume.
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha * (0.42 + 0.35 * f.hitFlash);
    ctx.strokeStyle = c.glow;
    ctx.lineWidth = Math.max(1, 0.007 * H);
    const edge = (a: Vec, b: Vec, ra: number, rb: number) => {
      const A = S(a), B = S(b);
      const d = { x: B.x - A.x, y: B.y - A.y };
      const l = Math.hypot(d.x, d.y) || 1;
      // The side away from the way they face.
      const n = { x: (d.y / l) * f.facing, y: (-d.x / l) * f.facing };
      const s1 = n.x * -f.facing + n.y * -0.4 > 0 ? 1 : -1;
      ctx.beginPath();
      ctx.moveTo(A.x + n.x * s1 * ra * H * 0.7, A.y + n.y * s1 * ra * H * 0.7);
      ctx.lineTo(B.x + n.x * s1 * rb * H * 0.7, B.y + n.y * s1 * rb * H * 0.7);
      ctx.stroke();
    };
    edge(p.hip, p.knees[0], 0.05, 0.036);
    edge(p.knees[0], p.feet[0], 0.036, 0.027);
    edge(p.shoulder, p.elbows[0], 0.036, 0.028);
    edge(p.elbows[0], p.hands[0], 0.028, 0.022);
    const b0 = along(0.05, -1, 0.045), b1 = along(0.55, -1, 0.042), b2 = along(1.02, -1, 0.04);
    ctx.beginPath();
    ctx.moveTo(b0.x, b0.y);
    ctx.quadraticCurveTo(b1.x, b1.y, b2.x, b2.y);
    ctx.stroke();
    const ha = Math.atan2(-fwd.y, -fwd.x);
    ctx.beginPath();
    ctx.arc(skull.x, skull.y, BONES.head * 0.9 * H, ha - 0.9, ha + 0.6);
    ctx.stroke();
    if (f.chill > 0) {
      // Frost creeping over a fighter that ice just caught.
      ctx.globalAlpha = alpha * f.chill * 0.35;
      ctx.fillStyle = "#bfefff";
      ctx.fill(body);
      ctx.fill(back);
    }

    this.drawBlade(ctx, f, S(p.hands[0]), S(p.tip), rim, alpha);

    // Eyes: a narrow glowing slit, and the emblem on the chest.
    ctx.globalCompositeOperation = "lighter";
    const eye = { x: head.x + fwd.x * 0.045 * H + up.x * 0.012 * H, y: head.y + fwd.y * 0.045 * H + up.y * 0.012 * H };
    ctx.strokeStyle = c.core;
    ctx.lineWidth = 0.014 * H;
    ctx.globalAlpha = alpha * (f.ko >= 0.4 ? 0.2 : 1);
    ctx.beginPath();
    ctx.moveTo(eye.x - fwd.x * 0.012 * H, eye.y - fwd.y * 0.012 * H);
    ctx.lineTo(eye.x + fwd.x * 0.016 * H - up.x * 0.004 * H, eye.y + fwd.y * 0.016 * H - up.y * 0.004 * H);
    ctx.stroke();
    ctx.globalAlpha = alpha * 0.5 * (f.ko >= 0.4 ? 0.2 : 1);
    ctx.drawImage(softSprite(c.glow), eye.x - 0.05 * H, eye.y - 0.05 * H, 0.1 * H, 0.1 * H);
    const em = along(0.66, 0.15, 0.03);
    const e = 0.028 * H;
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

  /** The weapon: a tapered blade with a guard and grip. Ice mastery carries a blade of ice. */
  private drawBlade(ctx: CanvasRenderingContext2D, f: FighterState, hand: Vec, tip: Vec, rim: string, alpha: number) {
    const H = this.size;
    const d = { x: tip.x - hand.x, y: tip.y - hand.y };
    const l = Math.hypot(d.x, d.y) || 1;
    const u = { x: d.x / l, y: d.y / l };
    const n = { x: -u.y, y: u.x };
    const at = (t: number, w: number) => ({ x: hand.x + d.x * t + n.x * w * H, y: hand.y + d.y * t + n.y * w * H });
    const blade = new Path2D();
    const b0 = at(0.06, 0.018), b1 = at(0.06, -0.018), belly = at(0.72, 0.016), belly2 = at(0.72, -0.013);
    blade.moveTo(b0.x, b0.y);
    blade.quadraticCurveTo(belly.x, belly.y, tip.x, tip.y);
    blade.quadraticCurveTo(belly2.x, belly2.y, b1.x, b1.y);
    blade.closePath();
    const ice = f.element === "glacial";

    ctx.globalCompositeOperation = "source-over";
    ctx.globalAlpha = alpha * 0.9;
    ctx.strokeStyle = rim;
    ctx.lineWidth = 0.03 * H;
    ctx.stroke(blade);
    ctx.globalAlpha = alpha * (ice ? 0.85 : 1);
    const steel = ctx.createLinearGradient(b0.x, b0.y, b1.x, b1.y);
    steel.addColorStop(0, ice ? "#f4fcff" : "#f2f5fa");
    steel.addColorStop(1, ice ? "#5fc6ee" : "#7d869a");
    ctx.fillStyle = steel;
    ctx.fill(blade);
    // Guard and grip.
    const g0 = at(0.06, 0.05), g1 = at(0.06, -0.05);
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = ice ? "#cfefff" : "#2a2633";
    ctx.lineWidth = 0.02 * H;
    ctx.beginPath(); ctx.moveTo(g0.x, g0.y); ctx.lineTo(g1.x, g1.y); ctx.stroke();
    ctx.strokeStyle = "#15121c";
    ctx.lineWidth = 0.016 * H;
    ctx.beginPath(); ctx.moveTo(hand.x - u.x * 0.04 * H, hand.y - u.y * 0.04 * H); ctx.lineTo(hand.x + u.x * 0.04 * H, hand.y + u.y * 0.04 * H); ctx.stroke();
    // A bright line along the edge.
    ctx.globalCompositeOperation = "lighter";
    ctx.globalAlpha = alpha * (ice ? 0.9 : 0.6);
    ctx.strokeStyle = ice ? "#ffffff" : "#ffffff";
    ctx.lineWidth = Math.max(1, 0.006 * H);
    const e0 = at(0.1, 0.01), e1 = at(0.75, 0.008);
    ctx.beginPath(); ctx.moveTo(e0.x, e0.y); ctx.quadraticCurveTo(e1.x, e1.y, tip.x, tip.y); ctx.stroke();
    if (ice) {
      ctx.globalAlpha = alpha * 0.35;
      const mid = at(0.5, 0);
      ctx.drawImage(softSprite("#8ee2ff"), mid.x - l * 0.6, mid.y - l * 0.6, l * 1.2, l * 1.2);
    }
  }

  /** The blade's sweep, as a ribbon of light that thins and fades along its tail. */
  private drawTrail(ctx: CanvasRenderingContext2D, f: FighterState) {
    const t = f.trail;
    if (t.length < 2) return;
    const c = ELEMENT_COLOR[f.element];
    ctx.globalCompositeOperation = "lighter";
    for (let i = 1; i < t.length; i++) {
      const k = i / t.length;
      const p0 = t[i - 1], p1 = t[i];
      ctx.globalAlpha = k * k * 0.55;
      ctx.fillStyle = i >= t.length - 2 ? c.core : c.glow;
      ctx.beginPath();
      ctx.moveTo(p0.a.x, p0.a.y);
      ctx.lineTo(p1.a.x, p1.a.y);
      ctx.lineTo(p1.b.x, p1.b.y);
      ctx.lineTo(p0.b.x, p0.b.y);
      ctx.closePath();
      ctx.fill();
    }
    ctx.lineCap = "round";
    ctx.strokeStyle = c.core;
    ctx.lineWidth = this.size * 0.012;
    ctx.globalAlpha = 0.9;
    ctx.beginPath();
    t.forEach((q, i) => (i ? ctx.lineTo(q.a.x, q.a.y) : ctx.moveTo(q.a.x, q.a.y)));
    ctx.stroke();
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
        case "spike": {
          // Bursts up fast, holds, then shatters: the fade is the shatter.
          const grow = 1 - Math.pow(1 - clamp01(k * 5), 3);
          const hgt = p.size * grow;
          const w = p.size1;
          const c = Math.cos(p.rot), sn = Math.sin(p.rot);
          const tipX = p.x + sn * hgt, tipY = p.y - c * hgt;
          ctx.globalAlpha = Math.min(1, fade * 1.3);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.moveTo(p.x - c * w, p.y - sn * w);
          ctx.lineTo(tipX, tipY);
          ctx.lineTo(p.x + c * w, p.y + sn * w);
          ctx.closePath();
          ctx.fill();
          ctx.globalAlpha = Math.min(1, fade);
          ctx.strokeStyle = "#ffffff";
          ctx.lineWidth = Math.max(1, w * 0.18);
          ctx.beginPath();
          ctx.moveTo(p.x - c * w * 0.2, p.y - sn * w * 0.2);
          ctx.lineTo(tipX, tipY);
          ctx.stroke();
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
        case "flake": {
          // Six arms with a short branch on each.
          const s6 = p.size;
          ctx.globalAlpha = fade;
          ctx.strokeStyle = p.color;
          ctx.lineCap = "round";
          ctx.lineWidth = Math.max(0.6, s6 * 0.18);
          ctx.beginPath();
          for (let i = 0; i < 6; i++) {
            const a = p.rot + (i * Math.PI) / 3;
            const ex = p.x + Math.cos(a) * s6, ey = p.y + Math.sin(a) * s6;
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(ex, ey);
            const bx = p.x + Math.cos(a) * s6 * 0.55, by = p.y + Math.sin(a) * s6 * 0.55;
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(a + 0.7) * s6 * 0.3, by + Math.sin(a + 0.7) * s6 * 0.3);
            ctx.moveTo(bx, by);
            ctx.lineTo(bx + Math.cos(a - 0.7) * s6 * 0.3, by + Math.sin(a - 0.7) * s6 * 0.3);
          }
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
    const [r1, a1] = this.opts.defender ? shim(this.fighters.defender) : [[0, 0, 0, 0] as Rect, 0];
    const dying = this.cast.find((f) => f.dissolve > 0 && f.dissolve < 1);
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
    case "glacial": // a water weaver's fin, frozen into a crown of ice shards swept back
      return [
        [[0.075, 0.025], [0.2, 0.005], [0.085, -0.005]],
        [[0.065, -0.03], [0.2, -0.085], [0.07, -0.065]],
        [[0.045, -0.075], [0.14, -0.17], [0.05, -0.11]],
        [[0.02, -0.1], [0.07, -0.2], [0.015, -0.13]],
      ];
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
