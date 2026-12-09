import { outcome } from "./game.mjs";

export const getPairById = (db, id) => db.prepare("SELECT * FROM pairs WHERE id = ?").bind(id).first();
export const getPairByOwner = (db, ownerId) => db.prepare("SELECT * FROM pairs WHERE owner_id = ?").bind(ownerId).first();
export const getPairBySlug = (db, slug) => db.prepare("SELECT * FROM pairs WHERE slug = ?").bind(slug).first();
export const getPairByConnection = (db, connectionId) => db.prepare("SELECT * FROM pairs WHERE connection_id = ?").bind(connectionId).first();
export async function countActivePairs(db) {
  return (await db.prepare("SELECT COUNT(*) AS n FROM pairs WHERE activated_on IS NOT NULL").first()).n;
}

export async function createPair(db, ownerId, ownerName, slug, now) {
  await db.prepare("INSERT OR IGNORE INTO pairs (slug, owner_id, owner_name, created_at) VALUES (?, ?, ?, ?)")
    .bind(slug, ownerId, ownerName, now).run();
  return getPairByOwner(db, ownerId);
}

export async function setPairConnection(db, pairId, connectionId, enabled) {
  const result = await db.prepare(`UPDATE pairs SET connection_id = ?, connection_enabled = ?
    WHERE id = ? AND (connection_id IS NULL OR connection_id = ?)`)
    .bind(connectionId, enabled ? 1 : 0, pairId, connectionId).run();
  return result.meta.changes > 0;
}

export async function resetPairConnection(db, pairId) {
  await db.batch([
    db.prepare("DELETE FROM candidates WHERE pair_id = ?").bind(pairId),
    db.prepare("UPDATE pairs SET connection_id = NULL, connection_enabled = 0 WHERE id = ?").bind(pairId),
  ]);
}

export async function setCandidate(db, pairId, partnerId, name, now) {
  const result = await db.prepare(`INSERT OR IGNORE INTO candidates (pair_id, partner_id, display_name, created_at)
    SELECT id, ?, ?, ? FROM pairs WHERE id = ? AND partner_id IS NULL AND connection_enabled = 1`)
    .bind(partnerId, name, now, pairId).run();
  return result.meta.changes > 0;
}

export const getCandidate = (db, pairId) => db.prepare("SELECT * FROM candidates WHERE pair_id = ?").bind(pairId).first();

export async function markCandidateNotified(db, pairId, now) {
  await db.prepare("UPDATE candidates SET notified_at = ? WHERE pair_id = ? AND notified_at IS NULL").bind(now, pairId).run();
}

export async function clearCandidate(db, pairId) {
  const result = await db.prepare("DELETE FROM candidates WHERE pair_id = ?").bind(pairId).run();
  return result.meta.changes > 0;
}

export async function approveCandidate(db, pairId, partnerId, token) {
  await db.prepare(`UPDATE candidates SET owner_approved = 1, invite_token = COALESCE(invite_token, ?)
    WHERE pair_id = ? AND partner_id = ?`).bind(token, pairId, partnerId).run();
  const candidate = await getCandidate(db, pairId);
  return candidate?.partner_id === partnerId && candidate.owner_approved ? candidate.invite_token : null;
}

export async function joinPair(db, token, partnerId, gameDate, maxPairs) {
  const candidate = await db.prepare(`SELECT c.*, p.owner_id, p.connection_enabled, p.activated_on
    FROM candidates c JOIN pairs p ON p.id = c.pair_id WHERE c.invite_token = ? AND c.partner_id = ? AND c.owner_approved = 1`)
    .bind(token, partnerId).first();
  if (!candidate || !candidate.connection_enabled) return "invalid";
  if (candidate.activated_on) return "joined";
  const duplicate = await db.prepare(`SELECT 1 FROM pairs WHERE activated_on IS NOT NULL
    AND ((owner_id = ? AND partner_id = ?) OR (owner_id = ? AND partner_id = ?)) LIMIT 1`)
    .bind(candidate.owner_id, partnerId, partnerId, candidate.owner_id).first();
  if (duplicate) return "invalid";
  const result = await db.prepare(`UPDATE pairs SET partner_id = ?, partner_name = ?, chat_id = ?, activated_on = ?
    WHERE id = ? AND activated_on IS NULL AND connection_enabled = 1
    AND EXISTS (SELECT 1 FROM candidates WHERE pair_id = ? AND invite_token = ?
      AND partner_id = ? AND owner_approved = 1)
    AND NOT EXISTS (SELECT 1 FROM pairs AS other WHERE other.activated_on IS NOT NULL
      AND ((other.owner_id = pairs.owner_id AND other.partner_id = ?)
        OR (other.owner_id = ? AND other.partner_id = pairs.owner_id)))
    AND (SELECT COUNT(*) FROM pairs WHERE activated_on IS NOT NULL) < ?`)
    .bind(partnerId, candidate.display_name, partnerId, gameDate, candidate.pair_id,
      candidate.pair_id, token, partnerId, partnerId, partnerId, maxPairs).run();
  if (result.meta.changes) return "joined";
  if ((await getPairById(db, candidate.pair_id))?.activated_on) return "joined";
  return (await getCandidate(db, candidate.pair_id))?.invite_token === token ? "full" : "invalid";
}

