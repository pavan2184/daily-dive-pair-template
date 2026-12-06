import { outcome } from "./game.mjs";

export async function getPair(db) {
  return db.prepare("SELECT * FROM pair WHERE id = 1").first();
}

export async function claimPair(db, ownerId, ownerName, now) {
  await db.prepare("INSERT OR IGNORE INTO pair (id, owner_id, owner_name, created_at) VALUES (1, ?, ?, ?)")
    .bind(ownerId, ownerName, now).run();
  return (await getPair(db))?.owner_id === ownerId;
}

export async function setConnection(db, connectionId, enabled) {
  const result = await db.prepare(`UPDATE pair SET connection_id = ?, connection_enabled = ?
    WHERE id = 1 AND (connection_id IS NULL OR connection_id = ?)`).bind(connectionId, enabled ? 1 : 0, connectionId).run();
  return result.meta.changes > 0;
}

export async function resetConnection(db) {
  await db.batch([
    db.prepare("DELETE FROM candidates"),
    db.prepare("UPDATE pair SET connection_id = NULL, connection_enabled = 0 WHERE id = 1"),
  ]);
}

export async function addCandidate(db, peerId, connectionId, displayName) {
  const result = await db.prepare(`INSERT OR IGNORE INTO candidates (peer_id, connection_id, display_name)
    SELECT ?, ?, ? WHERE NOT EXISTS (SELECT 1 FROM candidates WHERE connection_id = ?)`)
    .bind(peerId, connectionId, displayName, connectionId).run();
  return result.meta.changes > 0;
}

export async function clearCandidates(db, connectionId) {
  const result = await db.prepare(`DELETE FROM candidates WHERE connection_id = ?
    AND EXISTS (SELECT 1 FROM pair WHERE id = 1 AND partner_id IS NULL AND connection_id = ?)`)
    .bind(connectionId, connectionId).run();
  return result.meta.changes > 0;
}

export async function getCandidate(db, peerId, connectionId) {
  return db.prepare("SELECT * FROM candidates WHERE peer_id = ? AND connection_id = ?")
    .bind(peerId, connectionId).first();
}

export async function markCandidateNotified(db, peerId, connectionId, now) {
  await db.prepare("UPDATE candidates SET notified_at = ? WHERE peer_id = ? AND connection_id = ? AND notified_at IS NULL")
    .bind(now, peerId, connectionId).run();
}

export async function confirmCandidate(db, peerId, connectionId, gameDate) {
  const candidate = await getCandidate(db, peerId, connectionId);
  if (!candidate) return false;
  const result = await db.prepare(`UPDATE pair SET partner_id = ?, partner_name = ?, chat_id = ?, confirmed_on = ?
    WHERE id = 1 AND partner_id IS NULL AND connection_id = ? AND connection_enabled = 1`)
    .bind(peerId, candidate.display_name, peerId, gameDate, connectionId).run();
  return result.meta.changes > 0;
}

export async function setNames(db, first, second) {
  await db.prepare("UPDATE pair SET owner_name = ?, partner_name = ? WHERE id = 1")
    .bind(first, second).run();
}

export async function getCommandReceipt(db, messageId) {
  return db.prepare("SELECT command, result, reply_text AS replyText FROM command_receipts WHERE message_id = ? AND applied = 1")
    .bind(messageId).first();
}

export async function runOwnerCommand(db, messageId, command, result, replyText, statements = []) {
  const existing = await getCommandReceipt(db, messageId);
  if (existing) return existing;
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO command_receipts (message_id, command, result, reply_text) VALUES (?, ?, ?, ?)")
      .bind(messageId, command, result, replyText),
    ...statements,
    db.prepare("UPDATE command_receipts SET applied = 1 WHERE message_id = ? AND applied = 0").bind(messageId),
  ]);
  return getCommandReceipt(db, messageId);
}

