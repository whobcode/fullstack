/**
 * A fixed-size particle pool and the emitters that fill it.
 *
 * No drawing here, so it is tested without a browser: the stage reads each
 * live particle's fields and draws it by kind. Positions are canvas pixels with
 * y pointing down. The pool never grows, which keeps phones from stuttering on
 * garbage collection in the middle of a fight.
 */
import { ELEMENT_COLOR, elementKey, type ArenaKind } from "./arena";
import { pick, range, type Rng } from "./rng";

export type Kind =
  | "glow"   // a soft round light: flame, frost mist, motes, embers
  | "spark"  // a fast streak along its velocity
  | "shard"  // a spinning triangle: ice, crystal
  | "drop"   // a droplet stretched along its velocity
  | "rock"   // a spinning chunk
  | "ring"   // an expanding shockwave
  | "rain"   // a long thin streak, for weather
  | "smoke"  // a soft dark puff, drawn normally rather than added
  | "flake"  // a six-armed snowflake, turning as it falls
  | "spike"; // an ice spike that bursts up out of the ground, then shatters

export type Particle = {
  alive: boolean;
  kind: Kind;
  x: number; y: number;
  vx: number; vy: number;
  ax: number; ay: number;
  /** Velocity lost per second, as a fraction. */
  drag: number;
  life: number; max: number;
  size: number; size1: number;
  rot: number; vrot: number;
  color: string;
  alpha: number;
  /** Fade in over the first part of its life, for weather that drifts in. */
  fadeIn: boolean;
};

const blank = (): Particle => ({
  alive: false, kind: "glow", x: 0, y: 0, vx: 0, vy: 0, ax: 0, ay: 0, drag: 0,
  life: 0, max: 1, size: 4, size1: 0, rot: 0, vrot: 0, color: "#fff", alpha: 1, fadeIn: false,
});

export class ParticlePool {
  readonly items: Particle[];
  private cursor = 0;
  /** Multiplies how many particles each burst asks for. The stage lowers it on slow phones. */
  density = 1;

  constructor(readonly cap: number) {
    this.items = Array.from({ length: cap }, blank);
  }

  /** Takes a free slot, or the next one round the ring when the pool is full. */
  spawn(init: Partial<Particle> & { max: number }): Particle {
    let p: Particle | null = null;
    for (let i = 0; i < this.cap; i++) {
      const c = this.items[(this.cursor + i) % this.cap];
      if (!c.alive) { p = c; this.cursor = (this.cursor + i + 1) % this.cap; break; }
    }
    if (!p) { p = this.items[this.cursor]; this.cursor = (this.cursor + 1) % this.cap; }
    Object.assign(p, blank(), init, { alive: true, life: 0 });
    return p;
  }

  /** How many of a requested burst to actually make. */
  n(count: number) {
    return Math.max(1, Math.round(count * this.density));
  }

  step(dt: number) {
    if (dt <= 0) return;
    for (const p of this.items) {
      if (!p.alive) continue;
      p.life += dt;
      if (p.life >= p.max) { p.alive = false; continue; }
      p.vx += p.ax * dt;
      p.vy += p.ay * dt;
      const k = 1 / (1 + p.drag * dt);
      p.vx *= k;
      p.vy *= k;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
    }
  }

  count() {
    let n = 0;
    for (const p of this.items) if (p.alive) n++;
    return n;
  }

  clear() {
    for (const p of this.items) p.alive = false;
  }
}

/** Where the blow lands and which way it travels: dir is +1 rightward, -1 leftward. */
export type ImpactSpec = {
  x: number; y: number; dir: 1 | -1; element?: string | null; strong: boolean; scale: number;
  /** The ground line under the target, in canvas pixels: ice mastery raises spikes out of it. */
  ground?: number;
};

