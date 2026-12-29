/**
 * Turns a resolved battle into the hits the arena plays, one after another.
 *
 * The engine resolves the whole exchange at once: the faster fighter's chain of
 * hits (each the same size, up to five), then the slower one's single swing if
 * they are still standing. This rebuilds that order so every roll is visible:
 * each hit in the chain, and the miss that ended it when an extra-hit roll
 * failed. Pure, so it is tested without a browser.
 */

export type Side = "attacker" | "defender";

export type TimelineInput = {
  attacker: { health_before: number; health_after: number };
  defender: { health_before: number; health_after: number };
  first_striker?: Side;
  attacker_hits?: number;
  defender_hits?: number;
  attacker_hit_damage?: number;
  defender_hit_damage?: number;
  extra_hit_missed?: boolean;
  attacker_element_multiplier?: number;
  defender_element_multiplier?: number;
  damage_dealt: number;
  damage_to_attacker?: number;
};

export type TimelineEvent =
  | {
      kind: "hit";
      by: Side;
      target: Side;
      damage: number;
      /** Target's health once this hit lands. */
      hpAfter: number;
      /** 0 for the first hit of a chain, 1 for the second… */
      chainIndex: number;
      /** The element chart doubled this hit. */
      advantage: boolean;
      lethal: boolean;
    }
  | { kind: "miss"; by: Side; target: Side };

const other = (s: Side): Side => (s === "attacker" ? "defender" : "attacker");

export function buildTimeline(b: TimelineInput): TimelineEvent[] {
  const first: Side = b.first_striker ?? "attacker";
  const hp: Record<Side, number> = {
    attacker: Math.max(0, b.attacker.health_before),
    defender: Math.max(0, b.defender.health_before),
  };
  const finalHp: Record<Side, number> = {
    attacker: Math.max(0, b.attacker.health_after),
    defender: Math.max(0, b.defender.health_after),
  };
  const hits: Record<Side, number> = {
    attacker: Math.max(0, b.attacker_hits ?? (b.damage_dealt > 0 ? 1 : 0)),
    defender: Math.max(0, b.defender_hits ?? ((b.damage_to_attacker ?? 0) > 0 ? 1 : 0)),
  };
  const total: Record<Side, number> = {
    attacker: Math.max(0, b.damage_dealt),
    defender: Math.max(0, b.damage_to_attacker ?? 0),
  };
  const perHit: Record<Side, number> = {
    attacker: b.attacker_hit_damage ?? (hits.attacker ? Math.ceil(total.attacker / hits.attacker) : 0),
    defender: b.defender_hit_damage ?? (hits.defender ? Math.ceil(total.defender / hits.defender) : 0),
  };
  const advantage: Record<Side, boolean> = {
    attacker: (b.attacker_element_multiplier ?? 1) > 1,
    defender: (b.defender_element_multiplier ?? 1) > 1,
  };

  const events: TimelineEvent[] = [];
  for (const by of [first, other(first)]) {
    const target = other(by);
    if (hp[by] <= 0) break; // Killed by the first chain: no swing back.
    let landed = 0;
    for (let i = 0; i < hits[by] && hp[target] > 0; i++) {
      const before = hp[target];
      const isLast = i === hits[by] - 1;
      // Land exactly on the server's number: the last hit absorbs any rounding.
      let after = isLast ? finalHp[target] : Math.max(finalHp[target], before - perHit[by]);
      if (after > before) after = before;
      hp[target] = after;
      events.push({
        kind: "hit", by, target, damage: before - after, hpAfter: after,
        chainIndex: i, advantage: advantage[by], lethal: after === 0,
      });
      landed++;
      if (after === 0) break;
    }
    // Only the faster fighter rolls for extra hits; a failed roll ends the chain.
    if (by === first && b.extra_hit_missed && landed > 0 && hp[target] > 0) {
      events.push({ kind: "miss", by, target });
    }
  }
  return events;
}
