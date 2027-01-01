import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildTimeline, type Side, type TimelineEvent } from "../lib/battleTimeline";
import { arenaFor, type ArenaKind } from "../lib/battleFx/arena";
import { IMPACT_AT, scheduleTimeline, type Feel } from "../lib/battleFx/feel";
import type { BattleStage } from "../lib/battleFx/stage";

export type Combatant = {
  gamertag: string;
  health_before: number;
  health_after: number;
  max_health: number;
  killed?: boolean;
  element?: string | null;
  /** A refinement past the element, drawn but not scored: "ice" for Caspian's water. */
  mastery?: string | null;
};

export type BattleData = {
  attacker: Combatant;
  defender: Combatant;
  first_striker?: "attacker" | "defender";
  attacker_hits?: number;
  defender_hits?: number;
  attacker_hit_damage?: number;
  defender_hit_damage?: number;
  extra_hit_missed?: boolean;
  attacker_element_multiplier?: number;
  defender_element_multiplier?: number;
  damage_dealt: number;
  damage_to_attacker?: number;
  currency_stolen?: number;
  xp_gained?: number;
  level_up?: { new_level: number } | null;
};

// A health bar that colors by remaining percentage. With `ghost`, a pale bar
// trails behind the real one so a hit reads as a chunk draining away.
export function HpBar({ current, max, ghost = false }: { current: number; max: number; ghost?: boolean }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (current / max) * 100)) : 0;
  const color = pct > 50 ? "bg-green-500" : pct > 20 ? "bg-yellow-500" : "bg-shade-red-600";
  return (
    <div className="relative w-full bg-shade-black-900 rounded-full h-4 neon-border overflow-hidden">
      {ghost && <div className="shade-hp-ghost absolute inset-y-0 left-0 rounded-full bg-white/40" style={{ width: `${pct}%` }} />}
      <div className={`relative h-4 rounded-full transition-all duration-300 ${color}`} style={{ width: `${pct}%` }} />
    </div>
  );
}

// How each element is labelled under a fighter's name. Kies, and anyone without an element, get none.
const ELEMENT_LABEL: Record<string, { glyph: string; label: string }> = {
  fire: { glyph: "🔥", label: "Fire" },
  ice: { glyph: "❄️", label: "Ice" },
  water: { glyph: "💧", label: "Water" },
  earth: { glyph: "🪨", label: "Earth" },
  air: { glyph: "🌪️", label: "Air" },
  energy: { glyph: "⚡", label: "Energy" },
  light: { glyph: "✨", label: "Light" },
  darkness: { glyph: "🌑", label: "Darkness" },
};

type Pop = { id: number; target: Side; kind: "damage" | "miss" | "combo"; text: string; advantage?: boolean };

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

const ratio = (hp: number, max: number) => (max > 0 ? Math.max(0, Math.min(1, hp / max)) : 0);

function FighterInfo({
  name, avatar, hp, maxHp, defeated, role, element, mastery,
}: {
  name: string; avatar?: string | null; hp: number; maxHp: number; defeated?: boolean; role: string; element?: string | null; mastery?: string | null;
}) {
  const el = element && ELEMENT_LABEL[element];
  const iceWeaver = mastery === "ice" && element === "water";
  return (
    <div className="flex-1 text-center min-w-0">
      <p className="text-xs uppercase tracking-widest text-shade-red-400 mb-1">{role}</p>
      <div className="flex items-center justify-center gap-1.5 min-w-0">
        {avatar && (
          <img src={avatar} alt="" className={`w-6 h-6 rounded-full object-cover shrink-0 ${defeated ? "grayscale opacity-50" : ""}`} />
        )}
        <p className="font-bold text-shade-red-100 truncate">{name}</p>
      </div>
      {el && (
        <p className="text-[10px] uppercase tracking-wider text-amber-200/80">
          {el.glyph} {el.label}{iceWeaver && <span className="text-cyan-200"> · ❄️ Ice mastery</span>}
        </p>
      )}
      <div className="mt-2"><HpBar current={hp} max={maxHp} ghost /></div>
      <p className="text-xs text-shade-red-300 mt-1 tabular-nums">
        {Math.max(0, Math.round(hp)).toLocaleString()} / {maxHp.toLocaleString()} HP{defeated ? " 💀" : ""}
      </p>
    </div>
  );
}