/** The burst for a landed hit, by the striker's element. `scale` is the fighter's height in pixels. */
export function emitImpact(pool: ParticlePool, r: Rng, s: ImpactSpec) {
  const el = elementKey(s.element);
  const c = ELEMENT_COLOR[el];
  const k = s.scale / 100;
  const boost = s.strong ? 1.6 : 1;

  // Every hit: a shockwave and a spray of hot sparks thrown forward.
  pool.spawn({ kind: "ring", x: s.x, y: s.y, max: 0.35, size: 6 * k, size1: (s.strong ? 70 : 46) * k, color: c.glow, alpha: 0.9 });
  for (let i = 0; i < pool.n(10 * boost); i++) {
    const a = range(r, -0.9, 0.9) + (s.dir > 0 ? 0 : Math.PI);
    const v = range(r, 160, 420) * k;
    pool.spawn({ kind: "spark", x: s.x, y: s.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: 380 * k, drag: 3,
      max: range(r, 0.2, 0.45), size: range(r, 1.2, 2.2) * k, color: i % 3 ? c.glow : c.core });
  }

  switch (el) {
    case "fire":
      for (let i = 0; i < pool.n(26 * boost); i++) {
        pool.spawn({ kind: "glow", x: s.x + range(r, -10, 10) * k, y: s.y + range(r, -12, 12) * k,
          vx: (s.dir * range(r, 20, 140) + range(r, -40, 40)) * k, vy: range(r, -180, -30) * k, ay: -120 * k, drag: 2,
          max: range(r, 0.35, 0.8), size: range(r, 8, 18) * k, size1: 1 * k, color: pick(r, ["#ffd27a", "#ff8a2a", "#ff4d12"]) });
      }
      for (let i = 0; i < pool.n(8); i++) {
        pool.spawn({ kind: "smoke", x: s.x, y: s.y - 10 * k, vx: range(r, -30, 30) * k, vy: range(r, -70, -30) * k, drag: 1,
          max: range(r, 0.8, 1.3), size: range(r, 8, 14) * k, size1: range(r, 20, 30) * k, color: "#1a0d08", alpha: 0.5 });
      }
      break;
    case "ice":
      for (let i = 0; i < pool.n(16 * boost); i++) {
        const a = range(r, 0, Math.PI * 2);
        const v = range(r, 90, 300) * k;
        pool.spawn({ kind: "shard", x: s.x, y: s.y, vx: Math.cos(a) * v + s.dir * 60 * k, vy: Math.sin(a) * v - 60 * k, ay: 520 * k, drag: 1,
          max: range(r, 0.5, 0.9), size: range(r, 4, 9) * k, size1: 2 * k, rot: range(r, 0, 6), vrot: range(r, -14, 14), color: pick(r, ["#e6fbff", "#8be9ff", "#bff4ff"]) });
      }
      for (let i = 0; i < pool.n(10); i++) {
        pool.spawn({ kind: "glow", x: s.x + range(r, -14, 14) * k, y: s.y + range(r, -14, 14) * k, vx: range(r, -30, 30) * k, vy: range(r, -30, 10) * k, drag: 2,
          max: range(r, 0.6, 1.1), size: range(r, 10, 18) * k, size1: 24 * k, color: "#8be9ff", alpha: 0.35 });
      }
      break;
    case "glacial": {
      // Water refined into ice: a wave crashes in and freezes as it lands.
      for (let i = 0; i < pool.n(14 * boost); i++) {
        const a = range(r, -2.6, -0.5);
        const v = range(r, 120, 300) * k;
        pool.spawn({ kind: "drop", x: s.x, y: s.y, vx: Math.cos(a) * v * (r() < 0.5 ? 1 : -1) + s.dir * 90 * k, vy: Math.sin(a) * v, ay: 640 * k, drag: 0.6,
          max: range(r, 0.3, 0.55), size: range(r, 2, 3.5) * k, color: pick(r, ["#e9f8ff", "#5fd4ff", "#9fe4ff"]) });
      }
      for (let i = 0; i < pool.n(20 * boost); i++) {
        const a = range(r, 0, Math.PI * 2);
        const v = range(r, 110, 340) * k;
        pool.spawn({ kind: "shard", x: s.x, y: s.y, vx: Math.cos(a) * v + s.dir * 70 * k, vy: Math.sin(a) * v - 70 * k, ay: 560 * k, drag: 0.9,
          max: range(r, 0.55, 1), size: range(r, 4, 10) * k, size1: 2 * k, rot: range(r, 0, 6), vrot: range(r, -16, 16), color: pick(r, ["#f4fcff", "#5fd4ff", "#c4efff"]) });
      }
      for (let i = 0; i < pool.n(12); i++) {
        pool.spawn({ kind: "flake", x: s.x + range(r, -30, 30) * k, y: s.y + range(r, -30, 20) * k, vx: range(r, -40, 40) * k + s.dir * 30 * k, vy: range(r, -50, 10) * k, ay: 40 * k, drag: 1.5,
          max: range(r, 0.9, 1.6), size: range(r, 3, 6) * k, rot: range(r, 0, 6), vrot: range(r, -3, 3), color: "#f4fcff", alpha: 0.9 });
      }
      pool.spawn({ kind: "ring", x: s.x, y: s.y, max: 0.55, size: 10 * k, size1: (s.strong ? 90 : 62) * k, color: "#c4efff", alpha: 0.7 });
      for (let i = 0; i < pool.n(8); i++) {
        pool.spawn({ kind: "glow", x: s.x + range(r, -16, 16) * k, y: s.y + range(r, -16, 16) * k, vx: range(r, -40, 40) * k, vy: range(r, -30, 10) * k, drag: 2,
          max: range(r, 0.7, 1.2), size: range(r, 12, 20) * k, size1: 30 * k, color: "#8ee2ff", alpha: 0.3 });
      }
      if (s.ground !== undefined) {
        // Spikes of ice tear up out of the ground under the target.
        const count = s.strong ? 5 : 3;
        for (let i = 0; i < count; i++) {
          const off = (i - (count - 1) / 2) * 16 * k + range(r, -5, 5) * k;
          pool.spawn({ kind: "spike", x: s.x + off, y: s.ground, max: range(r, 0.6, 0.85), size: range(r, 30, s.strong ? 70 : 48) * k,
            size1: range(r, 6, 10) * k, rot: off * 0.004 + range(r, -0.15, 0.15), color: pick(r, ["#e6f9ff", "#9fe4ff"]), alpha: 0.95 });
        }
      }
      break;
    }
    case "water":
      for (let i = 0; i < pool.n(26 * boost); i++) {
        const a = range(r, -2.6, -0.5);
        const v = range(r, 120, 340) * k;
        pool.spawn({ kind: "drop", x: s.x, y: s.y, vx: Math.cos(a) * v * (r() < 0.5 ? 1 : -1) + s.dir * 80 * k, vy: Math.sin(a) * v, ay: 700 * k, drag: 0.5,
          max: range(r, 0.45, 0.8), size: range(r, 2, 4) * k, color: pick(r, ["#d7ecff", "#2f8bff", "#7fbfff"]) });
      }
      pool.spawn({ kind: "ring", x: s.x, y: s.y, max: 0.5, size: 10 * k, size1: 60 * k, color: "#d7ecff", alpha: 0.6 });
      break;
    case "earth":
      for (let i = 0; i < pool.n(12 * boost); i++) {
        const a = range(r, -2.7, -0.4);
        const v = range(r, 120, 300) * k;
        pool.spawn({ kind: "rock", x: s.x, y: s.y + 10 * k, vx: Math.cos(a) * v + s.dir * 40 * k, vy: Math.sin(a) * v, ay: 820 * k, drag: 0.4,
          max: range(r, 0.6, 1), size: range(r, 3, 8) * k, rot: range(r, 0, 6), vrot: range(r, -10, 10), color: pick(r, ["#8a5a2b", "#c08a4a", "#5e3d1d"]) });
      }
      for (let i = 0; i < pool.n(10); i++) {
        pool.spawn({ kind: "smoke", x: s.x + range(r, -18, 18) * k, y: s.y + 20 * k, vx: range(r, -50, 50) * k, vy: range(r, -40, -5) * k, drag: 1.5,
          max: range(r, 0.8, 1.4), size: 10 * k, size1: range(r, 24, 36) * k, color: "#6b4a28", alpha: 0.45 });
      }
      break;
    case "air":
      for (let i = 0; i < pool.n(22 * boost); i++) {
        const a = (i / 22) * Math.PI * 2;
        const rad = range(r, 8, 30) * k;
        const v = range(r, 160, 300) * k;
        // Tangential launch: the streaks spiral out like a small cyclone.
        pool.spawn({ kind: "spark", x: s.x + Math.cos(a) * rad, y: s.y + Math.sin(a) * rad, vx: -Math.sin(a) * v + s.dir * 60 * k, vy: Math.cos(a) * v - 40 * k, drag: 4,
          max: range(r, 0.3, 0.6), size: 1.4 * k, color: pick(r, ["#ffffff", "#c8f7e8"]), alpha: 0.9 });
      }
      break;
    case "energy":
      for (let i = 0; i < pool.n(18 * boost); i++) {
        const a = range(r, 0, Math.PI * 2);
        const v = range(r, 200, 520) * k;
        pool.spawn({ kind: "spark", x: s.x, y: s.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 6,
          max: range(r, 0.12, 0.3), size: 1.6 * k, color: pick(r, ["#fffbe0", "#ffe14d"]) });
      }
      break;
    case "light":
      for (let i = 0; i < pool.n(16 * boost); i++) {
        const a = (i / 16) * Math.PI * 2 + range(r, -0.1, 0.1);
        const v = range(r, 260, 420) * k;
        pool.spawn({ kind: "spark", x: s.x, y: s.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, drag: 5,
          max: range(r, 0.25, 0.4), size: 2.2 * k, color: "#fffbe8" });
      }
      for (let i = 0; i < pool.n(14); i++) {
        pool.spawn({ kind: "glow", x: s.x + range(r, -20, 20) * k, y: s.y + range(r, -20, 20) * k, vy: range(r, -60, -20) * k, drag: 1,
          max: range(r, 0.6, 1.2), size: range(r, 3, 6) * k, size1: 0, color: "#fff2a8" });
      }
      break;
    case "darkness":
      // Wisps that rush in toward the target, then the burst throws them out.
      for (let i = 0; i < pool.n(20 * boost); i++) {
        const a = range(r, 0, Math.PI * 2);
        const d = range(r, 30, 60) * k;
        pool.spawn({ kind: "glow", x: s.x + Math.cos(a) * d, y: s.y + Math.sin(a) * d, vx: -Math.cos(a) * d * 5, vy: -Math.sin(a) * d * 5, drag: 6,
          max: range(r, 0.4, 0.7), size: range(r, 8, 16) * k, size1: 2 * k, color: pick(r, ["#9b4dff", "#5b1fbf", "#e2c8ff"]), alpha: 0.8 });
      }
      for (let i = 0; i < pool.n(8); i++) {
        pool.spawn({ kind: "smoke", x: s.x, y: s.y, vx: range(r, -60, 60) * k, vy: range(r, -60, 20) * k, drag: 2,
          max: range(r, 0.7, 1.1), size: 10 * k, size1: range(r, 26, 38) * k, color: "#0a0014", alpha: 0.7 });
      }
      break;
    default:
      // Kies conjure nothing: a clean white slash and a few chips of steel.
      for (let i = 0; i < pool.n(8); i++) {
        const a = range(r, -0.5, 0.5) - 0.6 + (s.dir > 0 ? 0 : Math.PI);
        const v = range(r, 200, 380) * k;
        pool.spawn({ kind: "shard", x: s.x, y: s.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, ay: 600 * k,
          max: range(r, 0.35, 0.6), size: range(r, 2, 4) * k, rot: range(r, 0, 6), vrot: range(r, -20, 20), color: "#e8e8ee" });
      }
  }
}

