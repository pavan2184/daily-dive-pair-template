import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

export function makeDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON");
  for (const file of ["0001_init.sql", "0002_groups.sql"]) {
    sqlite.exec(readFileSync(new URL(`../migrations/${file}`, import.meta.url), "utf8"));
  }
  const prepare = (sql, params = []) => ({
    bind(...values) { return prepare(sql, values); },
    async first() { return sqlite.prepare(sql).get(...params) ?? null; },
    async all() { return { results: sqlite.prepare(sql).all(...params) }; },
    async run() { const result = sqlite.prepare(sql).run(...params); return { meta: { changes: result.changes } }; },
  });
  return {
    prepare,
    async batch(statements) {
      sqlite.exec("BEGIN");
      try { const results = await Promise.all(statements.map(statement => statement.run())); sqlite.exec("COMMIT"); return results; }
      catch (error) { sqlite.exec("ROLLBACK"); throw error; }
    },
    close() { sqlite.close(); },
    raw: sqlite,
  };
}
