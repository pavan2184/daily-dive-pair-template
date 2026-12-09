import { advanceSelection, diveForDate, monthCells, needsScores, rowsToDays, shiftMonth, stateForDay } from "./calendar-model.mjs";

const node = id => document.getElementById(id);
const pairSlug = location.pathname.match(/^\/p\/([A-Za-z0-9_-]{8,64})\/?$/)?.[1];
const pairApi = route => `/api/p/${pairSlug}/${route}`;
const gameToday = () => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const part = type => parts.find(item => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};

let today = gameToday();
let month = today.slice(0, 7);
let selected = today;
let rows = [];
let summary = { names: ["Player 1", "Player 2"], activatedOn: null, wins: [0, 0], ties: 0, completedDays: 0, points: [0, 0], best: [null, null] };
let controller;
let loadedRevision = null;
let loadedMonth = null;

const names = () => summary.names.map(name => name.toUpperCase());
const setText = (id, value) => { node(id).textContent = String(value); };
const formatted = value => value == null ? "—" : Number(value).toLocaleString("en-US");

function render() {
  const [firstName, secondName] = names();
  const byDay = rowsToDays(rows);
  const [year, number] = month.split("-").map(Number);
  setText("month-label", new Intl.DateTimeFormat("en-US", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(Date.UTC(year, number - 1, 1))).toUpperCase());
  for (const [id, value] of [["hero-name-one", firstName], ["hero-name-two", secondName], ["legend-one", firstName], ["legend-two", secondName], ["selected-name-one", firstName], ["selected-name-two", secondName], ["wins-name-one", firstName], ["wins-name-two", secondName], ["totals-name-one", firstName], ["totals-name-two", secondName]]) setText(id, value);

  const grid = node("calendar-grid");
  const cells = monthCells(month).map(date => {
    if (!date) { const empty = document.createElement("div"); empty.className = "empty"; return empty; }
    const state = stateForDay(byDay.get(date));
    const button = document.createElement("button");
    button.type = "button";
    button.className = `day ${state}${selected === date ? " selected" : ""}${date > today ? " future" : ""}`;
    button.setAttribute("aria-pressed", String(selected === date));
    button.setAttribute("aria-label", `${date}: ${state === "pending" ? "pending" : state === "tie" ? "tie" : `${state === "player1" ? firstName : secondName} won`}`);
    const number = document.createElement("span"); number.className = "day-number"; number.textContent = date.slice(-2);
    const mark = document.createElement("span"); mark.className = "day-mark"; mark.setAttribute("aria-hidden", "true"); mark.textContent = state === "pending" ? "·" : state === "tie" ? "=" : state === "player1" ? "◆" : "✦";
    button.append(number, mark);
    button.addEventListener("click", () => { selected = date; render(); });
    return button;
  });
  grid.replaceChildren(...cells);

  const day = byDay.get(selected);
  const state = stateForDay(day);
  const diveNumber = day?.diveNumber ?? diveForDate(selected);
  setText("selected-date", `SELECTED DIVE / ${selected}`);
  setText("selected-dive", diveNumber > 0 ? `DIVE #${diveNumber}` : "DAILY DIVE");
  setText("selected-result", state === "pending" ? "AWAITING RESULTS" : state === "tie" ? "A PERFECT TIE" : `${state === "player1" ? firstName : secondName} TAKES THE DAY`);
  node("selected-result").className = `result-label ${state}`;
  setText("selected-score-one", formatted(day?.first));
  setText("selected-score-two", formatted(day?.second));
  setText("selected-note", !summary.activatedOn ? "Waiting for the pair to confirm their chat in Telegram." : state === "pending" ? "Paste copied Daily Dive results in your Telegram chat to fill this log." : "Scores recorded from the Daily Dive.");
  setText("wins-one", summary.wins[0]); setText("wins-two", summary.wins[1]); setText("ties", summary.ties);
  setText("completed-days", `${summary.completedDays} COMPLETED ${summary.completedDays === 1 ? "DIVE" : "DIVES"} · ALL MONTHS`);
  setText("points-one", formatted(summary.points[0])); setText("points-two", formatted(summary.points[1]));
  setText("best-one", formatted(summary.best[0])); setText("best-two", formatted(summary.best[1]));
  document.title = `Daily Dive · ${summary.names[0]} × ${summary.names[1]}`;
}

async function refresh() {
  if (document.visibilityState === "hidden") return;
  ({ today, selected, month } = advanceSelection({ today, selected, month }, gameToday()));
  controller?.abort();
  const active = new AbortController();
  controller = active;
  try {
    const versionResponse = await fetch(pairApi("version"), { cache: "no-store", signal: active.signal });
    if (!versionResponse.ok) throw new Error("Could not check scores");
    const { revision } = await versionResponse.json();
    if (!Number.isSafeInteger(revision) || revision < 0) throw new Error("Invalid score revision");
    if (needsScores(revision, loadedRevision, month, loadedMonth)) {
      const requestedMonth = month;
      const [scoresResponse, summaryResponse] = await Promise.all([
        fetch(`${pairApi("scores")}?month=${requestedMonth}`, { cache: "no-store", signal: active.signal }),
        fetch(pairApi("summary"), { cache: "no-store", signal: active.signal }),
      ]);
      if (!scoresResponse.ok || !summaryResponse.ok) throw new Error("Could not load scores");
      const scoreData = await scoresResponse.json();
      const summaryData = await summaryResponse.json();
      rows = scoreData.scores; summary = summaryData;
      loadedMonth = requestedMonth;
      loadedRevision = revision;
    }
    node("error").hidden = true;
    render();
  } catch (error) {
    if (error?.name === "AbortError") return;
    node("error").textContent = "Scores are temporarily unavailable. Please refresh.";
    node("error").hidden = false;
  }
}

node("previous-month").addEventListener("click", () => { month = shiftMonth(month, -1); selected = `${month}-01`; render(); refresh(); });
node("next-month").addEventListener("click", () => { month = shiftMonth(month, 1); selected = `${month}-01`; render(); refresh(); });
document.addEventListener("visibilitychange", refresh);
window.addEventListener("focus", refresh);
window.setInterval(refresh, 300_000);
render();
if (pairSlug) refresh();
else { node("error").textContent = "Open your pair's calendar link from Telegram."; node("error").hidden = false; }
