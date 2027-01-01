// Shapes of /api/game/story, shared by the chapter list and the chapter page.
import type { BattleData } from "../components/BattleArena";

export type StoryAbility = { name: string; description: string; attack: number; defense: number };

/** Who a character is in Part Three. */
export type StorySide = "levi" | "mercy";
export const sideName = (s: StorySide) => (s === "levi" ? "Levi" : "Mercy");

/** `plays` is null where the player chooses. */
export type StoryPart = { part: number; title: string; plays: StorySide | null };

export type StoryCharacter = {
  id: string;
  gamertag: string | null;
  level: number;
  health: number;
  max_health: number;
  energy: { current: number; max: number; next_at: string | null };
  /** Null until it's chosen. */
  side: StorySide | null;
  /** What they conjure: null for a kies warrior or before it's chosen. */
  element?: string | null;
  /** "ice" for Caspian, whose water is refined into ice. */
  mastery?: string | null;
};

export type StoryChapter = {
  chapter_number: number;
  part: number;
  title: string;
  description: string | null;
  unlock_level: number;
  library_url: string | null;
  /** Why it's closed, or null when it's open. */
  locked: string | null;
  completed: boolean;
  missions_total: number;
  missions_mastered: number;
  fights: number;
  ability: StoryAbility | null;
};

export type StoryMission = {
  id: string;
  scene_number: number;
  name: string;
  /** Null until the scene is reached. */
  description: string | null;
  open: boolean;
  energy_cost: number;
  runs: number;
  mastery_runs: number;
  mastered: boolean;
  xp: number;
  currency_min: number;
  currency_max: number;
  boss: { name: string; element: string | null } | null;
};

export type MissionOutcome = {
  mission: { id: string; name: string; runs: number; mastery_runs: number; mastered: boolean; newly_mastered: boolean };
  won: boolean;
  text: string | null;
  xp_gained: number;
  currency_gained: number;
  level_up: { new_level: number; stat_points_gained: number } | null;
  chapter_mastered: { title: string; ability: StoryAbility | null } | null;
  battle: BattleData | null;
};

export const partLabel = (n: number) => `Part ${["One", "Two", "Three"][n - 1] ?? n}`;

export const chapterLabel = (n: number) => (n === 0 ? "Prologue" : `Chapter ${n}`);

/** "+120 attack points, +80 defense points": what an ability is worth, in the units the sheet uses. */
export const abilityWorth = (a: StoryAbility) =>
  [a.attack ? `+${a.attack} attack points` : "", a.defense ? `+${a.defense} defense points` : ""].filter(Boolean).join(", ");