export async function setPairNames(db, pairId, first, second) {
  await db.prepare("UPDATE pairs SET owner_name = ?, partner_name = ? WHERE id = ?").bind(first, second, pairId).run();
}

export async function noteIncoming(db, pairId, now) {
  await db.prepare("UPDATE pairs SET last_incoming_at = ? WHERE id = ? AND (last_incoming_at IS NULL OR last_incoming_at < ?)")
    .bind(now, pairId, now).run();
}

export async function savePairScore(db, pairId, result, now) {
  const { gameDate, playerSlot, diveNumber, score, messageId } = result;
  const inserted = await db.prepare(`INSERT OR IGNORE INTO scores
    (pair_id, game_date, player_slot, dive_number, score, source_message_id, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(pairId, gameDate, playerSlot, diveNumber, score, messageId, now).run();
  if (inserted.meta.changes) return "recorded";
  const existing = await db.prepare("SELECT dive_number, score FROM scores WHERE pair_id = ? AND game_date = ? AND player_slot = ?")
    .bind(pairId, gameDate, playerSlot).first();
  if (existing?.dive_number === diveNumber && existing?.score === score) return "duplicate";
  await db.prepare(`INSERT OR IGNORE INTO score_conflicts
    (pair_id, game_date, player_slot, message_id, dive_number, score, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).bind(pairId, gameDate, playerSlot, messageId, diveNumber, score, now).run();
  return "conflict";
}

export const getReceipt = (db, pairId, messageId) => db.prepare("SELECT result, reply_text AS replyText FROM command_receipts WHERE pair_id = ? AND message_id = ?")
  .bind(pairId, messageId).first();

export async function runPairCommand(db, pairId, messageId, result, replyText, statements = []) {
  const previous = await getReceipt(db, pairId, messageId);
  if (previous) return previous;
  await db.batch([...statements, db.prepare("INSERT OR IGNORE INTO command_receipts VALUES (?, ?, ?, ?)")
    .bind(pairId, messageId, result, replyText)]);
  return getReceipt(db, pairId, messageId);
}

export async function correctPairScore(db, pairId, gameDate, playerSlot, newScore, messageId, now) {
  const previous = await getReceipt(db, pairId, messageId);
  if (previous) return previous.result;
  const current = await db.prepare("SELECT score FROM scores WHERE pair_id = ? AND game_date = ? AND player_slot = ?")
    .bind(pairId, gameDate, playerSlot).first();
  const status = !current ? "missing" : current.score === newScore ? "unchanged" : "corrected";
  if (status !== "corrected") {
    await db.prepare("INSERT OR IGNORE INTO command_receipts VALUES (?, ?, ?, ?)")
      .bind(pairId, messageId, status, status === "missing" ? "No score exists for that player and dive." : "Score already matches.").run();
    return status;
  }
  await db.batch([
    db.prepare("INSERT OR IGNORE INTO command_receipts VALUES (?, ?, ?, ?)")
      .bind(pairId, messageId, status, `Score corrected to ${newScore}.`),
    db.prepare(`INSERT OR IGNORE INTO score_corrections
      (pair_id, command_message_id, game_date, player_slot, previous_score, new_score, changed_at)
      SELECT ?, ?, game_date, player_slot, score, ?, ? FROM scores
      WHERE pair_id = ? AND game_date = ? AND player_slot = ? AND score <> ?`)
      .bind(pairId, messageId, newScore, now, pairId, gameDate, playerSlot, newScore),
    db.prepare(`UPDATE scores SET score = ?, updated_at = ?
      WHERE pair_id = ? AND game_date = ? AND player_slot = ? AND score <> ?`)
      .bind(newScore, now, pairId, gameDate, playerSlot, newScore),
  ]);
  return status;
}

export async function getPairMonth(db, pairId, month) {
  const [year, number] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
  const rows = await db.prepare(`SELECT game_date AS gameDate, player_slot AS playerSlot,
    dive_number AS diveNumber, score FROM scores WHERE pair_id = ? AND game_date >= ? AND game_date < ?
    ORDER BY game_date, player_slot`).bind(pairId, `${month}-01`, `${next}-01`).all();
  return rows.results;
}

export async function getPairSummary(db, pairId) {
  const pair = await getPairById(db, pairId);
  const rows = (await db.prepare("SELECT game_date, player_slot, score FROM scores WHERE pair_id = ? ORDER BY game_date")
    .bind(pairId).all()).results;
  const days = new Map();
  const points = [0, 0], best = [null, null], wins = [0, 0];
  let ties = 0;
  for (const row of rows) {
    const index = row.player_slot - 1;
    points[index] += row.score;
    best[index] = Math.max(best[index] ?? 0, row.score);
    const day = days.get(row.game_date) ?? [null, null];
    day[index] = row.score;
    days.set(row.game_date, day);
  }
  for (const day of days.values()) {
    const result = outcome(...day);
    if (result === "player1") wins[0]++;
    else if (result === "player2") wins[1]++;
    else if (result === "tie") ties++;
  }
  return { names: [pair.owner_name, pair.partner_name], activatedOn: pair.activated_on,
    wins, ties, completedDays: wins[0] + wins[1] + ties, points, best };
}

export async function getPairRevision(db, pairId) {
  return (await db.prepare("SELECT revision FROM pairs WHERE id = ?").bind(pairId).first())?.revision ?? null;
}

export async function listPairConflicts(db, pairId) {
  return (await db.prepare(`SELECT game_date AS gameDate, player_slot AS playerSlot, score,
    message_id AS messageId FROM score_conflicts WHERE pair_id = ? ORDER BY game_date DESC, message_id DESC LIMIT 10`)
    .bind(pairId).all()).results;
}

export async function getPairLastScore(db, pairId) {
  return db.prepare("SELECT game_date AS gameDate, dive_number AS diveNumber FROM scores WHERE pair_id = ? ORDER BY game_date DESC LIMIT 1")
    .bind(pairId).first();
}

export async function deletePair(db, pairId) {
  await db.batch([
    db.prepare("DELETE FROM reminder_attempts WHERE pair_id = ?").bind(pairId),
    db.prepare("DELETE FROM command_receipts WHERE pair_id = ?").bind(pairId),
    db.prepare("DELETE FROM score_corrections WHERE pair_id = ?").bind(pairId),
    db.prepare("DELETE FROM score_conflicts WHERE pair_id = ?").bind(pairId),
    db.prepare("DELETE FROM scores WHERE pair_id = ?").bind(pairId),
    db.prepare("DELETE FROM candidates WHERE pair_id = ?").bind(pairId),
    db.prepare("DELETE FROM pairs WHERE id = ?").bind(pairId),
  ]);
}

export async function getActivePairs(db, limit = 50) {
  return (await db.prepare("SELECT * FROM pairs WHERE activated_on IS NOT NULL AND connection_enabled = 1 ORDER BY id LIMIT ?")
    .bind(limit).all()).results;
}

export async function claimReminder(db, pairId, gameDate, status, now) {
  const result = await db.prepare("INSERT OR IGNORE INTO reminder_attempts VALUES (?, ?, ?, ?)")
    .bind(pairId, gameDate, status, now).run();
  return result.meta.changes > 0;
}

export async function queueDailyReminders(db, gameDate, now, threshold, limit) {
  return (await db.prepare(`INSERT OR IGNORE INTO reminder_attempts (pair_id, game_date, status, attempted_at)
    SELECT id, ?, CASE WHEN last_incoming_at > ? THEN 'queued' ELSE 'skipped' END, ?
    FROM pairs WHERE activated_on IS NOT NULL AND connection_enabled = 1
    ORDER BY id LIMIT ? RETURNING pair_id AS pairId, status`)
    .bind(gameDate, threshold, now, limit).all()).results;
}

export async function failQueuedReminders(db, gameDate, now) {
  await db.prepare(`UPDATE reminder_attempts SET status = 'failed'
    WHERE game_date = ? AND attempted_at = ? AND status = 'queued'`).bind(gameDate, now).run();
}

export async function setReminderStatus(db, pairId, gameDate, status) {
  await db.prepare("UPDATE reminder_attempts SET status = ? WHERE pair_id = ? AND game_date = ?")
    .bind(status, pairId, gameDate).run();
}

export async function claimReminderDelivery(db, pairId, gameDate) {
  const result = await db.prepare(`UPDATE reminder_attempts SET status = 'attempting'
    WHERE pair_id = ? AND game_date = ? AND status = 'queued'`).bind(pairId, gameDate).run();
  return result.meta.changes > 0;
}
