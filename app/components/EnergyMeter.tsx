import { useEffect, useState } from "react";
import type { StoryCharacter } from "../lib/story";

/**
 * Energy left, and how long until the next point. `onTick` fires when that point is
 * due, so the page can ask the server for the real number instead of guessing it.
 */
export function EnergyMeter({ energy, onTick }: { energy: StoryCharacter["energy"]; onTick?: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  const due = energy.next_at ? new Date(energy.next_at).getTime() : null;

  useEffect(() => {
    if (!due) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [due]);

  const left = due ? Math.max(0, Math.ceil((due - now) / 1000)) : null;
  useEffect(() => {
    if (left !== 0 || !onTick) return;
    // A moment's grace, so the server's clock agrees that the point has landed.
    const t = setTimeout(onTick, 1500);
    return () => clearTimeout(t);
  }, [left, onTick]);

  const pct = energy.max > 0 ? Math.min(100, (energy.current / energy.max) * 100) : 0;
  return (
    <div className="w-40 sm:w-48 shrink-0">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="font-bold text-amber-300">⚡ {energy.current}<span className="text-shade-ash font-normal"> / {energy.max} energy</span></span>
        <span className="text-xs text-shade-ash tabular-nums">
          {left === null ? "full" : `+1 in ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`}
        </span>
      </div>
      <div className="mt-1 h-2 rounded-full bg-shade-black-950 border border-white/10 overflow-hidden" role="progressbar"
        aria-label="Energy" aria-valuemin={0} aria-valuemax={energy.max} aria-valuenow={energy.current}>
        <div className="h-full bg-gradient-to-r from-amber-600 to-amber-300 transition-all duration-500" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}
