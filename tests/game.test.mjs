import test from "node:test";
import assert from "node:assert/strict";
import { gameDateFromDive, parseCopiedResult, parseCorrection, outcome } from "../src/game.mjs";

test("copied Daily Dive results map their dive number to the game date", () => {
  assert.deepEqual(parseCopiedResult("Krillion #101 🦐\n220\n\n🏮🐟", 17), {
    gameDate: "2026-10-24", diveNumber: 101, score: 220, messageId: 17,
  });
  assert.equal(gameDateFromDive(17), "2026-08-01");
  assert.equal(parseCopiedResult("Krillion Daily Dive #102\nScore: 155", 18)?.gameDate, "2026-10-25");
});

test("archived copied results retain the original dive date", () => {
  assert.deepEqual(parseCopiedResult("Krillion ⟲ #17 🦐\n205\n\n🐟", 19), {
    gameDate: "2026-08-01", diveNumber: 17, score: 205, messageId: 19,
  });
});

test("other modes, unrelated text, and invalid scores are ignored", () => {
  for (const text of ["hello", "Krillion Unlimited #101 🦐\n300", "Krillion Practice #101 🦐\n300", "Krillion #101 🦐\n701", "Krillion #101 🦐\nnot a score"]) {
    assert.equal(parseCopiedResult(text, 18), null);
  }
  assert.equal(parseCopiedResult("Krillion #101 🦐\n300", NaN), null);
});

test("owner corrections use a numeric player slot", () => {
  assert.deepEqual(parseCorrection("/correct #101 2 280"), { gameDate: "2026-10-24", diveNumber: 101, playerSlot: 2, score: 280 });
  assert.equal(parseCorrection("/correct #101 3 280"), null);
  assert.equal(parseCorrection("/correct #101 1 900"), null);
});

test("winner requires both scores and handles ties", () => {
  assert.equal(outcome(220, 280), "player2");
  assert.equal(outcome(280, 220), "player1");
  assert.equal(outcome(220, 220), "tie");
  assert.equal(outcome(220, null), "pending");
});
