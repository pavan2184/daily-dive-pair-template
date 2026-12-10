export const getGroupById = (db, id) => db.prepare("SELECT * FROM groups WHERE id = ?").bind(id).first();
export const getGroupByChat = (db, chatId) => db.prepare("SELECT * FROM groups WHERE chat_id = ?").bind(chatId).first();
export const getGroupBySlug = (db, slug) => db.prepare("SELECT * FROM groups WHERE slug = ?").bind(slug).first();

export async function createGroup(db, { slug, chatId, title, ownerId, now, limit }) {
  const previous = await getGroupByChat(db, chatId);
  if (previous) {
    if (!previous.active) await db.prepare("UPDATE groups SET active = 1 WHERE id = ?").bind(previous.id).run();
    return { group: await getGroupById(db, previous.id), created: false };
  }
  const result = await db.prepare(`INSERT OR IGNORE INTO groups (slug, chat_id, title, created_by, created_at)
    SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM groups WHERE active = 1) < ?`)
    .bind(slug, chatId, title, ownerId, now, limit).run();
  return { group: await getGroupByChat(db, chatId), created: result.meta.changes > 0 };
}

export async function joinGroup(db, group, userId, name, gameDate, now, limit) {
  if (!group?.active) return "inactive";
  const active = await db.prepare(`SELECT 1 FROM group_memberships
    WHERE group_id = ? AND user_id = ? AND joined_on <= ? AND (left_on IS NULL OR left_on > ?) LIMIT 1`)
    .bind(group.id, userId, gameDate, gameDate).first();
  const pendingLeave = await db.prepare(`SELECT id FROM group_memberships WHERE group_id = ? AND user_id = ?
    AND left_on > ? ORDER BY id DESC LIMIT 1`).bind(group.id, userId, gameDate).first();
  if (pendingLeave) {
    await db.prepare("UPDATE group_memberships SET left_on = NULL WHERE id = ?").bind(pendingLeave.id).run();
    return "joined";
  }
  if (active) return "already";
  const occupied = await db.prepare(`SELECT COUNT(DISTINCT user_id) AS n FROM group_memberships WHERE group_id = ?
    AND joined_on <= ? AND (left_on IS NULL OR left_on > ?)`).bind(group.id, gameDate, gameDate).first();
  if (occupied.n >= limit) return "full";
  const player = await db.prepare("SELECT color_index FROM group_players WHERE group_id = ? AND user_id = ?")
    .bind(group.id, userId).first();
  if (!player) {
    await db.prepare(`INSERT OR IGNORE INTO group_players (group_id, user_id, display_name, color_index, created_at)
      VALUES (?, ?, ?, (SELECT COUNT(*) FROM group_players WHERE group_id = ?) % 12, ?)`)
      .bind(group.id, userId, name, group.id, now).run();
  }
  const result = await db.prepare(`INSERT INTO group_memberships (group_id, user_id, joined_on, joined_at)
    SELECT ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM group_memberships
      WHERE group_id = ? AND joined_on <= ? AND (left_on IS NULL OR left_on > ?)) < ?
      AND NOT EXISTS (SELECT 1 FROM group_memberships WHERE group_id = ? AND user_id = ? AND left_on IS NULL)`)
    .bind(group.id, userId, gameDate, now, group.id, gameDate, gameDate, limit, group.id, userId).run();
  return result.meta.changes ? "joined" : "full";
}

export async function leaveGroup(db, groupId, userId, nextGameDate) {
  const result = await db.prepare(`UPDATE group_memberships SET left_on = ?
    WHERE group_id = ? AND user_id = ? AND left_on IS NULL`)
    .bind(nextGameDate, groupId, userId).run();
  return result.meta.changes > 0;
}

export async function forgetGroupPlayer(db, groupId, userId) {
  const previous = await db.prepare("SELECT 1 FROM group_players WHERE group_id = ? AND user_id = ?")
    .bind(groupId, userId).first();
  if (!previous) return false;
  await db.batch([
    db.prepare("DELETE FROM group_score_conflicts WHERE group_id = ? AND user_id = ?").bind(groupId, userId),
    db.prepare("DELETE FROM group_score_corrections WHERE group_id = ? AND user_id = ?").bind(groupId, userId),
    db.prepare("DELETE FROM group_scores WHERE group_id = ? AND user_id = ?").bind(groupId, userId),
    db.prepare("DELETE FROM group_memberships WHERE group_id = ? AND user_id = ?").bind(groupId, userId),
    db.prepare("DELETE FROM group_players WHERE group_id = ? AND user_id = ?").bind(groupId, userId),
  ]);
  return true;
}

export async function deleteGroup(db, groupId) {
  const result = await db.prepare("DELETE FROM groups WHERE id = ?").bind(groupId).run();
  return result.meta.changes > 0;
}

