/**
 * The code-built fighter: a jointed silhouette posed from a few numbers.
 *
 * Pure forward kinematics, so it is tested without a browser. Units are
 * fighter heights: the fighter stands about 1 tall, +x points the way they
 * face and +y points up, with the ground at y = 0. The stage flips and scales
 * it onto the canvas.
 */
export type Vec = { x: number; y: number };

export const BONES = {
  thigh: 0.24,
  shin: 0.25,
  torso: 0.3,
  neck: 0.05,
  head: 0.085,
  upper: 0.16,
  fore: 0.15,
  blade: 0.34,
} as const;

export type RigState = {
  /** Seconds, for breathing. */
  t: number;
  /** Attack progress 0 to 1, or -1 when not attacking. */
  lunge: number;
  /** 0 slashes down, 1 thrusts forward. */
  style: 0 | 1;
  /** Knocked back by a hit, 0 to 1, decaying. */
  recoil: number;
  /** Stepping back from a miss, 0 to 1. */
  dodge: number;
  /** Knockout progress 0 to 1, or -1 while standing. */
  ko: number;
  /** Health left, 0 to 1. Low health slumps the stance and deepens the breathing. */
  hp: number;
};

export type Pose = {
  hip: Vec;
  chest: Vec;
  neck: Vec;
  head: Vec;
  /** Index 0 is the front (weapon) side, 1 the back. */
  knees: [Vec, Vec];
  feet: [Vec, Vec];
  shoulder: Vec;
  elbows: [Vec, Vec];
  hands: [Vec, Vec];
  tip: Vec;
  /** How far toward the opponent the striker has moved, 0 to 1. */
  advance: number;
  /** The blade is mid-swing: the stage draws a trail. */
  swinging: boolean;
};

const clamp01 = (x: number) => Math.max(0, Math.min(1, x));
const easeOut = (x: number) => 1 - (1 - x) * (1 - x) * (1 - x);
const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2);
const easeIn = (x: number) => x * x * x;

const add = (p: Vec, len: number, a: number): Vec => ({ x: p.x + len * Math.cos(a), y: p.y + len * Math.sin(a) });

// Arm angles are absolute directions: 0 points forward, PI/2 up, -PI/2 down.
const GUARD = { upper: -0.95, fore: 0.55, blade: 1.05 };
const SLASH_WIND = { upper: 2.1, fore: 2.55, blade: 2.0 };
const SLASH_HIT = { upper: -0.45, fore: -0.55, blade: -0.95 };
const THRUST_WIND = { upper: -2.5, fore: -2.95, blade: 0.15 };
const THRUST_HIT = { upper: 0.02, fore: 0.0, blade: 0.0 };

