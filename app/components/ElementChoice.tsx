import { useEffect, useRef, useState } from "react";
import { apiClient } from "../lib/api";
import { useAuth } from "../lib/AuthContext";
import { useActiveCharacter } from "../lib/ActiveCharacterContext";

/**
 * The one-time choice for characters made before elements existed. Each was
 * given a random element to carry until now; here the player keeps it, picks
 * another, or changes class as well. Shown once per waiting character, on the
 * first game page they open.
 */
type Pending = { id: string; gamertag: string | null; class: string; element: string | null; level: number };

const ELEMENTS = [
  { id: "light", label: "Light", glyph: "✨" },
  { id: "darkness", label: "Darkness", glyph: "🌑" },
  { id: "air", label: "Air", glyph: "🌪️" },
  { id: "fire", label: "Fire", glyph: "🔥" },
  { id: "water", label: "Water", glyph: "💧" },
  { id: "earth", label: "Earth", glyph: "🪨" },
  { id: "energy", label: "Energy", glyph: "⚡" },
  { id: "ice", label: "Ice", glyph: "❄️" },
] as const;

const CLASSES = [
  { id: "phoenix", label: "Phoenix Rider" },
  { id: "dphoenix", label: "Dark Phoenix Rider" },
  { id: "dragon", label: "Dragon Rider" },
  { id: "ddragon", label: "Dark Dragon Rider" },
  { id: "kies", label: "Kies Warrior" },
] as const;

const label = (el: string | null) => ELEMENTS.find((e) => e.id === el)?.label ?? "no element";

export function ElementChoiceGate() {
  const { isAuthenticated } = useAuth();
  const { refresh } = useActiveCharacter();
  const [queue, setQueue] = useState<Pending[]>([]);

  useEffect(() => {
    if (!isAuthenticated) return;
    let live = true;
    apiClient.get<{ data: Pending[] }>("/game/element-choice")
      .then((r) => { if (live) setQueue(r.data ?? []); })
      .catch(() => { /* Nothing waiting, or the game is unreachable: either way, nothing to show. */ });
    return () => { live = false; };
  }, [isAuthenticated]);

  const current = queue[0];
  if (!current) return null;
  return (
    <ChoiceDialog
      key={current.id} character={current} left={queue.length - 1}
      onDone={async () => { setQueue((q) => q.slice(1)); await refresh(); }}
    />
  );
}

function ChoiceDialog({ character: ch, left, onDone }: { character: Pending; left: number; onDone: () => Promise<void> }) {
  const [cls, setCls] = useState(ch.class);
  const [element, setElement] = useState<string | null>(ch.element ?? (ch.class === "kies" ? null : "fire"));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { heading.current?.focus(); }, []);

  const kies = cls === "kies";
  const changing = cls !== ch.class;
  const chosen = kies ? null : element ?? "fire";
  const unchanged = !changing && chosen === ch.element;

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiClient.post("/game/element-choice", { characterId: ch.id, class: cls, element: chosen });
      await onDone();
    } catch (e: any) {
      setError(e?.message || "That didn't save. Nothing changed, so you can try again.");
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/80 backdrop-blur-sm p-0 sm:p-4">
      <div
        role="dialog" aria-modal="true" aria-labelledby="element-choice-title"
        className="shade-fade-in w-full sm:max-w-lg max-h-[92dvh] overflow-y-auto overscroll-contain bg-shade-black-900 border border-fuchsia-800/60 rounded-t-2xl sm:rounded-2xl p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-4"
      >
        <div>
          <h2 id="element-choice-title" ref={heading} tabIndex={-1} className="text-2xl font-bold neon-text focus:outline-none">
            {ch.gamertag ?? "Your character"} can choose an element
          </h2>
          <p className="text-sm text-shade-red-200/90 mt-2 leading-relaxed">
            Elements came to the game after {ch.gamertag ?? "this character"} was made, so it has carried {label(ch.element)} until now.
            Keep it, or choose another. You can change class here too, just this once.
          </p>
        </div>

        {!kies && (
          <fieldset>
            <legend className="text-sm font-bold text-shade-red-100 mb-2">Element</legend>
            <div className="grid grid-cols-4 gap-2">
              {ELEMENTS.map((e) => (
                <button
                  key={e.id} type="button" onClick={() => setElement(e.id)} aria-pressed={chosen === e.id}
                  className={`min-h-14 py-2 rounded-lg border text-sm transition-colors focus-visible:outline-2 focus-visible:outline-fuchsia-400 ${
                    chosen === e.id ? "border-fuchsia-400 bg-fuchsia-900/40 text-white" : "border-white/10 bg-black/40 text-shade-red-200 hover:border-fuchsia-600/70"
                  }`}
                >
                  <span aria-hidden="true" className="block text-lg">{e.glyph}</span>{e.label}
                </button>
              ))}
            </div>
          </fieldset>
        )}

        <div>
          <label htmlFor="element-choice-class" className="block text-sm font-bold text-shade-red-100 mb-2">Class</label>
          <select
            id="element-choice-class" value={cls} onChange={(e) => setCls(e.target.value)}
            className="w-full min-h-11 p-2 rounded-lg text-base bg-shade-black-950 border border-shade-red-800/50 text-shade-red-100 focus:outline-none focus:ring-2 focus:ring-shade-red-500"
          >
            {CLASSES.map((c) => <option key={c.id} value={c.id}>{c.label}{c.id === ch.class ? " (now)" : ""}</option>)}
          </select>
          <p className="text-xs text-shade-ash mt-2 leading-relaxed">
            {kies
              ? "A kies warrior conjures nothing: no element helps or hurts them. "
              : ""}
            {changing
              ? `Level ${ch.level}, your XP and your abilities stay. Your stat points come back to you to spend again on the new class.`
              : "Keeping your class changes nothing else."}
          </p>
        </div>

        {error && <p className="text-sm text-shade-red-400" role="alert">{error}</p>}

        <div className="flex items-center justify-between gap-3 pt-1">
          <p className="text-xs text-shade-ash">{left > 0 ? `${left} more ${left === 1 ? "character" : "characters"} after this` : ""}</p>
          <button
            type="button" onClick={save} disabled={busy} aria-busy={busy}
            className="min-h-11 px-5 py-2.5 rounded-lg font-bold text-white bg-gradient-to-r from-fuchsia-800 to-fuchsia-600 hover:from-fuchsia-700 hover:to-fuchsia-500 active:scale-[.97] transition-transform aria-busy:cursor-progress"
          >
            {busy ? "Saving…" : unchanged ? (ch.element ? `Keep ${label(ch.element)}` : "Keep as it is") : changing ? "Change class and save" : `Choose ${label(chosen)}`}
          </button>
        </div>
      </div>
    </div>
  );
}
