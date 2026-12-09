import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers.mjs";
import { createPair, getPairByOwner, getPairBySlug, getPairByConnection, setPairConnection, setCandidate, approveCandidate, joinPair, savePairScore, getPairMonth, getPairSummary, getPairRevision, correctPairScore, deletePair } from "../src/store.mjs";

test("two pairs keep scores, revisions, and corrections separate", async () => {
  const db = makeDb();
  const a = await createPair(db, 11, "Alice", "slug-a", "now");
  const b = await createPair(db, 33, "Cara", "slug-b", "now");
  assert.equal(a.id !== b.id, true);
  assert.equal((await getPairByOwner(db, 11)).slug, "slug-a");
  assert.equal((await getPairBySlug(db, "slug-b")).owner_id, 33);
  await setPairConnection(db, a.id, "connection-a", true);
  await setPairConnection(db, b.id, "connection-b", true);
  assert.equal((await getPairByConnection(db, "connection-b")).id, b.id);
  await setCandidate(db, a.id, 22, "Bob", "now");
  await setCandidate(db, b.id, 44, "Dan", "now");
  const tokenA = await approveCandidate(db, a.id, 22, "invite-a");
  const tokenB = await approveCandidate(db, b.id, 44, "invite-b");
  assert.equal(tokenA, "invite-a");
  assert.equal(tokenB, "invite-b");
  assert.equal(await joinPair(db, "invite-a", 22, "2026-11-14", 50), "joined");
  assert.equal(await joinPair(db, "invite-b", 44, "2026-11-14", 50), "joined");
  assert.equal(await savePairScore(db, a.id, { gameDate: "2026-11-14", playerSlot: 1, diveNumber: 122, score: 200, messageId: 5 }, "now"), "recorded");
  assert.equal(await savePairScore(db, b.id, { gameDate: "2026-11-14", playerSlot: 1, diveNumber: 122, score: 300, messageId: 5 }, "now"), "recorded");
  assert.equal((await getPairMonth(db, a.id, "2026-11"))[0].score, 200);
  assert.equal((await getPairMonth(db, b.id, "2026-11"))[0].score, 300);
  assert.equal((await getPairSummary(db, a.id)).points[0], 200);
  assert.equal((await getPairSummary(db, b.id)).points[0], 300);
  const revisionB = await getPairRevision(db, b.id);
  await correctPairScore(db, a.id, "2026-11-14", 1, 250, 8, "now");
  assert.equal(await getPairRevision(db, b.id), revisionB);
  assert.equal((await getPairMonth(db, a.id, "2026-11"))[0].score, 250);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM score_corrections WHERE pair_id = ?").get(a.id).n, 1);
  assert.equal(await savePairScore(db, a.id, { gameDate: "2026-11-14", playerSlot: 1, diveNumber: 122, score: 270, messageId: 9 }, "now"), "conflict");
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM score_conflicts WHERE pair_id = ?").get(a.id).n, 1);
  assert.equal(db.raw.prepare("SELECT COUNT(*) AS n FROM score_conflicts WHERE pair_id = ?").get(b.id).n, 0);
  await deletePair(db, a.id);
  assert.equal(await getPairBySlug(db, "slug-a"), null);
  assert.equal((await getPairMonth(db, b.id, "2026-11"))[0].score, 300);
  await deletePair(db, b.id);
  const replacement = await createPair(db, 55, "Eve", "slug-c", "later");
  assert.ok(replacement.id > b.id, "deleted pair IDs must never be reused by old confirmation buttons");
  db.close();
});

test("partner identity, owner confirmation, and capacity are required", async () => {
  const db = makeDb();
  const a = await createPair(db, 11, "Alice", "slug-a", "now");
  assert.equal((await createPair(db, 11, "Alice", "other-slug", "now")).id, a.id);
  await setPairConnection(db, a.id, "connection-a", true);
  await setCandidate(db, a.id, 22, "Bob", "now");
  assert.equal(await joinPair(db, "missing", 22, "2026-11-14", 50), "invalid");
  await approveCandidate(db, a.id, 22, "invite-a");
  assert.equal(await joinPair(db, "invite-a", 99, "2026-11-14", 50), "invalid");
  assert.equal(await joinPair(db, "invite-a", 22, "2026-11-14", 0), "full");
  assert.equal(await joinPair(db, "invite-a", 22, "2026-11-14", 50), "joined");
  assert.equal(await joinPair(db, "invite-a", 22, "2026-11-14", 50), "joined");
  db.close();
});

test("revoked candidate cannot join after an earlier approval read", async () => {
  const db = makeDb();
  const pair = await createPair(db, 11, "Alice", "slug-a", "now");
  await setPairConnection(db, pair.id, "connection-a", true);
  await setCandidate(db, pair.id, 22, "Bob", "now");
  await approveCandidate(db, pair.id, 22, "invite-a");
  const originalPrepare = db.prepare;
  db.prepare = sql => {
    const statement = originalPrepare(sql);
    if (!sql.includes("UPDATE pairs SET partner_id")) return statement;
    return { bind: (...params) => {
      const bound = statement.bind(...params);
      return { async run() {
        db.raw.exec("DELETE FROM candidates WHERE pair_id = 1");
        return bound.run();
      } };
    } };
  };
  assert.notEqual(await joinPair(db, "invite-a", 22, "2026-11-14", 50), "joined");
  assert.equal(db.raw.prepare("SELECT activated_on FROM pairs").get().activated_on, null);
  db.close();
});