/** The whoosh of a swing that hits nothing. */
export function emitMiss(pool: ParticlePool, r: Rng, x: number, y: number, dir: 1 | -1, scale: number) {
  const k = scale / 100;
  for (let i = 0; i < pool.n(7); i++) {
    pool.spawn({ kind: "spark", x: x - dir * 30 * k, y: y + range(r, -26, 26) * k, vx: dir * range(r, 380, 560) * k, vy: range(r, -20, 20) * k, drag: 4,
      max: range(r, 0.18, 0.3), size: 1.1 * k, color: "#e8e8ee", alpha: 0.7 });
  }
}

/** Embers peeling off a fighter while they dissolve. */
export function emitDissolve(pool: ParticlePool, r: Rng, x: number, y: number, w: number, h: number, element: string | null | undefined, scale: number) {
  const c = ELEMENT_COLOR[elementKey(element)];
  const k = scale / 100;
  pool.spawn({ kind: "glow", x: x + range(r, 0, w), y: y + range(r, 0, h), vx: range(r, -20, 20) * k, vy: range(r, -90, -30) * k, ay: -30 * k, drag: 1,
    max: range(r, 0.7, 1.4), size: range(r, 2.5, 5) * k, size1: 0, color: r() < 0.5 ? c.glow : c.core });
}

