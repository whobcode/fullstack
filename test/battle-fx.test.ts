import { describe, expect, it } from "vitest";
import { buildTimeline, type TimelineEvent } from "../app/lib/battleTimeline";
import {
  CHAIN_HIT, FINAL_BLOW_TAIL, FIRST_HIT, MISS, SIDE_SWITCH, START_DELAY, impactFeel, scheduleTimeline,
} from "../app/lib/battleFx/feel";
import { ARENA_BY_ELEMENT, ARENAS, ELEMENT_COLOR, arenaFor } from "../app/lib/battleFx/arena";
import { BONES, followPose, points, pose, type RigState, type Vec } from "../app/lib/battleFx/rig";
import {
  AMBIENT_RATE, ParticlePool, emitDissolve, emitImpact, emitMiss, lightningPath, spawnAmbient,
} from "../app/lib/battleFx/particles";
import { mulberry32 } from "../app/lib/battleFx/rng";
import { ELEMENTS } from "../workers/src/core/elements";

const hit = (over: Partial<Extract<TimelineEvent, { kind: "hit" }>> = {}): TimelineEvent => ({
  kind: "hit", by: "attacker", target: "defender", damage: 10, hpAfter: 90, chainIndex: 0, advantage: false, lethal: false, ...over,
});

describe("impact feel", () => {
  it("gives a plain hit a light shake and no freeze", () => {
    const f = impactFeel(hit());
    expect(f.hitStopMs).toBe(0);
    expect(f.trauma).toBeGreaterThan(0);
    expect(f.zoom).toBe(1);
    expect(f.slowMo).toBeNull();
  });

  it("freezes the frame and punches in on a double-damage hit", () => {
    const f = impactFeel(hit({ advantage: true }));
    expect(f.hitStopMs).toBeGreaterThan(0);
    expect(f.zoom).toBeGreaterThan(1);
    expect(f.trauma).toBeGreaterThan(impactFeel(hit()).trauma);
  });

  it("slows the final blow down, and it outweighs every other hit", () => {
    const f = impactFeel(hit({ lethal: true }));
    expect(f.slowMo).not.toBeNull();
    expect(f.slowMo!.scale).toBeLessThan(1);
    for (const other of [hit(), hit({ chainIndex: 2 }), hit({ advantage: true })]) {
      expect(f.hitStopMs).toBeGreaterThanOrEqual(impactFeel(other).hitStopMs);
      expect(f.trauma).toBeGreaterThanOrEqual(impactFeel(other).trauma);
    }
  });

  it("barely moves the camera on a miss", () => {
    const f = impactFeel({ kind: "miss", by: "attacker", target: "defender" });
    expect(f.hitStopMs).toBe(0);
    expect(f.slowMo).toBeNull();
  });
});

describe("schedule", () => {
  it("spaces a chain, the miss that ends it and the counter, with hit-stop added in", () => {
    const events = buildTimeline({
      attacker: { health_before: 300, health_after: 280 },
      defender: { health_before: 300, health_after: 240 },
      first_striker: "attacker",
      attacker_hits: 2, attacker_hit_damage: 30, extra_hit_missed: true,
      defender_hits: 1, defender_hit_damage: 20,
      damage_dealt: 60, damage_to_attacker: 20,
    });
    const { items, end } = scheduleTimeline(events);
    expect(items.map((i) => i.event.kind)).toEqual(["hit", "hit", "miss", "hit"]);
    const stop = items[1].feel.hitStopMs;
    expect(items[0].at).toBe(START_DELAY);
    expect(items[1].at).toBe(START_DELAY + FIRST_HIT);
    expect(items[2].at).toBe(START_DELAY + FIRST_HIT + CHAIN_HIT + stop);
    expect(items[3].at).toBe(items[2].at + MISS + SIDE_SWITCH);
    expect(end).toBe(items[3].at + FIRST_HIT);
  });

  it("holds the result back while the final blow plays out", () => {
    const events = buildTimeline({
      attacker: { health_before: 300, health_after: 300 },
      defender: { health_before: 50, health_after: 0 },
      first_striker: "attacker", attacker_hits: 1, attacker_hit_damage: 50, damage_dealt: 50,
    });
    const { items, end } = scheduleTimeline(events);
    expect(items).toHaveLength(1);
    expect(items[0].event.kind === "hit" && items[0].event.lethal).toBe(true);
    expect(end).toBe(START_DELAY + FIRST_HIT + items[0].feel.hitStopMs + FINAL_BLOW_TAIL);
  });

  it("is empty for an exchange with no blows", () => {
    expect(scheduleTimeline([])).toEqual({ items: [], end: START_DELAY });
  });
});

