import test from "node:test";
import assert from "node:assert/strict";
import { groupOutcome, summarizeGroup, rocketLevels } from "../public/group-model.mjs";

const players = [
  { userId: 11, name: "Alex", colorIndex: 0, periods: [{ joinedOn: "2026-12-09", leftOn: null }] },
  { userId: 22, name: "Sam", colorIndex: 1, periods: [{ joinedOn: "2026-12-09", leftOn: null }] },
  { userId: 33, name: "Jules", colorIndex: 2, periods: [{ joinedOn: "2026-12-10", leftOn: null }] },
];

test("leader is provisional today and finalized from available scores after reset", () => {
  const rows = [{ gameDate: "2026-12-09", userId: 11, score: 260 },
    { gameDate: "2026-12-09", userId: 22, score: 330 }];
  assert.deepEqual(groupOutcome("2026-12-09", rows, players, "2026-12-09"),
    { state: "leader", leaders: [22], final: false, missing: [] });
  assert.deepEqual(groupOutcome("2026-12-09", rows.slice(0, 1), players, "2026-12-10"),
    { state: "leader", leaders: [11], final: true, missing: [22] });
  assert.deepEqual(groupOutcome("2026-12-10", [], players, "2026-12-10"),
    { state: "pending", leaders: [], final: false, missing: [11, 22, 33] });
});

test("top-score ties count separately and rockets use monthly points", () => {
  const rows = [
    { gameDate: "2026-12-09", userId: 11, score: 300 },
    { gameDate: "2026-12-09", userId: 22, score: 300 },
    { gameDate: "2026-12-10", userId: 11, score: 200 },
  ];
  const state = summarizeGroup(rows, players, "2026-12", "2026-12-11");
  assert.equal(state.ties, 1);
  assert.equal(state.completedDays, 2);
  assert.deepEqual(state.players.map(player => [player.points, player.monthPoints, player.wins]),
    [[500, 500, 1], [300, 300, 0], [0, 0, 0]]);
  assert.deepEqual(rocketLevels(state.players).map(player => player.ratio), [1, 0.6, 0]);
  assert.deepEqual(groupOutcome("2026-12-09", rows, players, "2026-12-11").leaders, [11, 22]);
});