/** A lightning arc by midpoint displacement: 2^depth segments, pinned at both ends. */
export function lightningPath(x1: number, y1: number, x2: number, y2: number, r: Rng, depth = 5, roughness = 0.28): number[] {
  let pts = [x1, y1, x2, y2];
  let disp = Math.hypot(x2 - x1, y2 - y1) * roughness;
  for (let d = 0; d < depth; d++) {
    const next: number[] = [];
    for (let i = 0; i < pts.length - 2; i += 2) {
      const ax = pts[i], ay = pts[i + 1], bx = pts[i + 2], by = pts[i + 3];
      const len = Math.hypot(bx - ax, by - ay) || 1;
      const off = (r() - 0.5) * disp;
      // Push the midpoint sideways, across the segment.
      const mx = (ax + bx) / 2 + (-(by - ay) / len) * off;
      const my = (ay + by) / 2 + ((bx - ax) / len) * off;
      next.push(ax, ay, mx, my);
    }
    next.push(pts[pts.length - 2], pts[pts.length - 1]);
    pts = next;
    disp *= 0.55;
  }
  return pts;
}

/** A slow clock for weather gusts. Outside a browser (tests) it stands still. */
const performanceTime = () => (typeof performance !== "undefined" ? performance.now() / 1000 : 0);

