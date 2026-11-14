import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers.mjs";
import { claimPair, getPair, setConnection, addCandidate, getCandidate, markCandidateNotified, confirmCandidate, clearCandidates, saveScore, correctScore, getMonth, getSummary, setNames, listConflicts } from "../src/store.mjs";

test("one owner claims an empty pair and can pin a confirmed candidate", async () => {
  const db = makeDb();
  assert.equal(await claimPair(db, 11, "First", "2026-11-14T00:00:00Z"), true);
  assert.equal(await claimPair(db, 99, "Other", "2026-11-14T00:00:00Z"), false);
  await setConnection(db, "business-11", true);
  assert.equal(await addCandidate(db, 22, "business-11", "Second"), true);
  assert.equal(await addCandidate(db, 22, "business-11", "Second"), false);
  assert.equal((await getCandidate(db, 22, "business-11")).display_name, "Second");
  await markCandidateNotified(db, 22, "business-11", "2026-11-14T00:01:00Z");
  assert.equal(await confirmCandidate(db, 22, "business-11", "2026-11-14"), true);
  assert.equal(await confirmCandidate(db, 99, "business-11", "2026-11-14"), false);
  assert.equal((await getPair(db)).partner_id, 22);
  db.close();
});

test("business connection and first candidate stay pinned until owner rejects the candidate", async () => {
  const db = makeDb();
  await claimPair(db, 11, "First", "now");
  assert.equal(await setConnection(db, "business-11", true), true);
  assert.equal(await setConnection(db, "business-99", true), false);
  assert.equal((await getPair(db)).connection_id, "business-11");
  assert.equal(await addCandidate(db, 22, "business-11", "Second"), true);
  assert.equal(await addCandidate(db, 33, "business-11", "Other"), false);
  assert.equal(await getCandidate(db, 33, "business-11"), null);
  assert.equal(await clearCandidates(db, "business-11"), true);
  assert.equal(await addCandidate(db, 33, "business-11", "Other"), true);
  db.close();
});

test("scores are idempotent, conflicts are retained, and correction is audited", async () => {
  const db = makeDb();
  const row = { gameDate: "2026-11-14", playerSlot: 1, diveNumber: 122, score: 240, messageId: 5 };
  assert.equal(await saveScore(db, row, "now"), "recorded");
  assert.equal(await saveScore(db, row, "now"), "duplicate");
  assert.equal(await saveScore(db, { ...row, score: 300, messageId: 6 }, "now"), "conflict");
  assert.equal((await listConflicts(db)).length, 1);
  assert.equal(await correctScore(db, "2026-11-14", 1, 300, 7, "later"), "corrected");
  assert.equal(await correctScore(db, "2026-11-14", 1, 300, 7, "later"), "unchanged");
  assert.equal(await correctScore(db, "2026-11-14", 2, 200, 8, "later"), "missing");
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM score_corrections").get().n, 1);
  assert.equal((await getMonth(db, "2026-11"))[0].score, 300);
  db.close();
});

test("summary counts completed wins and ties while keeping partial points", async () => {
  const db = makeDb();
  await claimPair(db, 11, "First", "now");
  await setNames(db, "Alice", "Bob");
  for (const [date, first, second] of [["2026-11-11", 300, 200], ["2026-11-12", 200, 200], ["2026-11-13", 100, null]]) {
    await saveScore(db, { gameDate: date, playerSlot: 1, diveNumber: 119, score: first, messageId: 11 }, "now");
    if (second !== null) await saveScore(db, { gameDate: date, playerSlot: 2, diveNumber: 119, score: second, messageId: 12 }, "now");
  }
  assert.deepEqual(await getSummary(db), { names: ["Alice", "Bob"], activatedOn: null, wins: [1, 0], ties: 1, completedDays: 2, points: [600, 400], best: [300, 200] });
  db.close();
});