export function pose(s: RigState): Pose {
  let windup = 0;
  let swing = 0;
  let advance = 0;
  if (s.lunge >= 0) {
    const p = clamp01(s.lunge);
    if (p < 0.25) {
      windup = easeOut(p / 0.25);
    } else if (p < 0.45) {
      const q = easeOut((p - 0.25) / 0.2);
      windup = 1 - q;
      swing = q;
      advance = q;
    } else {
      const q = easeInOut((p - 0.45) / 0.55);
      swing = 1 - q;
      advance = 1 - q;
    }
  }

  const weak = 1 - clamp01(s.hp);
  const breathe = Math.sin((s.t * 2 * Math.PI) / (2.6 + weak)) * (1 + weak * 1.2);
  const recoil = clamp01(s.recoil);
  const dodge = clamp01(s.dodge);

  const rx = -0.12 * recoil - 0.2 * dodge;
  const hip: Vec = { x: rx, y: 0.46 - 0.035 * swing - 0.006 * breathe - 0.04 * weak };

  // Legs: angles from straight down, positive swings the foot forward.
  const stride = 0.22 + 0.3 * swing + 0.1 * dodge;
  const thigh = [stride, -0.3 - 0.18 * swing - 0.1 * dodge];
  const bend = [0.15 + 0.1 * swing, 0.32];
  const legs = [0, 1].map((i) => {
    const knee: Vec = { x: hip.x + BONES.thigh * Math.sin(thigh[i]), y: hip.y - BONES.thigh * Math.cos(thigh[i]) };
    const a = thigh[i] - bend[i];
    const foot: Vec = { x: knee.x + BONES.shin * Math.sin(a), y: knee.y - BONES.shin * Math.cos(a) };
    return { knee, foot };
  });

  // Torso lean from vertical, positive leans forward.
  const lean = 0.08 + 0.28 * swing - 0.2 * windup - 0.4 * recoil - 0.3 * dodge + 0.15 * weak + 0.02 * breathe;
  const torsoLen = BONES.torso * (1 + 0.012 * breathe);
  const chest: Vec = { x: hip.x + torsoLen * Math.sin(lean), y: hip.y + torsoLen * Math.cos(lean) };
  const headLean = lean * 0.7 - 0.25 * recoil;
  const neck: Vec = { x: chest.x + BONES.neck * Math.sin(headLean), y: chest.y + BONES.neck * Math.cos(headLean) };
  const head: Vec = { x: neck.x + BONES.head * Math.sin(headLean), y: neck.y + BONES.head * Math.cos(headLean) };
  const shoulder: Vec = { x: hip.x + (chest.x - hip.x) * 0.92, y: hip.y + (chest.y - hip.y) * 0.92 };

  const wind = s.style === 1 ? THRUST_WIND : SLASH_WIND;
  const hit = s.style === 1 ? THRUST_HIT : SLASH_HIT;
  const rest = 1 - windup - swing;
  const mix = (k: "upper" | "fore" | "blade") => GUARD[k] * rest + wind[k] * windup + hit[k] * swing;
  const flail = recoil * 0.9 + dodge * 0.4;
  const a0 = { upper: mix("upper") + flail * 0.5, fore: mix("fore") + flail * 0.7, blade: mix("blade") + flail * 0.6 };
  const a1 = { upper: -1.95 + 0.6 * swing - 1.1 * flail + 0.03 * breathe, fore: -1.2 + 0.5 * swing - 1.2 * flail };

  const elbow0 = add(shoulder, BONES.upper, a0.upper);
  const hand0 = add(elbow0, BONES.fore, a0.fore);
  const tip = add(hand0, BONES.blade, a0.blade);
  const elbow1 = add(shoulder, BONES.upper, a1.upper);
  const hand1 = add(elbow1, BONES.fore, a1.fore);

  const out: Pose = {
    hip, chest, neck, head,
    knees: [legs[0].knee, legs[1].knee],
    feet: [legs[0].foot, legs[1].foot],
    shoulder,
    elbows: [elbow0, elbow1],
    hands: [hand0, hand1],
    tip,
    advance,
    swinging: swing > 0.05 && s.lunge >= 0,
  };

  return s.ko >= 0 ? knockout(out, clamp01(s.ko)) : out;
}

/** Every point of a pose, for transforms and bounds. */
export function points(p: Pose): Vec[] {
  return [p.hip, p.chest, p.neck, p.head, ...p.knees, ...p.feet, p.shoulder, ...p.elbows, ...p.hands, p.tip];
}

function mapPose(p: Pose, f: (v: Vec) => Vec): Pose {
  return {
    ...p,
    hip: f(p.hip), chest: f(p.chest), neck: f(p.neck), head: f(p.head),
    knees: [f(p.knees[0]), f(p.knees[1])],
    feet: [f(p.feet[0]), f(p.feet[1])],
    shoulder: f(p.shoulder),
    elbows: [f(p.elbows[0]), f(p.elbows[1])],
    hands: [f(p.hands[0]), f(p.hands[1])],
    tip: f(p.tip),
  };
}

/**
 * The knees buckle, then the whole body tips over backwards and lands flat,
 * with a small bounce. Rotation keeps every bone its length.
 */