/** What falls, floats or blows through each arena, per second of play. */
export function spawnAmbient(pool: ParticlePool, r: Rng, arena: ArenaKind, w: number, h: number) {
  const ground = h * 0.86;
  switch (arena) {
    case "ember":
      pool.spawn({ kind: "glow", x: range(r, 0, w), y: ground + range(r, -4, 10), vx: range(r, -12, 18), vy: range(r, -40, -18), ax: range(r, -6, 6), drag: 0.2,
        max: range(r, 3, 6), size: range(r, 1.2, 2.6), size1: 0.4, color: pick(r, ["#ffb347", "#ff6a1a", "#ffd27a"]), fadeIn: true });
      break;
    case "glacier": {
      // Snow, always: most of it fine and far, some big flakes near, and drifts blown along the ground.
      const gust = Math.sin(performanceTime() * 0.35) * 30 + 30;
      const roll = r();
      if (roll < 0.62) {
        pool.spawn({ kind: "glow", x: range(r, -60, w), y: -6, vx: range(r, 10, 30) + gust, vy: range(r, 22, 44), ax: range(r, -6, 6),
          max: range(r, 5, 9), size: range(r, 0.8, 2), size1: 0.8, color: "#f4fcff", alpha: 0.85, fadeIn: true });
      } else if (roll < 0.86) {
        pool.spawn({ kind: "flake", x: range(r, -60, w), y: -10, vx: range(r, 8, 24) + gust * 1.3, vy: range(r, 30, 56), ax: range(r, -10, 10),
          max: range(r, 4, 7), size: range(r, 2.6, 5), rot: range(r, 0, 6), vrot: range(r, -1.6, 1.6), color: "#f4fcff", alpha: 0.9, fadeIn: true });
      } else {
        pool.spawn({ kind: "glow", x: -20, y: ground - range(r, 0, h * 0.08), vx: range(r, 90, 170) + gust * 2, vy: range(r, -8, 4),
          max: (w + 40) / 130, size: range(r, 4, 9), size1: 12, color: "#eaf7ff", alpha: 0.16, fadeIn: true });
      }
      break;
    }
    case "frost":
      pool.spawn({ kind: "glow", x: range(r, -20, w), y: -6, vx: range(r, 6, 22), vy: range(r, 14, 30), ax: range(r, -4, 4),
        max: range(r, 6, 10), size: range(r, 1, 2.4), size1: 1, color: "#f2fdff", alpha: 0.8, fadeIn: true });
      break;
    case "rain":
    case "storm":
      pool.spawn({ kind: "rain", x: range(r, -40, w), y: -20, vx: 60, vy: range(r, 420, 560),
        max: (ground + 20) / 480, size: range(r, 7, 12), color: arena === "storm" ? "#b7b0ff" : "#9cc3ea", alpha: range(r, 0.25, 0.5) });
      break;
    case "dust":
      pool.spawn({ kind: "glow", x: -10, y: range(r, h * 0.3, ground), vx: range(r, 18, 50), vy: range(r, -6, 6), ax: 0,
        max: w / 30, size: range(r, 1, 2.2), size1: 1, color: "#d4a366", alpha: 0.5, fadeIn: true });
      break;
    case "wind":
      pool.spawn({ kind: "spark", x: -30, y: range(r, h * 0.1, ground), vx: range(r, 260, 420), vy: range(r, -10, 10),
        max: (w + 60) / 320, size: 0.8, color: "#d6fff1", alpha: range(r, 0.2, 0.45) });
      break;
    case "radiant":
      pool.spawn({ kind: "glow", x: range(r, 0, w), y: range(r, h * 0.2, ground), vx: range(r, -6, 6), vy: range(r, -14, -4),
        max: range(r, 3, 6), size: range(r, 1, 2.2), size1: 0.5, color: "#fff2a8", fadeIn: true });
      break;
    case "void":
      pool.spawn({ kind: "glow", x: range(r, 0, w), y: range(r, h * 0.4, ground), vx: range(r, -8, 8), vy: range(r, -12, -2),
        max: range(r, 3, 6), size: range(r, 6, 14), size1: 18, color: "#5b1fbf", alpha: 0.28, fadeIn: true });
      break;
    default:
      pool.spawn({ kind: "glow", x: range(r, 0, w), y: range(r, h * 0.3, ground), vx: range(r, -5, 5), vy: range(r, -4, 2),
        max: range(r, 4, 7), size: range(r, 0.8, 1.6), size1: 0.6, color: "#e9d7d9", alpha: 0.6, fadeIn: true });
  }
}

/** Ambient particles per second, by arena. */
export const AMBIENT_RATE: Record<ArenaKind, number> = {
  ember: 14, frost: 20, glacier: 46, rain: 70, storm: 80, dust: 10, wind: 6, radiant: 8, void: 6, mist: 6,
};
