import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { buildTimeline, type Side, type TimelineEvent } from "../lib/battleTimeline";

export type Combatant = {
  gamertag: string;
  health_before: number;
  health_after: number;
  max_health: number;
  killed?: boolean;
  element?: string | null;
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

// What each element's hit looks like. Kies, and anyone without an element, get a plain slash.
const ELEMENT_FX: Record<string, { glyph: string; label: string }> = {
  fire: { glyph: "🔥", label: "Fire" },
  ice: { glyph: "❄️", label: "Ice" },
  water: { glyph: "💧", label: "Water" },
  earth: { glyph: "🪨", label: "Earth" },
  air: { glyph: "🌪️", label: "Air" },
  energy: { glyph: "⚡", label: "Energy" },
  light: { glyph: "✨", label: "Light" },
  darkness: { glyph: "🌑", label: "Darkness" },
};
const fxKey = (el?: string | null) => (el && ELEMENT_FX[el] ? el : "none");

// Pacing, in ms. A chain's follow-up hits come quicker so the combo feels fast.
const START_DELAY = 300;
const FIRST_HIT = 620;
const CHAIN_HIT = 440;
const MISS = 520;
const SIDE_SWITCH = 220;
const IMPACT_AT = 130; // When the blow lands within a lunge.

type Pop = { id: number; target: Side; kind: "damage" | "miss" | "combo"; text: string; advantage?: boolean };
type Burst = { id: number; target: Side; element: string; strong: boolean };

function prefersReducedMotion() {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

function Fighter({
  name, avatar, hp, maxHp, defeated, role, element, avatarRef, pops, bursts,
}: {
  name: string; avatar?: string | null; hp: number; maxHp: number; defeated?: boolean; role: string;
  element?: string | null; avatarRef: RefObject<HTMLDivElement | null>; pops: Pop[]; bursts: Burst[];
}) {
  const el = element && ELEMENT_FX[element];
  return (
    <div className="flex-1 text-center min-w-0">
      <p className="text-xs uppercase tracking-widest text-shade-red-400 mb-1">{role}</p>
      <div className="relative w-20 h-20 mx-auto mb-2">
        <div
          ref={avatarRef}
          className={`w-20 h-20 rounded-full overflow-hidden silhouette-avatar flex items-center justify-center will-change-transform ${defeated ? "grayscale opacity-40" : "breathing-glow"}`}
        >
          {avatar
            ? <img src={avatar} alt={name} className="w-full h-full object-cover" />
            : <span className="text-2xl neon-text">{(name || "?").charAt(0).toUpperCase()}</span>}
        </div>
        {bursts.map((b) => (
          <div key={b.id} className={`shade-fx shade-fx-${b.element}${b.strong ? " shade-fx-strong" : ""}`} aria-hidden="true">
            <span className="shade-fx-ring" />
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <span key={i} className="shade-fx-spark" style={{ ["--a" as string]: `${i * 60 + 15}deg` }} />
            ))}
            {b.element !== "none" && <span className="shade-fx-glyph">{ELEMENT_FX[b.element]?.glyph}</span>}
          </div>
        ))}
        {pops.map((p) => (
          <span
            key={p.id}
            className={`shade-pop shade-pop-${p.kind}${p.advantage ? " shade-pop-advantage" : ""}`}
            aria-hidden="true"
          >
            {p.text}
          </span>
        ))}
      </div>
      <p className="font-bold text-shade-red-100 truncate">{name}</p>
      {el && <p className="text-[10px] uppercase tracking-wider text-amber-200/80">{el.glyph} {el.label}</p>}
      <div className="mt-2"><HpBar current={hp} max={maxHp} ghost /></div>
      <p className="text-xs text-shade-red-300 mt-1 tabular-nums">
        {Math.max(0, Math.round(hp)).toLocaleString()} / {maxHp.toLocaleString()} HP{defeated ? " 💀" : ""}
      </p>
    </div>
  );
}

