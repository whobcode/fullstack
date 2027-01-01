/**
 * How each blow should feel, and when each one plays.
 *
 * Pure, so the pacing is tested without a browser. The arena's timers and the
 * canvas stage both read from here, which keeps the floating numbers and the
 * drawn impact in step even when a big hit freezes the frame for a moment or
 * the final blow drops into slow motion.
 */
import type { TimelineEvent } from "../battleTimeline";

// Pacing, in ms. A chain's follow-up hits come quicker so the combo feels fast.
export const START_DELAY = 300;
export const FIRST_HIT = 620;
export const CHAIN_HIT = 440;
export const MISS = 520;
export const SIDE_SWITCH = 220;
/** When the blow lands within a lunge. */
export const IMPACT_AT = 130;
/** Extra time the knockout plays out, in slow motion, before the result shows. */
export const FINAL_BLOW_TAIL = 1200;

export type Feel = {
  /** The whole frame freezes this long when the blow lands. */
  hitStopMs: number;
  /** Camera shake, 0 to 1. Shake grows with the square of this. */
  trauma: number;
  /** Camera punch-in on the target. 1 means none. */
  zoom: number;
  /** A screen flash, 0 to 1. */
  flash: number;
  /** The final blow plays slowed down. */
  slowMo: { scale: number; ms: number } | null;
};

const NONE: Feel = { hitStopMs: 0, trauma: 0, zoom: 1, flash: 0, slowMo: null };

export function impactFeel(e: TimelineEvent): Feel {
  if (e.kind === "miss") return { ...NONE, trauma: 0.08 };
  let f: Feel = { ...NONE, trauma: 0.25, flash: 0.1 };
  if (e.chainIndex > 0) f = { ...f, hitStopMs: 45, trauma: 0.32 };
  // An element advantage doubles the hit: that is Shade's critical hit.
  if (e.advantage) f = { ...f, hitStopMs: Math.max(f.hitStopMs, 95), trauma: 0.6, zoom: 1.12, flash: 0.28 };
  if (e.lethal) {
    f = {
      ...f,
      hitStopMs: 140,
      trauma: Math.max(f.trauma, 0.75),
      zoom: Math.max(f.zoom, 1.16),
      flash: Math.max(f.flash, 0.32),
      slowMo: { scale: 0.3, ms: 900 },
    };
  }
  return f;
}

export type ScheduledEvent = { at: number; event: TimelineEvent; feel: Feel };

/** When each event starts, and when the whole exchange is over. */
export function scheduleTimeline(events: TimelineEvent[]): { items: ScheduledEvent[]; end: number } {
  const items: ScheduledEvent[] = [];
  let t = START_DELAY;
  events.forEach((e, i) => {
    const prev = events[i - 1];
    if (prev && prev.by !== e.by) t += SIDE_SWITCH;
    const feel = impactFeel(e);
    items.push({ at: t, event: e, feel });
    const base = e.kind === "miss" ? MISS : e.chainIndex > 0 ? CHAIN_HIT : FIRST_HIT;
    t += base + feel.hitStopMs + (feel.slowMo ? FINAL_BLOW_TAIL : 0);
  });
  return { items, end: t };
}
