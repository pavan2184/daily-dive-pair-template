export const PLAYER_COLORS = [
  "#ff697b", "#65dce8", "#c7a8f5", "#d7e883", "#ffc176", "#75a9ff",
  "#f797ca", "#75dab0", "#f1db7e", "#a7b8ff", "#ff9f84", "#8fe1d5",
];

export function activePlayers(players, date) {
  return players.filter(player => player.periods?.some(period =>
    period.joinedOn <= date && (period.leftOn == null || date < period.leftOn)));
}

export function groupOutcome(date, rows, players, today) {
  const active = activePlayers(players, date);
  const scored = rows.filter(row => row.gameDate === date && active.some(player => player.userId === row.userId));
  const present = new Set(scored.map(row => row.userId));
  const missing = active.filter(player => !present.has(player.userId)).map(player => player.userId);
  if (!scored.length) return { state: "pending", leaders: [], final: false, missing };
  const highest = Math.max(...scored.map(row => row.score));
  const leaders = scored.filter(row => row.score === highest).map(row => row.userId);
  return { state: leaders.length > 1 ? "tie" : "leader", leaders, final: date < today, missing };
}

export function summarizeGroup(rows, players, month, today) {
  const totals = players.map(player => ({ ...player, wins: 0, monthWins: 0, points: 0,
    monthPoints: 0, best: null }));
  const byUser = new Map(totals.map(player => [player.userId, player]));
  const days = new Set();
  for (const row of rows) {
    const player = byUser.get(row.userId);
    if (!player) continue;
    player.points += row.score;
    player.best = Math.max(player.best ?? row.score, row.score);
    if (row.gameDate.startsWith(month)) player.monthPoints += row.score;
    days.add(row.gameDate);
  }
  let ties = 0, monthTies = 0, completedDays = 0;
  for (const date of days) {
    const result = groupOutcome(date, rows, players, today);
    if (!result.final || result.state === "pending") continue;
    completedDays++;
    if (result.state === "tie") {
      ties++;
      if (date.startsWith(month)) monthTies++;
    } else {
      const winner = byUser.get(result.leaders[0]);
      if (!winner) continue;
      winner.wins++;
      if (date.startsWith(month)) winner.monthWins++;
    }
  }
  return { players: totals, ties, monthTies, completedDays };
}

export function rocketLevels(players) {
  const leader = Math.max(0, ...players.map(player => player.monthPoints));
  return players.map(player => ({ ...player, ratio: leader ? player.monthPoints / leader : 0 }));
}
