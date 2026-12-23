import { useState } from "react";
import { apiClient } from "../lib/api";
import { sideName, type StorySide } from "../lib/story";

const SIDES: { side: StorySide; from: string; text: string; box: string; name: string }[] = [
  {
    side: "levi",
    from: "From the outside",
    text: "You're nearly thirty-three, with a gold staff, a bad shoulder, and half of a promise left to keep.",
    box: "border-amber-600/60 from-amber-950/40 hover:border-amber-400 focus-visible:outline-amber-400",
    name: "text-amber-200",
  },
  {
    side: "mercy",
    from: "From the inside",
    text: "You're fifteen, lying under an old car at the back of Lord Mercy's head, and you still have one hand.",
    box: "border-indigo-500/60 from-indigo-950/50 hover:border-indigo-300 focus-visible:outline-indigo-300",
    name: "text-indigo-200",
  },
];

/** Part Three: be Levi or Mercy. Two cards to choose from, then one line with the way to change it. */
export function StorySidePicker({ characterId, side, onChange }: { characterId: string; side: StorySide | null; onChange: () => Promise<unknown> | void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (to: StorySide) => {
    setBusy(true);
    setError(null);
    try {
      await apiClient.post(`/game/story/side?character_id=${encodeURIComponent(characterId)}`, { side: to });
      await onChange();
    } catch (e: any) {
      setError(e?.message || "That didn't go through.");
    }
    setBusy(false);
  };

  const other: StorySide = side === "mercy" ? "levi" : "mercy";
  return (
    <div className="space-y-3">
      {side ? (
        <p className="text-sm text-shade-red-200">
          You are <b className={SIDES.find((s) => s.side === side)!.name}>{sideName(side)}</b>.{" "}
          <button onClick={() => choose(other)} disabled={busy} className="text-fuchsia-300 underline underline-offset-2 hover:text-fuchsia-200 disabled:opacity-50">
            Be {sideName(other)} instead
          </button>
        </p>
      ) : (
        <>
          <div>
            <h2 className="text-xl font-bold text-shade-red-100">Who are you?</h2>
            <p className="text-sm text-shade-ash mt-1">
              Every scene from here on is told from both sides. You can change your mind at any time. Each chapter teaches the power of whoever you finish it as.
            </p>
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            {SIDES.map((s) => (
              <button
                key={s.side} onClick={() => choose(s.side)} disabled={busy}
                className={`text-left p-4 rounded-xl border bg-gradient-to-br via-shade-black-900 to-black transition-all focus-visible:outline-2 disabled:opacity-50 ${s.box}`}
              >
                <span className="block text-xs tracking-widest uppercase text-shade-ash">{s.from}</span>
                <span className={`block text-2xl font-bold mt-1 ${s.name}`}>{sideName(s.side)}</span>
                <span className="block text-sm leading-relaxed text-shade-red-100/90 mt-2">{s.text}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {error && <p role="alert" className="text-sm text-shade-red-500">{error}</p>}
    </div>
  );
}