describe("arena", () => {
  it("has an arena and a color for every element", () => {
    for (const el of ELEMENTS) {
      expect(ARENA_BY_ELEMENT[el]).toBeDefined();
      expect(ARENAS[ARENA_BY_ELEMENT[el]]).toBeDefined();
      expect(ELEMENT_COLOR[el]).toBeDefined();
    }
  });

  it("fights on the defender's ground, then the attacker's, then mist", () => {
    expect(arenaFor("ice", "fire")).toBe("frost");
    expect(arenaFor(null, "fire")).toBe("ember");
    expect(arenaFor(null, null)).toBe("mist");
    expect(arenaFor("not-an-element", undefined)).toBe("mist");
  });
});

const dist = (a: Vec, b: Vec) => Math.hypot(a.x - b.x, a.y - b.y);
const base: RigState = { t: 0, lunge: -1, style: 0, recoil: 0, dodge: 0, ko: -1, hp: 1 };

describe("fighter rig", () => {
  const states: RigState[] = [
    base,
    { ...base, t: 1.3 },
    ...[0.1, 0.3, 0.4, 0.6, 0.9].flatMap((lunge) => [{ ...base, lunge }, { ...base, lunge, style: 1 as const }]),
    { ...base, recoil: 1 },
    { ...base, dodge: 1 },
    { ...base, hp: 0.1, t: 2 },
  ];

  it("keeps every bone its length through every move", () => {
    for (const s of states) {
      const p = pose(s);
      expect(dist(p.hip, p.knees[0])).toBeCloseTo(BONES.thigh, 6);
      expect(dist(p.knees[1], p.feet[1])).toBeCloseTo(BONES.shin, 6);
      expect(dist(p.shoulder, p.elbows[0])).toBeCloseTo(BONES.upper, 6);
      expect(dist(p.elbows[1], p.hands[1])).toBeCloseTo(BONES.fore, 6);
      expect(dist(p.hands[0], p.tip)).toBeCloseTo(BONES.blade, 6);
    }
  });

  it("stands about one fighter tall with the feet near the ground", () => {
    const p = pose(base);
    expect(p.head.y + BONES.head).toBeGreaterThan(0.9);
    expect(p.head.y + BONES.head).toBeLessThan(1.1);
    for (const f of p.feet) expect(Math.abs(f.y)).toBeLessThan(0.08);
  });

  it("breathes while idle", () => {
    const a = pose({ ...base, t: 0.2 });
    const b = pose({ ...base, t: 1.5 });
    expect(a.head.y).not.toBeCloseTo(b.head.y, 4);
  });

  it("carries the striker forward at the height of the swing and back again", () => {
    expect(pose({ ...base, lunge: 0.1 }).advance).toBe(0);
    expect(pose({ ...base, lunge: 0.45 }).advance).toBeCloseTo(1, 5);
    expect(pose({ ...base, lunge: 1 }).advance).toBeCloseTo(0, 5);
    expect(pose({ ...base, lunge: 0.4 }).swinging).toBe(true);
    expect(pose(base).swinging).toBe(false);
  });

  it("swings the blade down on a slash and level on a thrust", () => {
    const slash = pose({ ...base, lunge: 0.45, style: 0 });
    const thrust = pose({ ...base, lunge: 0.45, style: 1 });
    expect(slash.tip.y).toBeLessThan(slash.hands[0].y);
    expect(Math.abs(thrust.tip.y - thrust.hands[0].y)).toBeLessThan(0.05);
    expect(thrust.tip.x).toBeGreaterThan(thrust.hands[0].x);
  });

  it("is knocked backward by a hit", () => {
    expect(pose({ ...base, recoil: 1 }).head.x).toBeLessThan(pose(base).head.x);
  });

  it("falls flat on the back when knocked out, never below the ground", () => {
    const standing = pose(base);
    const down = pose({ ...base, ko: 1 });
    expect(down.head.y).toBeLessThan(0.25);
    expect(down.head.x).toBeLessThan(standing.head.x - 0.5);
    for (const v of points(down)) expect(v.y).toBeGreaterThanOrEqual(-1e-9);
    // Halfway, still on the way down.
    const mid = pose({ ...base, ko: 0.6 });
    expect(mid.head.y).toBeLessThan(standing.head.y);
    expect(mid.head.y).toBeGreaterThan(down.head.y);
  });
});