function knockout(p: Pose, ko: number): Pose {
  const buckle = easeOut(clamp01(ko / 0.35));
  const drop = 0.16 * buckle;
  // The upper body sinks while the feet stay planted, so the knees fold forward.
  let q = mapPose(p, (v) => ({ x: v.x, y: v.y - drop }));
  q = { ...q, feet: p.feet, knees: [kneeFor(q.hip, p.feet[0]), kneeFor(q.hip, p.feet[1])] };
  const t = clamp01((ko - 0.35) / 0.65);
  const fall = easeIn(Math.min(1, t * 1.15));
  // The legs go slack and straighten out as they go down, so the body lies flat.
  const legs = [0, 1].map((i) => {
    const k = q.knees[i];
    const f = q.feet[i];
    const ta = Math.atan2(k.x - q.hip.x, q.hip.y - k.y);
    const sa = Math.atan2(f.x - k.x, k.y - f.y);
    const rest = i ? -0.06 : 0.06;
    const slack = fall * fall;
    const a1 = ta + (rest - ta) * slack;
    const a2 = sa + (rest - sa) * slack;
    const knee = { x: q.hip.x + BONES.thigh * Math.sin(a1), y: q.hip.y - BONES.thigh * Math.cos(a1) };
    return { knee, foot: { x: knee.x + BONES.shin * Math.sin(a2), y: knee.y - BONES.shin * Math.cos(a2) } };
  });
  q = { ...q, knees: [legs[0].knee, legs[1].knee], feet: [legs[0].foot, legs[1].foot] };
  const bounce = t > 0.87 ? Math.sin(((t - 0.87) / 0.13) * Math.PI) * 0.06 : 0;
  // Tip over until the spine lies flat behind them, whatever their lean was.
  const spine = Math.atan2(q.head.x - q.hip.x, q.head.y - q.hip.y);
  const angle = (spine + Math.PI / 2 - 0.05) * fall - bounce;
  const pivot = { x: Math.min(q.feet[0].x, q.feet[1].x), y: 0 };
  const c = Math.cos(angle);
  const sn = Math.sin(angle);
  q = mapPose(q, (v) => {
    const dx = v.x - pivot.x;
    const dy = v.y - pivot.y;
    return { x: pivot.x + dx * c - dy * sn, y: pivot.y + dx * sn + dy * c };
  });
  // The sword arm drops to the ground with them.
  const flop = fall * 1.1;
  const spin = (v: Vec): Vec => {
    const dx = v.x - q.shoulder.x;
    const dy = v.y - q.shoulder.y;
    return { x: q.shoulder.x + dx * Math.cos(flop) - dy * Math.sin(flop), y: q.shoulder.y + dx * Math.sin(flop) + dy * Math.cos(flop) };
  };
  q = { ...q, elbows: [spin(q.elbows[0]), q.elbows[1]], hands: [spin(q.hands[0]), q.hands[1]], tip: spin(q.tip) };
  // Nothing sinks below the ground, and the body comes to rest on it.
  const minY = Math.min(...points(q).map((v) => v.y), q.head.y - BONES.head);
  const lift = minY < 0 ? minY : minY * fall;
  if (lift !== 0) q = mapPose(q, (v) => ({ x: v.x, y: v.y - lift }));
  return { ...q, advance: 0, swinging: false };
}

/** Two-bone reach from the hip to a planted foot, with the knee bending forward. */
function kneeFor(hip: Vec, foot: Vec): Vec {
  const a = BONES.thigh;
  const b = BONES.shin;
  const dx = foot.x - hip.x;
  const dy = foot.y - hip.y;
  const d = Math.max(1e-6, Math.min(Math.hypot(dx, dy), a + b - 1e-6));
  const dir = { x: dx / d, y: dy / d };
  const cosA = Math.max(-1, Math.min(1, (a * a + d * d - b * b) / (2 * a * d)));
  const sinA = Math.sqrt(1 - cosA * cosA);
  return { x: hip.x + a * (dir.x * cosA - dir.y * sinA), y: hip.y + a * (dir.y * cosA + dir.x * sinA) };
}