export async function saveScore(db, result, now) {
  const { gameDate, playerSlot, diveNumber, score, messageId } = result;
  const inserted = await db.prepare(`INSERT OR IGNORE INTO scores
    (game_date, player_slot, dive_number, score, source_message_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?)`).bind(gameDate, playerSlot, diveNumber, score, messageId, now).run();
  if (inserted.meta.changes) return "recorded";
  const existing = await db.prepare("SELECT dive_number, score FROM scores WHERE game_date = ? AND player_slot = ?")
    .bind(gameDate, playerSlot).first();
  if (existing?.dive_number === diveNumber && existing?.score === score) return "duplicate";
  await db.prepare(`INSERT OR IGNORE INTO score_conflicts
    (game_date, player_slot, message_id, dive_number, score, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(gameDate, playerSlot, messageId, diveNumber, score, now).run();
  return "conflict";
}

export async function correctScore(db, gameDate, playerSlot, newScore, commandMessageId, now, label = "Score") {
  const receipt = await getCommandReceipt(db, commandMessageId);
  if (receipt) return receipt.result;
  const current = await db.prepare("SELECT score FROM scores WHERE game_date = ? AND player_slot = ?")
    .bind(gameDate, playerSlot).first();
  const status = !current ? "missing" : current.score === newScore ? "unchanged" : "corrected";
  const reply = status === "missing" ? "No score exists for that player and dive. Paste the copied result first." :
    `${label}: ${status === "unchanged" ? "already" : "now"} ${newScore}.`;
  const statements = status === "corrected" ? [
    db.prepare(`INSERT OR IGNORE INTO score_corrections
      (command_message_id, game_date, player_slot, previous_score, new_score, changed_at)
      SELECT ?, game_date, player_slot, score, ?, ? FROM scores
      WHERE game_date = ? AND player_slot = ? AND score <> ?
      AND EXISTS (SELECT 1 FROM command_receipts WHERE message_id = ? AND applied = 0)`)
      .bind(commandMessageId, newScore, now, gameDate, playerSlot, newScore, commandMessageId),
    db.prepare(`UPDATE scores SET score = ?, updated_at = ? WHERE game_date = ? AND player_slot = ? AND score <> ?
      AND EXISTS (SELECT 1 FROM command_receipts WHERE message_id = ? AND applied = 0)`)
      .bind(newScore, now, gameDate, playerSlot, newScore, commandMessageId),
  ] : [];
  return (await runOwnerCommand(db, commandMessageId, "correct", status, reply, statements)).result;
}

export async function getRevision(db) {
  const row = await db.prepare("SELECT revision FROM public_revision WHERE id = 1").first();
  return row?.revision ?? 0;
}

export async function getLastScore(db) {
  return db.prepare("SELECT game_date AS gameDate, dive_number AS diveNumber FROM scores ORDER BY game_date DESC LIMIT 1").first();
}

export async function getMonth(db, month) {
  const [year, number] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
  const rows = await db.prepare(`SELECT game_date AS gameDate, player_slot AS playerSlot,
    dive_number AS diveNumber, score FROM scores WHERE game_date >= ? AND game_date < ? ORDER BY game_date, player_slot`)
    .bind(`${month}-01`, `${next}-01`).all();
  return rows.results;
}

export async function getSummary(db) {
  const pair = await getPair(db);
  const rows = (await db.prepare("SELECT game_date, player_slot, score FROM scores ORDER BY game_date").all()).results;
  const days = new Map();
  const points = [0, 0];
  const best = [null, null];
  for (const row of rows) {
    const index = row.player_slot - 1;
    points[index] += row.score;
    best[index] = Math.max(best[index] ?? 0, row.score);
    const day = days.get(row.game_date) ?? [null, null];
    day[index] = row.score;
    days.set(row.game_date, day);
  }
  const wins = [0, 0];
  let ties = 0;
  for (const day of days.values()) {
    const result = outcome(day[0], day[1]);
    if (result === "player1") wins[0]++;
    else if (result === "player2") wins[1]++;
    else if (result === "tie") ties++;
  }
  return {
    names: [pair?.owner_name ?? "Player 1", pair?.partner_name ?? "Player 2"],
    activatedOn: pair?.confirmed_on ?? null,
    wins, ties, completedDays: wins[0] + wins[1] + ties, points, best,
  };
}

export async function listConflicts(db) {
  return (await db.prepare(`SELECT game_date AS gameDate, player_slot AS playerSlot,
    score, message_id AS messageId FROM score_conflicts ORDER BY game_date DESC, message_id DESC LIMIT 10`).all()).results;
}