// The battle arena. Plays the exchange hit by hit: the striker lunges, the
// target shakes and flashes, an element burst goes off, the damage floats up and
// the health bar drains. A chain of extra hits plays one after another, and the
// miss that ended it shows too. Tap to skip to the result. Used standalone or
// inside the global battle-result overlay.
export function BattleArena({ battle, attackerAvatar }: { battle: BattleData; attackerAvatar?: string | null }) {
  const events = useMemo(() => buildTimeline(battle), [battle]);
  const [step, setStep] = useState(-1);          // Index of the last event played.
  const [done, setDone] = useState(false);
  const [pops, setPops] = useState<Pop[]>([]);
  const [bursts, setBursts] = useState<Burst[]>([]);
  const [run, setRun] = useState(0);             // Bumped by Replay.
  const timers = useRef<number[]>([]);
  const nextId = useRef(0);
  const arenaRef = useRef<HTMLDivElement>(null);
  const avatarRefs = { attacker: useRef<HTMLDivElement>(null), defender: useRef<HTMLDivElement>(null) };

  const clearTimers = () => { timers.current.forEach((t) => window.clearTimeout(t)); timers.current = []; };
  const later = (ms: number, fn: () => void) => { timers.current.push(window.setTimeout(fn, ms)); };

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

  const play = useCallback((e: TimelineEvent) => {
    const striker = avatarRefs[e.by].current;
    const target = avatarRefs[e.target].current;
    const dir = e.by === "attacker" ? 1 : -1;
    const id = () => ++nextId.current;
    const pop = (p: Omit<Pop, "id">) => {
      const pid = id();
      setPops((ps) => [...ps, { ...p, id: pid }]);
      later(1000, () => setPops((ps) => ps.filter((x) => x.id !== pid)));
    };

    if (e.kind === "miss") {
      striker?.animate(
        [{ transform: "translateX(0)" }, { transform: `translateX(${dir * 16}px)` }, { transform: "translateX(0)" }],
        { duration: 260, easing: "ease-out" },
      );
      target?.animate(
        [{ transform: "translateX(0)" }, { transform: `translateX(${dir * 10}px)` }, { transform: "translateX(0)" }],
        { duration: 300, delay: 60, easing: "ease-out" },
      );
      later(IMPACT_AT, () => pop({ target: e.target, kind: "miss", text: "MISS" }));
      return;
    }

    striker?.animate(
      [
        { transform: "translateX(0) scale(1)" },
        { transform: `translateX(${dir * 30}px) scale(1.08)`, offset: 0.4 },
        { transform: "translateX(0) scale(1)" },
      ],
      { duration: 320, easing: "cubic-bezier(.2,.8,.3,1)" },
    );
    later(IMPACT_AT, () => {
      target?.animate(
        [
          { transform: "translateX(0)", filter: "brightness(1)" },
          { transform: "translateX(-6px)", filter: "brightness(2.4) saturate(.4)", offset: 0.15 },
          { transform: "translateX(5px)", offset: 0.35 },
          { transform: "translateX(-4px)", offset: 0.55 },
          { transform: "translateX(2px)", offset: 0.75 },
          { transform: "translateX(0)", filter: "brightness(1)" },
        ],
        { duration: 360, easing: "ease-out" },
      );
      const element = fxKey(battle[e.by].element);
      const bid = id();
      setBursts((bs) => [...bs, { id: bid, target: e.target, element, strong: e.advantage }]);
      later(700, () => setBursts((bs) => bs.filter((x) => x.id !== bid)));
      if (e.chainIndex > 0) pop({ target: e.target, kind: "combo", text: `${e.chainIndex + 1}× HIT` });
      pop({ target: e.target, kind: "damage", text: `-${e.damage.toLocaleString()}${e.advantage ? " ×2" : ""}`, advantage: e.advantage });
      setStep((s) => s + 1);
      if (e.lethal) {
        arenaRef.current?.animate(
          [{ transform: "translate(0,0)" }, { transform: "translate(-4px,2px)" }, { transform: "translate(4px,-2px)" },
           { transform: "translate(-2px,1px)" }, { transform: "translate(0,0)" }],
          { duration: 380, easing: "ease-out" },
        );
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [battle]);

  useEffect(() => {
    clearTimers();
    setPops([]); setBursts([]);
    if (prefersReducedMotion() || events.length === 0) {
      setStep(events.length - 1);
      setDone(true);
      return;
    }
    setStep(-1); setDone(false);
    let t = START_DELAY;
    events.forEach((e, i) => {
      const prev = events[i - 1];
      if (prev && prev.by !== e.by) t += SIDE_SWITCH;
      later(t, () => {
        if (e.kind === "miss") setStep((s) => s + 1);
        play(e);
      });
      t += e.kind === "miss" ? MISS : e.kind === "hit" && e.chainIndex > 0 ? CHAIN_HIT : FIRST_HIT;
    });
    later(t, () => setDone(true));
    return clearTimers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, run]);

  const skip = () => {
    if (done) return;
    clearTimers();
    setPops([]); setBursts([]);
    setStep(events.length - 1);
    setDone(true);
  };

  const fighterPops = (s: Side) => pops.filter((p) => p.target === s);
  const fighterBursts = (s: Side) => bursts.filter((b) => b.target === s);
  const attackerHitsShown = events.filter((e) => e.kind === "hit" && e.by === "attacker").length;
  const defenderHitsShown = events.filter((e) => e.kind === "hit" && e.by === "defender").length;

  return (
    <div
      ref={arenaRef}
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
      <div className="flex items-stretch gap-3">
        <Fighter
          role={`Attacker${battle.first_striker === "attacker" ? " ⚡" : ""}`}
          name={battle.attacker.gamertag}
          avatar={attackerAvatar}
          element={battle.attacker.element}
          hp={hp.attacker}
          maxHp={battle.attacker.max_health}
          defeated={battle.attacker.killed && hp.attacker <= 0}
          avatarRef={avatarRefs.attacker}
          pops={fighterPops("attacker")}
          bursts={fighterBursts("attacker")}
        />
        <div className="flex flex-col items-center justify-center px-2 min-w-[3.5rem]">
          <span className="text-2xl neon-text-strong">⚔️</span>
          {done ? (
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
          ) : (
            <span className="text-[10px] text-shade-ash mt-1">tap to skip</span>
          )}
        </div>
        <Fighter
          role={`Defender${battle.first_striker === "defender" ? " ⚡" : ""}`}
          name={battle.defender.gamertag}
          element={battle.defender.element}
          hp={hp.defender}
          maxHp={battle.defender.max_health}
          defeated={battle.defender.killed && hp.defender <= 0}
          avatarRef={avatarRefs.defender}
          pops={fighterPops("defender")}
          bursts={fighterBursts("defender")}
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
            className="mt-1 text-[11px] text-shade-red-400 hover:underline"
          >
            ↻ Replay
          </button>
        )}
      </div>
    </div>
  );
}
