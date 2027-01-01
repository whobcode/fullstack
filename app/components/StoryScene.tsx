import { useEffect, useRef, useState, type ReactNode } from "react";
import { arenaFor } from "../lib/battleFx/arena";
import type { BattleStage } from "../lib/battleFx/stage";

/**
 * A story scene, played on the same live stage as the battles: the same
 * code-built fighter, arena, weather, particles and shader pass, with the one
 * fighter on their own.
 *
 * - "idle": they stand in their element's ground, breathing, the weather moving.
 * - "scene": they walk in, draw their element in, and strike it out twice.
 * - "mastered": the same, and the last strike lands hard.
 * - "chapter": the same again, then their element erupts around them.
 *
 * Caspian's ice mastery puts every scene of his in the glacier, in falling snow.
 * Reduced motion draws one still frame. Tap to skip to the end.
 */
export type SceneMood = "idle" | "scene" | "mastered" | "chapter";

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

/** When each beat of a scene lands, in milliseconds from the start. */
export const SCENE_BEATS = { walk: 0, channel: 1500, strike: 2450, strike2: 2900, triumph: 3450 } as const;

export function sceneLength(mood: SceneMood) {
  if (mood === "idle") return 0;
  return (mood === "chapter" ? SCENE_BEATS.triumph : SCENE_BEATS.strike2) + 700;
}

export function StoryScene({
  element, mastery, mood, className = "h-40 sm:h-52", label, children,
}: {
  element?: string | null; mastery?: string | null; mood: SceneMood; className?: string; label?: string;
  /** Set over the scene, such as a chapter's title on its banner. */
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const stage = useRef<BattleStage | null>(null);
  const timers = useRef<number[]>([]);
  const [done, setDone] = useState(mood === "idle");
  const [run, setRun] = useState(0);
  const [failed, setFailed] = useState(false);

  const clear = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; };
  const end = () => {
    clear();
    stage.current?.finish({ attackerHp: 1, defenderHp: 1, attackerKilled: false, defenderKilled: false });
    setDone(true);
  };

  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let cancelled = false;
    let made: BattleStage | null = null;
    const still = prefersReducedMotion();
    import("../lib/battleFx/stage").then(({ BattleStage }) => {
      if (cancelled) return;
      made = BattleStage.create(el, {
        attacker: { element, mastery, hp: 1 },
        arena: arenaFor(null, element, { attacker: mastery }),
        still,
      });
      if (!made) { setFailed(true); return; }
      stage.current = made;
      if (still || mood === "idle") { setDone(true); return; }
      const s = made;
      const at = (ms: number, fn: () => void) => timers.current.push(window.setTimeout(fn, ms));
      setDone(false);
      s.walk(-0.75, 0, SCENE_BEATS.channel / 1000);
      at(SCENE_BEATS.channel, () => s.channel(0.8));
      at(SCENE_BEATS.strike, () => s.strikeAir(0));
      at(SCENE_BEATS.strike2, () => s.strikeAir(1, mood !== "scene"));
      if (mood === "chapter") at(SCENE_BEATS.triumph, () => s.triumph());
      at(sceneLength(mood), () => setDone(true));
    }).catch(() => { if (!cancelled) setFailed(true); });
    return () => {
      cancelled = true;
      clear();
      made?.destroy();
      stage.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [element, mastery, mood, run]);

  if (failed) return null;
  return (
    <div
      ref={host}
      onClick={done ? undefined : end}
      className={`relative rounded-md overflow-hidden bg-black select-none ${className}`}
      role={children ? undefined : "img"}
      aria-label={children ? undefined : label ?? "The scene, drawn"}
    >
      {children}
      {!done && (
        <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[10px] text-shade-ash/80 pointer-events-none">tap to skip</span>
      )}
      {done && mood !== "idle" && !prefersReducedMotion() && (
        <button
          type="button"
          onClick={(ev) => { ev.stopPropagation(); setRun((r) => r + 1); }}
          className="absolute bottom-0 right-0 min-h-11 px-3 py-2 text-xs text-shade-red-200 hover:underline shade-fade-in"
        >
          ↻ Replay
        </button>
      )}
    </div>
  );
}
