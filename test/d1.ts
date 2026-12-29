// D1, near enough, on Node's own SQLite: the real migrations, the real triggers, and
// batch() as one transaction that rolls back whole. Enough to run the game's core
// against the schema it actually ships with.
import { readdirSync, readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

const MIGRATIONS = new URL("../migrations/", import.meta.url);
const SOCIAL_MIGRATIONS = new URL("../social/migrations/", import.meta.url);

function migrated(dir: URL) {
  const sqlite = new DatabaseSync(":memory:");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
    sqlite.exec(readFileSync(new URL(file, dir), "utf8"));
  }
  return sqlite;
}

class Statement {
  constructor(private db: DatabaseSync, private sql: string, private args: SQLInputValue[] = []) {}
  bind(...args: unknown[]) {
    return new Statement(this.db, this.sql, args.map((a) => (typeof a === "boolean" ? Number(a) : a)) as SQLInputValue[]);
  }
  runSync() {
    const results = this.db.prepare(this.sql).all(...this.args).map((r) => ({ ...r }));
    const { changes } = this.db.prepare("SELECT changes() AS changes").get() as { changes: number };
    return { results, success: true, meta: { changes: Number(changes) } };
  }
  async all() { return this.runSync(); }
  async run() { return this.runSync(); }
  async first() { return this.runSync().results[0] ?? null; }
}

/** Any SQLite database, spoken to the way a D1 binding is. */
export function asD1(sqlite: DatabaseSync): D1Database {
  return {
    prepare: (sql: string) => new Statement(sqlite, sql),
    async batch(statements: Statement[]) {
      sqlite.exec("BEGIN");
      try {
        const out = statements.map((s) => s.runSync());
        sqlite.exec("COMMIT");
        return out;
      } catch (e) {
        sqlite.exec("ROLLBACK");
        throw e;
      }
    },
  } as unknown as D1Database;
}

export function freshDb() {
  const sqlite = migrated(MIGRATIONS);
  return { sqlite, db: asD1(sqlite) };
}

/** The social side's database, from its own migrations. */
export const socialDb = () => migrated(SOCIAL_MIGRATIONS);

/** A user with one fresh level-1 character, the way signup makes one. */
export function newCharacter(sqlite: DatabaseSync, over: Record<string, SQLInputValue> = {}) {
  const n = Number((sqlite.prepare("SELECT COUNT(*) AS n FROM users").get() as { n: number }).n);
  const userId = `test-user-${n}`, id = `test-char-${n}`;
  sqlite.prepare("INSERT INTO users (id, email, username) VALUES (?, ?, ?)").run(userId, `${userId}@example.test`, userId);
  const row: Record<string, SQLInputValue> = {
    id, user_id: userId, slot_number: 1, gamertag: `tester${n}`, class: "phoenix", element: "darkness", level: 1, xp: 0,
    hp: 10000, atk: 1000, def: 500, mp: 175, spd: 100, current_health: 10000, max_health: 10000, first_game_access_completed: 1,
    last_health_regen: new Date().toISOString(), last_energy_regen: new Date().toISOString(), last_stamina_regen: new Date().toISOString(),
    ...over,
  };
  const cols = Object.keys(row);
  sqlite.prepare(`INSERT INTO characters (${cols.join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`).run(...Object.values(row));
  return { id, userId };
}