// The floating numbers over one fighter on the stage.
function Pops({ pops, left }: { pops: Pop[]; left: string }) {
  return (
    <div className="absolute top-[14%] w-20 h-20 -translate-x-1/2 pointer-events-none" style={{ left }} aria-hidden="true">
      {pops.map((p) => (
        <span key={p.id} className={`shade-pop shade-pop-${p.kind}${p.advantage ? " shade-pop-advantage" : ""}`}>
          {p.text}
        </span>
      ))}
    </div>
  );
}

// The battle arena. A live canvas stage (lib/battleFx) draws the arena and two
// fighters built from shapes, and plays the exchange hit by hit: the striker
// swings, the blow lands with the striker's element (fire, ice shards,
// lightning and the rest), the frame freezes for a moment on a big hit, the
// camera shakes and punches in on a double-damage hit, and the final blow drops
// into slow motion before the loser falls and dissolves. The numbers, health
// bars and timing stay here in React. Tap to skip to the result. Used
// standalone or inside the global battle-result overlay.
export function BattleArena({
  battle, attackerAvatar, arena,
}: { battle: BattleData; attackerAvatar?: string | null; arena?: ArenaKind }) {
  const events = useMemo(() => buildTimeline(battle), [battle]);
  const schedule = useMemo(() => scheduleTimeline(events), [events]);
  const [step, setStep] = useState(-1);          // Index of the last event played.
  const [done, setDone] = useState(false);
  const [pops, setPops] = useState<Pop[]>([]);
  const [run, setRun] = useState(0);             // Bumped by Replay.
  const [stageFailed, setStageFailed] = useState(false);
  const timers = useRef<number[]>([]);
  const nextId = useRef(0);
  const stageHost = useRef<HTMLDivElement>(null);
  const stage = useRef<BattleStage | null>(null);
  const doneRef = useRef(false);

  const clearTimers = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; };
  const later = (ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); };

  const final = useMemo(() => ({
    attackerHp: ratio(battle.attacker.health_after, battle.attacker.max_health),
    defenderHp: ratio(battle.defender.health_after, battle.defender.max_health),
    attackerKilled: !!battle.attacker.killed && battle.attacker.health_after <= 0,
    defenderKilled: !!battle.defender.killed && battle.defender.health_after <= 0,
  }), [battle]);

  // Health shown for each side, after the events played so far.
  const hp = useMemo(() => {
    const h = { attacker: battle.attacker.health_before, defender: battle.defender.health_before };
    if (done) return { attacker: battle.attacker.health_after, defender: battle.defender.health_after };
    for (let i = 0; i <= step && i < events.length; i++) {
      const e = events[i];
      if (e.kind === "hit") h[e.target] = e.hpAfter;
    }
    return h;
  }, [battle, events, step, done]);
  doneRef.current = done;

  // The stage. Loaded in the browser only, so the server render stays light.
  useEffect(() => {
    const host = stageHost.current;
    if (!host) return;
    let cancelled = false;
    let made: BattleStage | null = null;
    import("../lib/battleFx/stage").then(({ BattleStage }) => {
      if (cancelled) return;
      made = BattleStage.create(host, {
        attacker: { element: battle.attacker.element, mastery: battle.attacker.mastery, hp: ratio(battle.attacker.health_before, battle.attacker.max_health) },
        defender: { element: battle.defender.element, mastery: battle.defender.mastery, hp: ratio(battle.defender.health_before, battle.defender.max_health) },
        arena: arena ?? arenaFor(battle.defender.element, battle.attacker.element, { attacker: battle.attacker.mastery, defender: battle.defender.mastery }),
        still: prefersReducedMotion(),
      });
      if (!made) { setStageFailed(true); return; }
      stage.current = made;
      // If the exchange already ended (skipped, or reduced motion), show the end.
      if (doneRef.current) made.finish(final);
    }).catch(() => { if (!cancelled) setStageFailed(true); });
    return () => {
      cancelled = true;
      made?.destroy();
      stage.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [battle, arena]);

  const play = useCallback((e: TimelineEvent, feel: Feel) => {
    const id = () => ++nextId.current;
    const pop = (p: Omit<Pop, "id">) => {
      const pid = id();
      setPops((ps) => [...ps, { ...p, id: pid }]);
      later(1000, () => setPops((ps) => ps.filter((x) => x.id !== pid)));
    };
    // Alternate a downward slash and a thrust through a chain, so a combo reads as a flurry.
    stage.current?.lunge(e.by, e.kind === "hit" ? ((e.chainIndex % 2) as 0 | 1) : 0);

    if (e.kind === "miss") {
      later(IMPACT_AT, () => {
        stage.current?.dodge(e.target, e.by);
        pop({ target: e.target, kind: "miss", text: "MISS" });
      });
      return;
    }

    later(IMPACT_AT, () => {
      stage.current?.impact({
        by: e.by,
        target: e.target,
        element: battle[e.by].element,
        advantage: e.advantage,
        lethal: e.lethal,
        feel,
        hpAfter: ratio(e.hpAfter, battle[e.target].max_health),
      });
      if (e.chainIndex > 0) pop({ target: e.target, kind: "combo", text: `${e.chainIndex + 1}× HIT` });
      pop({ target: e.target, kind: "damage", text: `-${e.damage.toLocaleString()}${e.advantage ? " ×2" : ""}`, advantage: e.advantage });
      setStep((s) => s + 1);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [battle]);

  useEffect(() => {
    clearTimers();
    setPops([]);
    if (prefersReducedMotion() || events.length === 0) {
      setStep(events.length - 1);
      setDone(true);
      doneRef.current = true;
      stage.current?.finish(final);
      return;
    }
    setStep(-1); setDone(false);
    doneRef.current = false;
    stage.current?.reset(
      ratio(battle.attacker.health_before, battle.attacker.max_health),
      ratio(battle.defender.health_before, battle.defender.max_health),
    );
    schedule.items.forEach(({ at, event, feel }) => {
      later(at, () => {
        if (event.kind === "miss") setStep((s) => s + 1);
        play(event, feel);
      });
    });
    later(schedule.end, () => setDone(true));
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, run]);

  const skip = () => {
    if (done) return;
    clearTimers();
    setPops([]);
    setStep(events.length - 1);
    setDone(true);
    doneRef.current = true;
    stage.current?.finish(final);
  };

  const attackerHitsShown = events.filter((e) => e.kind === "hit" && e.by === "attacker").length;
  const defenderHitsShown = events.filter((e) => e.kind === "hit" && e.by === "defender").length;

  return (
    <div
      className="bg-shade-black-700 neon-border rounded-lg p-4 select-none"
      onClick={skip}
      role="group"
      aria-label={`Battle: ${battle.attacker.gamertag} against ${battle.defender.gamertag}`}
    >
      {battle.first_striker && (
        <p className="text-center text-[11px] uppercase tracking-widest text-shade-red-400 mb-2">
          {battle.first_striker === "defender"
            ? `${battle.defender.gamertag} was faster — struck first!`
            : `${battle.attacker.gamertag} was faster — struck first!`}
        </p>
      )}
      <div ref={stageHost} className="relative h-44 sm:h-56 rounded-md overflow-hidden bg-black mb-3">
        {stageFailed && (
          <div className="absolute inset-0 flex items-center justify-around">
            {[battle.attacker, battle.defender].map((c) => (
              <span key={c.gamertag} className={`w-16 h-16 rounded-full silhouette-avatar flex items-center justify-center text-2xl neon-text ${c.killed ? "opacity-40" : ""}`}>
                {(c.gamertag || "?").charAt(0).toUpperCase()}
              </span>
            ))}
          </div>
        )}
        <Pops pops={pops.filter((p) => p.target === "attacker")} left="27%" />
        <Pops pops={pops.filter((p) => p.target === "defender")} left="73%" />
        {!done && (
          <span className="absolute bottom-1.5 left-1/2 -translate-x-1/2 text-[10px] text-shade-ash/80 pointer-events-none">tap to skip</span>
        )}
      </div>
      <div className="flex items-stretch gap-3">
        <FighterInfo
          role={`Attacker${battle.first_striker === "attacker" ? " ⚡" : ""}`}
          name={battle.attacker.gamertag}
          avatar={attackerAvatar}
          element={battle.attacker.element}
          mastery={battle.attacker.mastery}
          hp={hp.attacker}
          maxHp={battle.attacker.max_health}
          defeated={battle.attacker.killed && hp.attacker <= 0}
        />
        <div className="flex flex-col items-center justify-center px-2 min-w-[3.5rem]">
          <span className="text-2xl neon-text-strong">⚔️</span>
          {done && (
            <div className="shade-fade-in flex flex-col items-center">
              <span className="font-bold text-shade-red-500">-{battle.damage_dealt}</span>
              {attackerHitsShown > 1 && (
                <span className="text-[10px] font-bold text-amber-300">{attackerHitsShown}× hits!</span>
              )}
              {(battle.damage_to_attacker ?? 0) > 0 && (
                <span className="text-[10px] text-blue-300 mt-1">
                  counter -{battle.damage_to_attacker}{defenderHitsShown > 1 ? ` (${defenderHitsShown}×)` : ""}
                </span>
              )}
            </div>
          )}
        </div>
        <FighterInfo
          role={`Defender${battle.first_striker === "defender" ? " ⚡" : ""}`}
          name={battle.defender.gamertag}
          element={battle.defender.element}
          mastery={battle.defender.mastery}
          hp={hp.defender}
          maxHp={battle.defender.max_health}
          defeated={battle.defender.killed && hp.defender <= 0}
        />
      </div>
      <div className={`text-center mt-3 text-sm min-h-[2.75rem] ${done ? "shade-fade-in" : "invisible"}`}>
        {battle.defender.killed
          ? <p className="text-shade-red-600 font-bold animate-pulse">💀 {battle.defender.gamertag} was DEFEATED!</p>
          : battle.attacker.killed
            ? <p className="text-shade-red-600 font-bold animate-pulse">💀 {battle.attacker.gamertag} was DEFEATED by the counterattack!</p>
            : <p className="text-shade-red-300">{battle.damage_dealt} dealt vs {battle.damage_to_attacker ?? 0} taken.</p>}
        {(battle.currency_stolen || battle.xp_gained || battle.level_up) && (
          <p className="text-shade-red-400 mt-1">
            {(battle.currency_stolen ?? 0) > 0 && <span>💰 Stole {battle.currency_stolen} • </span>}
            {battle.xp_gained != null && <span>+{battle.xp_gained} XP</span>}
            {battle.level_up && <span className="text-green-500"> • Level up → {battle.level_up.new_level}!</span>}
          </p>
        )}
        {done && events.length > 0 && !prefersReducedMotion() && (
          <button
            type="button"
            onClick={(ev) => { ev.stopPropagation(); setRun((r) => r + 1); }}
            className="mt-1 min-h-11 px-3 py-2 text-xs text-shade-red-300 hover:underline"
          >
            ↻ Replay
          </button>
        )}
      </div>
    </div>
  );
}