export async function saveGroupScore(db, groupId, userId, result, now) {
  const { gameDate, diveNumber, score, messageId } = result;
  const inserted = await db.prepare(`INSERT OR IGNORE INTO group_scores
    (group_id, game_date, user_id, dive_number, score, source_message_id, updated_at)
    SELECT ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (
      SELECT 1 FROM group_memberships WHERE group_id = ? AND user_id = ?
      AND joined_on <= ? AND (left_on IS NULL OR left_on > ?))`)
    .bind(groupId, gameDate, userId, diveNumber, score, messageId, now,
      groupId, userId, gameDate, gameDate).run();
  if (inserted.meta.changes) return "recorded";
  const existing = await db.prepare("SELECT dive_number, score FROM group_scores WHERE group_id = ? AND game_date = ? AND user_id = ?")
    .bind(groupId, gameDate, userId).first();
  if (!existing) return "ignored";
  if (existing.dive_number === diveNumber && existing.score === score) return "duplicate";
  await db.prepare(`INSERT OR IGNORE INTO group_score_conflicts
    (group_id, game_date, user_id, message_id, dive_number, score, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(groupId, gameDate, userId, messageId, diveNumber, score, now).run();
  return "conflict";
}

export async function correctGroupScore(db, { groupId, userId, gameDate, score, messageId, actorId, now }) {
  const key = `msg:${messageId}`;
  const receipt = await db.prepare("SELECT status FROM group_action_receipts WHERE group_id = ? AND action_key = ?")
    .bind(groupId, key).first();
  if (receipt) return receipt.status;
  const previous = await db.prepare("SELECT score FROM group_scores WHERE group_id = ? AND game_date = ? AND user_id = ?")
    .bind(groupId, gameDate, userId).first();
  const status = !previous ? "missing" : previous.score === score ? "unchanged" : "corrected";
  const statements = [db.prepare("INSERT OR IGNORE INTO group_action_receipts VALUES (?, ?, ?)")
    .bind(groupId, key, status)];
  if (status === "corrected") statements.push(
    db.prepare(`INSERT INTO group_score_corrections
      (group_id, command_message_id, game_date, user_id, previous_score, new_score, actor_id, changed_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(groupId, messageId, gameDate, userId,
      previous.score, score, actorId, now),
    db.prepare("UPDATE group_scores SET score = ?, updated_at = ? WHERE group_id = ? AND game_date = ? AND user_id = ?")
      .bind(score, now, groupId, gameDate, userId),
  );
  await db.batch(statements);
  return status;
}

export async function getGroupMonth(db, groupId, month) {
  const [year, number] = month.split("-").map(Number);
  const next = new Date(Date.UTC(year, number, 1)).toISOString().slice(0, 7);
  return (await db.prepare(`SELECT game_date AS gameDate, user_id AS userId,
    dive_number AS diveNumber, score FROM group_scores WHERE group_id = ?
    AND game_date >= ? AND game_date < ? ORDER BY game_date, user_id`)
    .bind(groupId, `${month}-01`, `${next}-01`).all()).results;
}

export async function getGroupPlayers(db, groupId) {
  const players = (await db.prepare(`SELECT user_id AS userId, display_name AS name, color_index AS colorIndex
    FROM group_players WHERE group_id = ? ORDER BY created_at, user_id`).bind(groupId).all()).results;
  const memberships = (await db.prepare(`SELECT user_id AS userId, joined_on AS joinedOn, left_on AS leftOn
    FROM group_memberships WHERE group_id = ? ORDER BY joined_on`).bind(groupId).all()).results;
  return players.map(player => ({ ...player, periods: memberships.filter(period => period.userId === player.userId) }));
}

export async function getGroupAllScores(db, groupId) {
  return (await db.prepare(`SELECT game_date AS gameDate, user_id AS userId,
    dive_number AS diveNumber, score FROM group_scores WHERE group_id = ? ORDER BY game_date, user_id`)
    .bind(groupId).all()).results;
}

export async function getGroupConflicts(db, groupId) {
  return (await db.prepare(`SELECT game_date AS gameDate, user_id AS userId, dive_number AS diveNumber,
    score, message_id AS messageId FROM group_score_conflicts WHERE group_id = ?
    ORDER BY created_at DESC LIMIT 10`).bind(groupId).all()).results;
}

export async function queueGroupReminders(db, date, now, limit) {
  const groups = (await db.prepare(`SELECT id, slug, chat_id AS chatId FROM groups g WHERE active = 1
    AND (SELECT COUNT(DISTINCT user_id) FROM group_memberships m WHERE m.group_id = g.id
      AND m.joined_on <= ? AND (m.left_on IS NULL OR m.left_on > ?)) >= 2
    ORDER BY id LIMIT ?`)
    .bind(date, date, limit).all()).results;
  const queued = [];
  for (const group of groups) {
    const result = await db.prepare(`INSERT OR IGNORE INTO group_reminders (group_id, singapore_date, status, attempted_at)
      VALUES (?, ?, 'queued', ?)`).bind(group.id, date, now).run();
    if (result.meta.changes) queued.push(group);
  }
  return queued;
}

export async function setGroupReminderStatus(db, groupId, date, status, messageId = null) {
  await db.prepare("UPDATE group_reminders SET status = ?, message_id = ? WHERE group_id = ? AND singapore_date = ?")
    .bind(status, messageId, groupId, date).run();
}

export async function claimGroupReminderDelivery(db, groupId, date) {
  const result = await db.prepare(`UPDATE group_reminders SET status = 'sending'
    WHERE group_id = ? AND singapore_date = ? AND status = 'queued'`).bind(groupId, date).run();
  return result.meta.changes > 0;
}