describe("particles", () => {
  it("never grows past its size and reuses slots", () => {
    const pool = new ParticlePool(50);
    const r = mulberry32(1);
    for (let i = 0; i < 20; i++) emitImpact(pool, r, { x: 100, y: 100, dir: 1, element: "fire", strong: true, scale: 100 });
    expect(pool.items).toHaveLength(50);
    expect(pool.count()).toBe(50);
  });

  it("lets every particle die out", () => {
    const pool = new ParticlePool(400);
    const r = mulberry32(2);
    for (const el of [...ELEMENTS, null]) emitImpact(pool, r, { x: 100, y: 100, dir: -1, element: el, strong: false, scale: 80 });
    emitMiss(pool, r, 50, 50, 1, 80);
    emitDissolve(pool, r, 0, 0, 40, 80, "darkness", 80);
    expect(pool.count()).toBeGreaterThan(0);
    for (let i = 0; i < 200; i++) pool.step(1 / 60);
    expect(pool.count()).toBe(0);
  });

  it("makes a burst for every element, bigger on a strong hit", () => {
    for (const el of [...ELEMENTS, null]) {
      const weak = new ParticlePool(400);
      const strong = new ParticlePool(400);
      emitImpact(weak, mulberry32(3), { x: 0, y: 0, dir: 1, element: el, strong: false, scale: 100 });
      emitImpact(strong, mulberry32(3), { x: 0, y: 0, dir: 1, element: el, strong: true, scale: 100 });
      expect(weak.count()).toBeGreaterThan(5);
      expect(strong.count()).toBeGreaterThanOrEqual(weak.count());
    }
  });

  it("throws fewer particles when density drops on a slow phone", () => {
    const full = new ParticlePool(400);
    const low = new ParticlePool(400);
    low.density = 0.5;
    emitImpact(full, mulberry32(4), { x: 0, y: 0, dir: 1, element: "ice", strong: false, scale: 100 });
    emitImpact(low, mulberry32(4), { x: 0, y: 0, dir: 1, element: "ice", strong: false, scale: 100 });
    expect(low.count()).toBeLessThan(full.count());
  });

  it("moves particles under gravity and drag", () => {
    const pool = new ParticlePool(1);
    const p = pool.spawn({ kind: "spark", x: 0, y: 0, vx: 100, vy: 0, ay: 100, drag: 1, max: 5 });
    pool.step(0.1);
    expect(p.x).toBeGreaterThan(0);
    expect(p.y).toBeGreaterThan(0);
    expect(p.vx).toBeLessThan(100);
  });

  it("spawns weather for every arena", () => {
    for (const arena of Object.keys(ARENAS) as (keyof typeof ARENAS)[]) {
      expect(AMBIENT_RATE[arena]).toBeGreaterThan(0);
      const pool = new ParticlePool(5);
      spawnAmbient(pool, mulberry32(5), arena, 360, 200);
      expect(pool.count()).toBe(1);
    }
  });
});

describe("lightning", () => {
  it("runs from one point to the other in 2^depth jagged segments", () => {
    const pts = lightningPath(0, 0, 100, 0, mulberry32(6), 5);
    expect(pts.length).toBe((2 ** 5 + 1) * 2);
    expect(pts.slice(0, 2)).toEqual([0, 0]);
    expect(pts.slice(-2)).toEqual([100, 0]);
    const ys = pts.filter((_, i) => i % 2 === 1);
    expect(Math.max(...ys.map(Math.abs))).toBeGreaterThan(0.5);
    expect(Math.max(...ys.map(Math.abs))).toBeLessThan(40);
  });

  it("is the same bolt for the same seed", () => {
    expect(lightningPath(0, 0, 50, 50, mulberry32(7))).toEqual(lightningPath(0, 0, 50, 50, mulberry32(7)));
  });
});

