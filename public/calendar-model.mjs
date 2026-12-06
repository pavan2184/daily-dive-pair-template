const ANCHOR = Date.UTC(2026, 9, 24);

export function needsScores(revision, loadedRevision, month, loadedMonth) {
  return loadedRevision === null || revision !== loadedRevision || month !== loadedMonth;
}

export function advanceSelection(state, nextToday) {
  if (nextToday === state.today) return state;
  if (state.selected !== state.today) return { ...state, today: nextToday };
  return { today: nextToday, selected: nextToday, month: nextToday.slice(0, 7) };
}

export function shiftMonth(month, delta) {
  const [year, number] = month.split("-").map(Number);
  return new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7);
}

export function monthCells(month) {
  const [year, number] = month.split("-").map(Number);
  const offset = new Date(Date.UTC(year, number - 1, 1)).getUTCDay();
  const count = new Date(Date.UTC(year, number, 0)).getUTCDate();
  return Array.from({ length: offset + count }, (_, index) => index < offset ? null : `${month}-${String(index - offset + 1).padStart(2, "0")}`);
}

export function rowsToDays(rows) {
  const days = new Map();
  for (const row of rows) {
    const day = days.get(row.gameDate) ?? { first: null, second: null, diveNumber: row.diveNumber };
    if (row.playerSlot === 1) day.first = row.score;
    if (row.playerSlot === 2) day.second = row.score;
    days.set(row.gameDate, day);
  }
  return days;
}

export function stateForDay(day) {
  if (!day || day.first == null || day.second == null) return "pending";
  return day.first === day.second ? "tie" : day.first > day.second ? "player1" : "player2";
}

export function diveForDate(date) {
  const timestamp = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(timestamp) ? 101 + Math.round((timestamp - ANCHOR) / 86400000) : null;
}
