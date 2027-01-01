/**
 * Arenas and element colors. Every arena is drawn from code: a sky gradient, a
 * horizon line, drifting fog and the weather that fits the element.
 */
export type ArenaKind = "ember" | "frost" | "glacier" | "rain" | "dust" | "wind" | "storm" | "radiant" | "void" | "mist";

export const ARENA_BY_ELEMENT: Record<string, ArenaKind> = {
  fire: "ember",
  ice: "frost",
  water: "rain",
  earth: "dust",
  air: "wind",
  energy: "storm",
  light: "radiant",
  darkness: "void",
};

/**
 * The fight happens on the defender's ground, or the attacker's if the defender has no element.
 * One exception: wherever someone with ice mastery fights (Caspian), on either side, the
 * ground freezes over, and the fight is in the glacier, in falling snow.
 */
export function arenaFor(
  defenderEl?: string | null, attackerEl?: string | null,
  masteries: { attacker?: string | null; defender?: string | null } = {},
): ArenaKind {
  if (masteries.attacker === "ice" || masteries.defender === "ice") return "glacier";
  return (defenderEl && ARENA_BY_ELEMENT[defenderEl]) || (attackerEl && ARENA_BY_ELEMENT[attackerEl]) || "mist";
}

/**
 * The look a fighter's power takes. Water refined into ice (Caspian's mastery) is drawn
 * as "glacial": ice shards, frost and snow, though the chart still scores it as water.
 */
export function visualElement(element?: string | null, mastery?: string | null): string {
  if (mastery === "ice" && element === "water") return "glacial";
  return elementKey(element);
}

export type ArenaLook = {
  sky: [string, string];
  ground: [string, string];
  horizon: string;
  fog: string;
  fogAlpha: number;
  /** Peaks of the horizon line: 0 is flat, 1 is jagged. */
  rough: number;
};

export const ARENAS: Record<ArenaKind, ArenaLook> = {
  ember:   { sky: ["#1a0503", "#4a1206"], ground: ["#2a0a04", "#0c0302"], horizon: "#120302", fog: "#ff5a1f", fogAlpha: 0.1, rough: 0.9 },
  glacier: { sky: ["#0a1a2c", "#5d8fb5"], ground: ["#c7dcec", "#4d6f8a"], horizon: "#2a4a66", fog: "#eaf7ff", fogAlpha: 0.22, rough: 1 },
  frost:   { sky: ["#06121f", "#1d4a66"], ground: ["#1b3346", "#07111a"], horizon: "#0a1d2b", fog: "#cfefff", fogAlpha: 0.14, rough: 0.7 },
  rain:    { sky: ["#040a14", "#13263d"], ground: ["#0d1b2b", "#04080e"], horizon: "#07111c", fog: "#8fb6d9", fogAlpha: 0.16, rough: 0.35 },
  dust:    { sky: ["#140d05", "#4a3014"], ground: ["#3a2610", "#120b04"], horizon: "#1c1207", fog: "#d4a366", fogAlpha: 0.14, rough: 0.55 },
  wind:    { sky: ["#07141a", "#2b5550"], ground: ["#173230", "#061210"], horizon: "#0a1d1b", fog: "#d6fff1", fogAlpha: 0.1, rough: 0.3 },
  storm:   { sky: ["#07060f", "#231c3d"], ground: ["#15122a", "#05040a"], horizon: "#0b0917", fog: "#a99cff", fogAlpha: 0.12, rough: 0.6 },
  radiant: { sky: ["#1a1406", "#5c4a1a"], ground: ["#3a2f12", "#120e04"], horizon: "#1f1908", fog: "#fff2b0", fogAlpha: 0.12, rough: 0.25 },
  void:    { sky: ["#05020a", "#1c0b2e"], ground: ["#12071e", "#030106"], horizon: "#0a0412", fog: "#7a3dff", fogAlpha: 0.18, rough: 0.8 },
  mist:    { sky: ["#070707", "#221618"], ground: ["#1a1112", "#050304"], horizon: "#0d0909", fog: "#c9b3b6", fogAlpha: 0.15, rough: 0.45 },
};

/** Each element's core and glow color. Kies and anyone without an element are "none". */
export const ELEMENT_COLOR: Record<string, { core: string; glow: string; rgb: [number, number, number] }> = {
  fire:     { core: "#ffd27a", glow: "#ff6a1a", rgb: [1, 0.42, 0.1] },
  ice:      { core: "#f2fdff", glow: "#8be9ff", rgb: [0.55, 0.91, 1] },
  water:    { core: "#d7ecff", glow: "#2f8bff", rgb: [0.18, 0.55, 1] },
  // Water refined into ice: colder and brighter than water, deeper than plain ice.
  glacial:  { core: "#f4fcff", glow: "#5fd4ff", rgb: [0.37, 0.83, 1] },
  earth:    { core: "#f1cf9b", glow: "#c08a4a", rgb: [0.75, 0.54, 0.29] },
  air:      { core: "#ffffff", glow: "#c8f7e8", rgb: [0.78, 0.97, 0.91] },
  energy:   { core: "#fffbe0", glow: "#ffe14d", rgb: [1, 0.88, 0.3] },
  light:    { core: "#ffffff", glow: "#fff2a8", rgb: [1, 0.95, 0.66] },
  darkness: { core: "#e2c8ff", glow: "#9b4dff", rgb: [0.61, 0.3, 1] },
  none:     { core: "#ffffff", glow: "#ff3b4a", rgb: [1, 0.23, 0.29] },
};

export const elementKey = (el?: string | null) => (el && ELEMENT_COLOR[el] ? el : "none");
