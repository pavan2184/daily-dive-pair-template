import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";

test("reliability migration preserves an existing pair and score", () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("../migrations/0001_init.sql", import.meta.url), "utf8"));
  db.exec("INSERT INTO pair (id,owner_id,owner_name,created_at) VALUES (1,11,'First','now')");
  db.exec("INSERT INTO scores VALUES ('2026-11-14',1,122,240,3,'now')");
  db.exec(readFileSync(new URL("../migrations/0002_reliability.sql", import.meta.url), "utf8"));
  assert.equal(db.prepare("SELECT score FROM scores").get().score, 240);
  assert.equal(db.prepare("SELECT owner_name FROM pair").get().owner_name, "First");
  assert.equal(db.prepare("SELECT revision FROM public_revision").get().revision, 0);
  db.exec("UPDATE scores SET score = 250 WHERE game_date = '2026-11-14'");
  assert.equal(db.prepare("SELECT revision FROM public_revision").get().revision, 1);
  db.close();
});
