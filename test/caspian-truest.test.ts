import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { freshDb, newCharacter } from "./d1";
import { masteryFor } from "../workers/src/core/mastery";
import { elementMultiplier } from "../workers/src/core/elements";
import { loadStory, storyElement } from "../workers/src/core/story";
import { arenaFor, visualElement, ARENAS, ELEMENT_COLOR } from "../app/lib/battleFx/arena";
import { ParticlePool, emitImpact } from "../app/lib/battleFx/particles";
import { mulberry32 } from "../app/lib/battleFx/rng";

const CASPIAN = "fda63793-7d12-4f9c-aac4-8a17757294b8";
const TRUEST = "58d6fbcc-eef3-47d5-991a-8072830513c3";
const migration = readFileSync(new URL("../migrations/0042_caspian_truest_elements.sql", import.meta.url), "utf8");

describe("Caspian and Truest's elements", () => {
  it("makes Caspian water and Truest fire, and leaves everyone else alone", () => {
    const { sqlite } = freshDb();
    newCharacter(sqlite, { id: CASPIAN, gamertag: "Caspian", class: "dragon", element: null });
    newCharacter(sqlite, { id: TRUEST, gamertag: "truest", class: "phoenix", element: null });
    const other = newCharacter(sqlite, { element: null });
    sqlite.exec(migration);
    const el = (id: string) => (sqlite.prepare("SELECT element FROM characters WHERE id = ?").get(id) as { element: string | null }).element;
    expect(el(CASPIAN)).toBe("water");
    expect(el(TRUEST)).toBe("fire");
    expect(el(other.id)).toBeNull();
  });

  it("never gives an element to a kies warrior", () => {
    const { sqlite } = freshDb();
    newCharacter(sqlite, { id: CASPIAN, class: "kies", element: null });
    sqlite.exec(migration);
    expect((sqlite.prepare("SELECT element FROM characters WHERE id = ?").get(CASPIAN) as { element: null }).element).toBeNull();
  });
});

describe("Caspian's ice mastery", () => {
  it("belongs to Caspian's water and nobody else's", () => {
    expect(masteryFor(CASPIAN, "water")).toBe("ice");
    expect(masteryFor(CASPIAN, "fire")).toBeNull();
    expect(masteryFor(TRUEST, "fire")).toBeNull();
    expect(masteryFor("someone-else", "water")).toBeNull();
    expect(masteryFor(null, "water")).toBeNull();
  });

  it("is still water to the element chart: it changes the look, not the score", () => {
    expect(elementMultiplier({ element: "water", class: "dragon" }, { element: "fire", class: "phoenix" })).toBe(2);
    expect(elementMultiplier({ element: "ice", class: "dragon" }, { element: "water", class: "dragon" })).toBe(2);
  });

  it("stays out of Story Mode: there his water is plain water", async () => {
    const { sqlite, db } = freshDb();
    newCharacter(sqlite, { id: CASPIAN, class: "dragon", element: "water" });
    const { character } = await loadStory(db, CASPIAN);
    expect(storyElement(character!)).toEqual({ element: "water", mastery: null });
    const kies = newCharacter(sqlite, { class: "kies", element: "fire" });
    const k = await loadStory(db, kies.id);
    expect(storyElement(k.character!)).toEqual({ element: null, mastery: null });
  });

  it("puts any fight with Caspian in it, on either side, in the glacier", () => {
    expect(arenaFor("fire", "water", { attacker: "ice" })).toBe("glacier");
    expect(arenaFor("water", "earth", { defender: "ice" })).toBe("glacier");
    expect(arenaFor(null, "water", { attacker: "ice" })).toBe("glacier");
    expect(arenaFor("water", "fire")).toBe("rain");
    expect(ARENAS.glacier).toBeDefined();
  });

  it("draws his water as ice, and only his", () => {
    expect(visualElement("water", "ice")).toBe("glacial");
    expect(visualElement("water", null)).toBe("water");
    expect(visualElement("fire", "ice")).toBe("fire");
    expect(visualElement(null, null)).toBe("none");
    expect(ELEMENT_COLOR.glacial).toBeDefined();
  });

  it("raises ice spikes out of the ground when he lands a hit", () => {
    const pool = new ParticlePool(400);
    emitImpact(pool, mulberry32(9), { x: 100, y: 50, dir: 1, element: "glacial", strong: true, scale: 100, ground: 120 });
    const spikes = pool.items.filter((p) => p.alive && p.kind === "spike");
    expect(spikes.length).toBe(5);
    for (const s of spikes) expect(s.y).toBe(120);
    expect(pool.items.some((p) => p.alive && p.kind === "flake")).toBe(true);
    expect(pool.items.some((p) => p.alive && p.kind === "shard")).toBe(true);
  });
});
