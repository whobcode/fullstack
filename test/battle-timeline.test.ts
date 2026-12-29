import { describe, expect, it } from "vitest";
import { resolveBattle, type CharacterBattleStats } from "../workers/src/core/storm8-battle-engine";
import { ELEMENTS, type Element } from "../workers/src/core/elements";
import { buildTimeline } from "../app/lib/battleTimeline";

const fighter = (over: Partial<CharacterBattleStats> = {}): CharacterBattleStats => ({
  id: "x", level: 10, char_class: "phoenix", element: "fire",
  attack: 40, defense: 30, speed: 20,
  attack_skill_points: 5, defense_skill_points: 5, health_skill_points: 5,
  current_health: 300, max_health: 300, current_stamina: 10,
  equipment_attack: 0, equipment_defense: 0, usable_clan_members: 0, unbanked_currency: 1000,
  ...over,
});

/** The arena's input, built the way the battle endpoints build it. */
function arenaInput(a: CharacterBattleStats, d: CharacterBattleStats, seed: string) {
  const r = resolveBattle(a, d, seed);
  return {
    r,
    input: {
      attacker: { health_before: a.current_health, health_after: r.attacker_health_after },
      defender: { health_before: d.current_health, health_after: r.defender_health_after },
      first_striker: r.first_striker,
      attacker_hits: r.attacker_hits,
      defender_hits: r.defender_hits,
      attacker_hit_damage: r.attacker_hit_damage,
      defender_hit_damage: r.defender_hit_damage,
      extra_hit_missed: r.extra_hit_missed,
      attacker_element_multiplier: r.attacker_element_multiplier,
      defender_element_multiplier: r.defender_element_multiplier,
      damage_dealt: r.damage_dealt,
      damage_to_attacker: r.damage_to_attacker,
    },
  };
}

describe("battle timeline", () => {
  it("plays every hit the engine rolled and lands on its health totals", () => {
    let chains = 0, misses = 0;
    for (let i = 0; i < 400; i++) {
      const el = (n: number) => ELEMENTS[n % ELEMENTS.length] as Element;
      const a = fighter({ speed: 10 + (i % 50), attack: 20 + (i % 70), element: el(i), current_health: 100 + (i % 300) });
      const d = fighter({ speed: 10 + ((i * 7) % 50), defense: 10 + (i % 40), element: el(i * 3), current_health: 80 + ((i * 13) % 400) });
      const { r, input } = arenaInput(a, d, `seed-${i}`);
      const events = buildTimeline(input);
      const hits = events.filter((e) => e.kind === "hit");

      const dealt = hits.filter((e) => e.by === "attacker").reduce((s, e) => s + (e.kind === "hit" ? e.damage : 0), 0);
      const taken = hits.filter((e) => e.by === "defender").reduce((s, e) => s + (e.kind === "hit" ? e.damage : 0), 0);
      expect(dealt).toBe(r.damage_dealt);
      expect(taken).toBe(r.damage_to_attacker);

      // Never more swings than the engine rolled, and the faster side goes first.
      expect(hits.filter((e) => e.by === "attacker").length).toBeLessThanOrEqual(r.attacker_hits);
      expect(hits.filter((e) => e.by === "defender").length).toBeLessThanOrEqual(r.defender_hits);
      if (hits.length) expect(hits[0].by).toBe(r.first_striker);

      if (hits.some((e) => e.kind === "hit" && e.chainIndex > 0)) chains++;
      if (events.some((e) => e.kind === "miss")) misses++;
    }
    // The sample really exercises chains and broken chains.
    expect(chains).toBeGreaterThan(20);
    expect(misses).toBeGreaterThan(20);
  });

  it("stops a chain at the killing blow and gives the dead no swing back", () => {
    const events = buildTimeline({
      attacker: { health_before: 200, health_after: 200 },
      defender: { health_before: 90, health_after: 0 },
      first_striker: "attacker", attacker_hits: 4, defender_hits: 0,
      attacker_hit_damage: 40, defender_hit_damage: 25, extra_hit_missed: false,
      damage_dealt: 90, damage_to_attacker: 0,
    });
    expect(events.map((e) => (e.kind === "hit" ? e.damage : "miss"))).toEqual([40, 40, 10]);
    expect(events.at(-1)).toMatchObject({ kind: "hit", lethal: true, hpAfter: 0 });
  });

  it("shows the miss that broke the chain, then the counter", () => {
    const events = buildTimeline({
      attacker: { health_before: 200, health_after: 170 },
      defender: { health_before: 300, health_after: 220 },
      first_striker: "attacker", attacker_hits: 2, defender_hits: 1,
      attacker_hit_damage: 40, defender_hit_damage: 30, extra_hit_missed: true,
      attacker_element_multiplier: 2, damage_dealt: 80, damage_to_attacker: 30,
    });
    expect(events.map((e) => `${e.kind}:${e.by}`)).toEqual(["hit:attacker", "hit:attacker", "miss:attacker", "hit:defender"]);
    expect(events[0]).toMatchObject({ advantage: true, chainIndex: 0 });
    expect(events[1]).toMatchObject({ chainIndex: 1 });
  });

  it("still plays battles from before the per-hit fields existed", () => {
    const events = buildTimeline({
      attacker: { health_before: 100, health_after: 100 },
      defender: { health_before: 100, health_after: 70 },
      attacker_hits: 3, damage_dealt: 30,
    });
    expect(events.filter((e) => e.kind === "hit").reduce((s, e) => s + (e.kind === "hit" ? e.damage : 0), 0)).toBe(30);
  });

  it("is empty when nothing happened", () => {
    expect(buildTimeline({
      attacker: { health_before: 100, health_after: 100 },
      defender: { health_before: 20, health_after: 20 },
      attacker_hits: 0, defender_hits: 0, damage_dealt: 0, damage_to_attacker: 0,
    })).toEqual([]);
  });
});