describe("smoother fighters", () => {
  const moves: RigState[] = [
    ...[0, 0.8, 1.6, 2.4, 3.2, 4, 4.8, 5.6].map((phase) => ({ ...base, walk: 1, phase })),
    { ...base, cast: 1 },
    { ...base, cast: 0.5, walk: 0.5, phase: 1 },
    ...[0.2, 0.5, 0.7].map((lunge) => ({ ...base, lunge, walk: 0.3, phase: 2 })),
  ];

  it("keeps every bone its length while walking and channelling too", () => {
    for (const s of moves) {
      const p = pose(s);
      for (const i of [0, 1] as const) {
        expect(dist(p.hip, p.knees[i])).toBeCloseTo(BONES.thigh, 6);
        expect(dist(p.knees[i], p.feet[i])).toBeCloseTo(BONES.shin, 6);
        expect(dist(p.shoulder, p.elbows[i])).toBeCloseTo(BONES.upper, 6);
        expect(dist(p.elbows[i], p.hands[i])).toBeCloseTo(BONES.fore, 6);
      }
      expect(dist(p.hands[0], p.tip)).toBeCloseTo(BONES.blade, 6);
    }
  });

  it("keeps the feet planted while they stand and breathe", () => {
    const a = pose({ ...base, t: 0.3 });
    const b = pose({ ...base, t: 2.1 });
    for (const i of [0, 1]) {
      expect(a.feet[i].x).toBeCloseTo(b.feet[i].x, 2);
      expect(Math.abs(a.feet[i].y)).toBeLessThan(0.01);
    }
  });

  it("lifts one foot and then the other through a walk", () => {
    const left = pose({ ...base, walk: 1, phase: 0 });
    const right = pose({ ...base, walk: 1, phase: Math.PI });
    expect(left.feet[0].y).toBeGreaterThan(left.feet[1].y);
    expect(right.feet[1].y).toBeGreaterThan(right.feet[0].y);
  });

  it("raises the blade over the head to channel", () => {
    const p = pose({ ...base, cast: 1 });
    expect(p.tip.y).toBeGreaterThan(p.head.y);
  });

  it("carries the blade on past the hit before it returns to guard", () => {
    const hit = pose({ ...base, lunge: 0.45 });
    const through = pose({ ...base, lunge: 0.62 });
    // On a slash the follow-through drives the point further down.
    expect(Math.atan2(through.tip.y - through.hands[0].y, through.tip.x - through.hands[0].x))
      .toBeLessThan(Math.atan2(hit.tip.y - hit.hands[0].y, hit.tip.x - hit.hands[0].x));
  });

  it("moves without jolts: nothing jumps between two close moments of a swing", () => {
    // Speed builds and falls away: no step of the blade is more than a little
    // faster than the one before it, so it never lurches from rest.
    let prev = 0;
    for (let l = 0; l < 0.99; l += 0.01) {
      const a = pose({ ...base, lunge: l });
      const b = pose({ ...base, lunge: l + 0.01 });
      const step = dist(a.tip, b.tip);
      expect(step).toBeLessThan(prev * 2 + 0.02);
      expect(dist(a.head, b.head)).toBeLessThan(0.03);
      prev = step;
    }
  });

  it("lets each joint follow its target a beat behind, and arrive", () => {
    const from = pose(base);
    const to = pose({ ...base, lunge: 0.45 });
    const mid = followPose(from, to, 1 / 60);
    expect(dist(mid.tip, to.tip)).toBeLessThan(dist(from.tip, to.tip));
    expect(dist(mid.tip, to.tip)).toBeGreaterThan(0);
    // The back hand trails more than the blade does.
    const lagTip = dist(mid.tip, to.tip) / (dist(from.tip, to.tip) || 1);
    const lagBack = dist(mid.hands[1], to.hands[1]) / (dist(from.hands[1], to.hands[1]) || 1);
    expect(lagBack).toBeGreaterThan(lagTip);
    let p = from;
    for (let i = 0; i < 120; i++) p = followPose(p, to, 1 / 60);
    expect(dist(p.tip, to.tip)).toBeLessThan(1e-3);
    expect(followPose(from, to, 0)).toBe(from);
  });
});
