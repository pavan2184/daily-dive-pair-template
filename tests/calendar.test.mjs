import test from "node:test";
import assert from "node:assert/strict";
import { monthCells, rowsToDays, stateForDay, diveForDate, shiftMonth } from "../public/calendar-model.mjs";

test("month grid starts on Sunday and navigates across years", () => {
  const cells = monthCells("2026-11");
  assert.equal(cells[0], "2026-11-01");
  assert.equal(cells[29], "2026-11-30");
  assert.equal(shiftMonth("2026-12", 1), "2027-01");
});

test("calendar states show wins, ties, and missing scores", () => {
  const days = rowsToDays([
    { gameDate: "2026-11-14", playerSlot: 1, score: 300, diveNumber: 122 },
    { gameDate: "2026-11-14", playerSlot: 2, score: 250, diveNumber: 122 },
    { gameDate: "2026-11-15", playerSlot: 1, score: 200, diveNumber: 123 },
    { gameDate: "2026-11-15", playerSlot: 2, score: 200, diveNumber: 123 },
    { gameDate: "2026-11-16", playerSlot: 1, score: 100, diveNumber: 124 },
  ]);
  assert.equal(stateForDay(days.get("2026-11-14")), "player1");
  assert.equal(stateForDay(days.get("2026-11-15")), "tie");
  assert.equal(stateForDay(days.get("2026-11-16")), "pending");
  assert.equal(stateForDay(days.get("2026-11-17")), "pending");
  assert.equal(diveForDate("2026-11-14"), 122);
});
