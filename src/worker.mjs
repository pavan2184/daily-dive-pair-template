import { gameDateFromDive, parseCopiedResult, parseCorrection } from "./game.mjs";
import { createGroup, getGroupByChat, getGroupById, getGroupBySlug, getGroupMonth,
  getGroupPlayers, getGroupAllScores, joinGroup, saveGroupScore, correctGroupScore, leaveGroup,
  forgetGroupPlayer, deleteGroup, getGroupConflicts, queueGroupReminders, setGroupReminderStatus,
  claimGroupReminderDelivery } from "./group-store.mjs";
import { summarizeGroup } from "../public/group-model.mjs";
import {
  approveCandidate, correctPairScore, createPair, deletePair, getCandidate,
  getPairByConnection, getPairById, getPairByOwner, getPairBySlug, getPairLastScore,
  getPairMonth, getPairRevision, getPairSummary, getReceipt, joinPair, listPairConflicts,
  markCandidateNotified, noteIncoming, savePairScore, setCandidate,
  setPairConnection, countActivePairs, claimReminderDelivery, setReminderStatus, runPairCommand,
  queueDailyReminders, failQueuedReminders,
} from "./store.mjs";

const json = (body, status = 200) => Response.json(body, { status, headers: {
  "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
} });
const validId = n => Number.isSafeInteger(n) && n > 0;
const validName = n => typeof n === "string" && n.length > 0 && n.length <= 32 && !/[\p{Cc}\p{Cf}]/u.test(n);
const displayName = user => ([user?.first_name, user?.last_name].filter(Boolean).join(" ").trim() || user?.username || "Player").slice(0, 32);
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(18)), b => b.toString(16).padStart(2, "0")).join("");
const gameToday = date => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York",
    year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const get = type => parts.find(p => p.type === type)?.value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};
const messageTime = (message, now) => {
  const seconds = message?.date;
  if (!Number.isSafeInteger(seconds) || seconds < 0) return now.toISOString();
  return new Date(Math.min(seconds * 1000, now.getTime())).toISOString();
};
const site = (url, pair) => `${url.origin}/p/${pair.slug}`;
const groupSite = (url, group) => `${url.origin}/g/${group.slug}`;
const nextGameDate = date => new Date(Date.parse(`${gameToday(date)}T00:00:00Z`) + 86400000).toISOString().slice(0, 10);

async function telegram(env, fetcher, method, payload) {
  const response = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const body = await response.json();
  if (!response.ok || body?.ok !== true) throw new Error(`Telegram ${method} failed`);
  return body.result;
}

async function direct(message, env, options, url) {
  const sender = message?.from?.id;
  if (!validId(sender) || message.chat?.type !== "private" || message.chat?.id !== sender ||
      !validId(message.message_id) || message.from.is_bot) return "ignored";
  const text = typeof message.text === "string" ? message.text.trim() : "";
  const send = text => telegram(env, options.fetcher, "sendMessage", { chat_id: sender, text });
  const join = text.match(/^\/start join_([A-Za-z0-9_-]{8,64})$/);
  if (join) {
    const candidate = await env.DB.prepare("SELECT pair_id FROM candidates WHERE invite_token = ?").bind(join[1]).first();
    const result = await joinPair(env.DB, join[1], sender, gameToday(options.now()), Number(env.MAX_PAIRS) || 50);
    if (result !== "joined") {
      await send(result === "full" ? "The service is full right now. Please try later." : "This invitation is invalid or belongs to someone else.");
      return result === "full" ? "full" : "invalid-invite";
    }
    const pair = await getPairById(env.DB, candidate.pair_id);
    await send(`You joined ${pair.owner_name}'s Daily Dive pair. Your calendar: ${site(url, pair)}. Paste copied results in your shared chat.`);
    await telegram(env, options.fetcher, "sendMessage", { chat_id: pair.owner_id,
      text: `${pair.partner_name} approved. Your calendar is live: ${site(url, pair)}` });
    return "joined";
  }
  if (text === "/start") {
    const existing = await getPairByOwner(env.DB, sender);
    if (!existing && await countActivePairs(env.DB) >= (Number(env.MAX_PAIRS) || 50)) {
      await send("The service is full right now. Please try later.");
      return "full";
    }
    const pair = existing ?? await createPair(env.DB, sender, displayName(message.from), options.randomSlug(), options.now().toISOString());
    await send(pair.activated_on ?
      `Your calendar: ${site(url, pair)}` :
      `Set up your Daily Dive pair:\n\n1. In Telegram Settings → Chat Automation, add @${env.BOT_USERNAME}.\n2. Choose “Only Selected Chats” and select just your private chat with your partner. Turn on “Reply to Messages”, then save.\n3. Ask your partner to send a NEW message in that chat after you save. I’ll DM you their name and Telegram ID. Check both, then tap “Confirm partner”.\n4. Send them the invite link I give you. They open it and approve; then you both get the calendar link.\n\nOnly copied Daily Dive results are saved. Anyone with the calendar link can view names and scores.`);
    return existing ? "existing" : "created";
  }
  if (text === "/group" || text === "/start group") {
    await send(`To start a group calendar, add @${env.BOT_USERNAME} to your Telegram group. A group admin sends /dive_setup there, then each player taps Join. Paste copied Daily Dive results anywhere in the group. Anyone with the calendar link can view names and scores. The bot receives group messages to find results, but stores only Daily Dive scores.`);
    return "group-help";
  }
  if (text === "/help") {
    await send("Send /start for setup steps or your calendar link. After both players approve, paste copied Daily Dive results anywhere in your chosen chat. Older dives work too.\n\nOwner commands: /status checks the pair; /reject clears a candidate; /reconnect resets the chat connection; /names First | Second changes public names; /conflicts lists disputed copies; /correct #122 1 300 corrects a score (1 = owner, 2 = partner).\n\nEither player can use /deletepair LINK-CODE to delete a pair. The link code is the end of its calendar URL. Anyone with that URL can view names and scores. The 1 PM Singapore reminder is best effort when Telegram allows a shared-chat reply.");
    return "help";
  }
  if (text.startsWith("/deletepair ")) {
    const slug = text.slice(12).trim();
    const pair = await getPairBySlug(env.DB, slug);
    if (!pair || (sender !== pair.owner_id && sender !== pair.partner_id)) return "ignored";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender,
      text: `Delete ${pair.owner_name} and ${pair.partner_name}'s calendar and all scores? This cannot be undone.`,
      reply_markup: { inline_keyboard: [[{ text: "Delete pair and scores", callback_data: `pair:delete:${pair.id}` }]] } });
    return "delete-pending";
  }
  const pair = await getPairByOwner(env.DB, sender);
  if (!pair) return "ignored";
  const previous = await getReceipt(env.DB, pair.id, message.message_id);
  if (previous) { await send(previous.replyText); return previous.result; }
  if (text === "/status") {
    const latest = await getPairLastScore(env.DB, pair.id);
    await send(`Connection: ${pair.connection_enabled ? "active" : "inactive"}\nPartner: ${pair.activated_on ? "approved" : "waiting"}\nCalendar: ${site(url, pair)}\nLatest dive: ${latest ? latest.gameDate : "none"}`);
    return "status";
  }
  if (text === "/reject") {
    const candidate = await getCandidate(env.DB, pair.id);
    const result = candidate ? "rejected" : "ignored";
    const receipt = await runPairCommand(env.DB, pair.id, message.message_id, result,
      candidate ? "Candidate rejected. Ask the right person to message you." : "No candidate to reject.",
      candidate ? [env.DB.prepare("DELETE FROM candidates WHERE pair_id = ?").bind(pair.id)] : []);
    await send(receipt.replyText);
    return receipt.result;
  }
  if (text === "/reconnect") {
    const receipt = await runPairCommand(env.DB, pair.id, message.message_id, "reconnect",
      "Connection cleared. Reconnect this bot to the same chat. Your scores remain saved.", [
        env.DB.prepare("DELETE FROM candidates WHERE pair_id = ?").bind(pair.id),
        env.DB.prepare("UPDATE pairs SET connection_id = NULL, connection_enabled = 0 WHERE id = ?").bind(pair.id),
      ]);
    await send(receipt.replyText);
    return receipt.result;
  }
  if (text === "/conflicts") {
    const rows = await listPairConflicts(env.DB, pair.id);
    await send(rows.length ? rows.map(r => `${r.gameDate}, player ${r.playerSlot}: ${r.score} (message ${r.messageId})`).join("\n") : "No conflicting scores.");
    return "conflicts";
  }
  const names = text.match(/^\/names\s+([^|]+)\|(.+)$/i);
  if (names) {
    const a = names[1].trim(), b = names[2].trim();
    if (!validName(a) || !validName(b)) return "ignored";
    const receipt = await runPairCommand(env.DB, pair.id, message.message_id, "names",
      `Calendar names: ${a} and ${b}.`, [
        env.DB.prepare("UPDATE pairs SET owner_name = ?, partner_name = ? WHERE id = ?").bind(a, b, pair.id),
      ]);
    await send(receipt.replyText);
    return receipt.result;
  }
  const correction = parseCorrection(text);
  if (!correction) return "ignored";
  const status = await correctPairScore(env.DB, pair.id, correction.gameDate, correction.playerSlot,
    correction.score, message.message_id, options.now().toISOString());
  const receipt = await getReceipt(env.DB, pair.id, message.message_id);
  await send(receipt?.replyText ?? `Correction: ${status}.`);
  return status;
}

async function connection(update, env) {
  const pair = await getPairByOwner(env.DB, update?.user?.id);
  if (!pair || typeof update.id !== "string" || !update.id) return "ignored";
  return await setPairConnection(env.DB, pair.id, update.id, update.is_enabled === true) ? "connection-updated" : "ignored";
}

async function callback(query, env, options, url) {
  const sender = query?.from?.id;
  if (["group", "supergroup"].includes(query?.message?.chat?.type))
    return groupCallback(query, env, options);
  if (!validId(sender) || query.message?.chat?.id !== sender || query.message?.chat?.type !== "private" ||
      typeof query.id !== "string") return "ignored";
  const confirm = query.data?.match(/^pair:confirm:(\d+):(\d+)$/);
  if (confirm) {
    const pair = await getPairById(env.DB, Number(confirm[1]));
    if (!pair || pair.owner_id !== sender || !pair.connection_enabled || pair.activated_on) return "ignored";
    const candidate = await getCandidate(env.DB, pair.id);
    if (!candidate || candidate.partner_id !== Number(confirm[2])) return "ignored";
    const invite = await approveCandidate(env.DB, pair.id, candidate.partner_id, options.randomToken());
    if (!invite) return "ignored";
    await telegram(env, options.fetcher, "answerCallbackQuery", { callback_query_id: query.id, text: "Share the invite with your partner." });
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender,
      text: `Send this to ${candidate.display_name} so they can approve joining: https://t.me/${env.BOT_USERNAME}?start=join_${invite}\nThe calendar will be public to anyone with its link.` });
    return "owner-approved";
  }
  const deletion = query.data?.match(/^pair:delete:(\d+)$/);
  if (deletion) {
    const pair = await getPairById(env.DB, Number(deletion[1]));
    if (!pair || (sender !== pair.owner_id && sender !== pair.partner_id)) return "ignored";
    await deletePair(env.DB, pair.id);
    await telegram(env, options.fetcher, "answerCallbackQuery", { callback_query_id: query.id, text: "Pair deleted.", show_alert: true });
    return "deleted";
  }
  return "ignored";
}

async function business(message, env, options) {
  const pair = await getPairByConnection(env.DB, message?.business_connection_id);
  if (!pair || !pair.connection_enabled || message.chat?.type !== "private" ||
      !validId(message.chat?.id) || !validId(message.from?.id) || !validId(message.message_id) ||
      message.from.is_bot || message.sender_business_bot) return "ignored";
  const sender = message.from.id, peer = message.chat.id;
  const incomingAt = messageTime(message, options.now());
  if (!pair.activated_on) {
    if (sender === pair.owner_id || sender !== peer) return "ignored";
    await setCandidate(env.DB, pair.id, sender, displayName(message.from), options.now().toISOString());
    const candidate = await getCandidate(env.DB, pair.id);
    if (!candidate || candidate.partner_id !== sender) return "ignored";
    await noteIncoming(env.DB, pair.id, incomingAt);
    if (candidate.notified_at) return "ignored";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: pair.owner_id,
      text: `Confirm ${candidate.display_name} (Telegram ID ${sender}) as your partner? They will also approve before scores are recorded.`,
      reply_markup: { inline_keyboard: [[{ text: "Confirm partner", callback_data: `pair:confirm:${pair.id}:${sender}` }]] } });
    await markCandidateNotified(env.DB, pair.id, options.now().toISOString());
    return "candidate-notified";
  }
  if (peer !== pair.chat_id || (sender !== pair.owner_id && sender !== pair.partner_id)) return "ignored";
  if (sender === pair.partner_id) await noteIncoming(env.DB, pair.id, incomingAt);
  const result = parseCopiedResult(message.text, message.message_id);
  if (!result || result.gameDate > gameToday(options.now())) return "ignored";
  return savePairScore(env.DB, pair.id, { ...result, playerSlot: sender === pair.owner_id ? 1 : 2 }, options.now().toISOString());
}

async function groupCallback(query, env, options) {
  const forget = query?.data?.match(/^group:forget:(\d+):(\d+)$/);
  const deletion = query?.data?.match(/^group:delete:(\d+)$/);
  if (forget || deletion) {
    if (!validId(query?.from?.id) || !Number.isSafeInteger(query.message?.chat?.id) ||
        typeof query.id !== "string") return "ignored";
    const group = await getGroupById(env.DB, Number((forget || deletion)[1]));
    if (!group || group.chat_id !== query.message.chat.id) return "ignored";
    if (forget) {
      if (query.from.id !== Number(forget[2])) return "ignored";
      if (!await forgetGroupPlayer(env.DB, group.id, query.from.id)) return "ignored";
      await telegram(env, options.fetcher, "answerCallbackQuery", { callback_query_id: query.id,
        text: "Your scores were deleted.", show_alert: true });
      return "group-forgotten";
    }
    if (!await isGroupAdmin(env, options, group.chat_id, query.from.id)) return "ignored";
    await deleteGroup(env.DB, group.id);
    await telegram(env, options.fetcher, "answerCallbackQuery", { callback_query_id: query.id,
      text: "Group calendar deleted.", show_alert: true });
    return "group-deleted";
  }
  const groupId = Number(query?.data?.match(/^group:join:(\d+)$/)?.[1]);
  if (!validId(groupId) || !validId(query?.from?.id) || typeof query.id !== "string" ||
      !Number.isSafeInteger(query.message?.chat?.id)) return "ignored";
  const group = await getGroupById(env.DB, groupId);
  if (!group?.active || group.chat_id !== query.message.chat.id) return "ignored";
  const result = await joinGroup(env.DB, group, query.from.id, displayName(query.from),
    gameToday(options.now()), options.now().toISOString(), Number(env.MAX_GROUP_PLAYERS) || 12);
  await telegram(env, options.fetcher, "answerCallbackQuery", { callback_query_id: query.id,
    text: result === "joined" ? "You're in! Paste your Daily Dive result here." :
      result === "already" ? "You're already in." : "This group is full.",
    show_alert: result === "full" });
  return result === "joined" ? "group-joined" : result === "already" ? "group-already" : "group-full";
}

async function isGroupAdmin(env, options, chatId, userId) {
  const admins = await telegram(env, options.fetcher, "getChatAdministrators", { chat_id: chatId });
  return admins.some(admin => admin.user?.id === userId &&
    ["creator", "administrator"].includes(admin.status));
}

async function groupMessage(message, env, options, url) {
  const chat = message?.chat;
  if (!["group", "supergroup"].includes(chat?.type) || !Number.isSafeInteger(chat.id) ||
      !validId(message?.from?.id) || message.from.is_bot || message.sender_chat ||
      !validId(message.message_id)) return "ignored";
  const text = typeof message.text === "string" ? message.text.trim() : "";
  if (/^\/dive_setup(?:@\w+)?$/i.test(text)) {
    if (!await isGroupAdmin(env, options, chat.id, message.from.id)) return "ignored";
    const { group, created } = await createGroup(env.DB, {
      slug: options.randomSlug(), chatId: chat.id, title: String(chat.title || "Daily Dive group").slice(0, 80),
      ownerId: message.from.id, now: options.now().toISOString(), limit: Number(env.MAX_GROUPS) || 25,
    });
    if (!group) {
      await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
        text: "Group signup is full right now. Please try later." });
      return "group-full";
    }
    await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: `Daily Dive group calendar: ${groupSite(url, group)}\n\nTap Join if you want your name and scores on this unlisted calendar. Anyone with the link can view them. This bot can receive group messages but only saves copied Daily Dive scores from joined players.`,
      reply_markup: { inline_keyboard: [[{ text: "Join Daily Dive", callback_data: `group:join:${group.id}` }]] } });
    return created ? "group-created" : "group-existing";
  }
  const group = await getGroupByChat(env.DB, chat.id);
  if (!group?.active) return "ignored";
  if (/^\/dive_join(?:@\w+)?$/i.test(text)) {
    const result = await joinGroup(env.DB, group, message.from.id, displayName(message.from),
      gameToday(options.now()), options.now().toISOString(), Number(env.MAX_GROUP_PLAYERS) || 12);
    await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: result === "joined" ? `${displayName(message.from)} joined the Daily Dive calendar.` :
        result === "already" ? "You're already in." : "This group calendar is full." });
    return result === "joined" ? "group-joined" : result;
  }
  if (/^\/dive_leave(?:@\w+)?$/i.test(text)) {
    const left = await leaveGroup(env.DB, group.id, message.from.id, nextGameDate(options.now()));
    if (left) await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: "You leave the scoreboard from the next dive. Your past scores remain. Use /dive_forget to erase them." });
    return left ? "group-left" : "ignored";
  }
  if (/^\/dive_roster(?:@\w+)?$/i.test(text)) {
    if (!await isGroupAdmin(env, options, chat.id, message.from.id)) return "ignored";
    const players = await getGroupPlayers(env.DB, group.id);
    await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: players.length ? players.map(player => `${player.name}: ${player.userId}`).join("\n") : "No players have joined yet." });
    return "group-roster";
  }
  if (/^\/dive_conflicts(?:@\w+)?$/i.test(text)) {
    if (!await isGroupAdmin(env, options, chat.id, message.from.id)) return "ignored";
    const conflicts = await getGroupConflicts(env.DB, group.id);
    await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: conflicts.length ? conflicts.map(row => `${row.gameDate}, ${row.userId}: ${row.score} (message ${row.messageId})`).join("\n") : "No conflicting scores." });
    return "group-conflicts";
  }
  if (/^\/dive_forget(?:@\w+)?$/i.test(text)) {
    const player = await env.DB.prepare("SELECT 1 FROM group_players WHERE group_id = ? AND user_id = ?")
      .bind(group.id, message.from.id).first();
    if (!player) return "ignored";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: "Delete all your Daily Dive scores from this group's calendar? This cannot be undone.",
      reply_markup: { inline_keyboard: [[{ text: "Delete my scores", callback_data: `group:forget:${group.id}:${message.from.id}` }]] } });
    return "forget-pending";
  }
  const remove = text.match(/^\/dive_remove(?:@\w+)?\s+(\d+)$/i);
  if (remove) {
    if (!await isGroupAdmin(env, options, chat.id, message.from.id)) return "ignored";
    const userId = Number(remove[1]);
    if (!validId(userId)) return "ignored";
    const left = await leaveGroup(env.DB, group.id, userId, nextGameDate(options.now()));
    if (left) await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: "Player removed from future dives. Past scores remain." });
    return left ? "group-removed" : "ignored";
  }
  if (/^\/dive_delete(?:@\w+)?$/i.test(text)) {
    if (!await isGroupAdmin(env, options, chat.id, message.from.id)) return "ignored";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: "Delete this group's calendar and all scores? This cannot be undone.",
      reply_markup: { inline_keyboard: [[{ text: "Delete group calendar", callback_data: `group:delete:${group.id}` }]] } });
    return "delete-pending";
  }
  const correction = text.match(/^\/dive_correct(?:@\w+)?\s+#?(\d{1,4})\s+(\d+)\s+(\d{1,4})$/i);
  if (correction) {
    if (!await isGroupAdmin(env, options, chat.id, message.from.id)) return "ignored";
    const gameDate = gameDateFromDive(Number(correction[1]));
    const userId = Number(correction[2]), score = Number(correction[3]);
    if (!gameDate || gameDate > gameToday(options.now()) || !validId(userId) || score > 700) return "ignored";
    const status = await correctGroupScore(env.DB, { groupId: group.id, userId, gameDate, score,
      messageId: message.message_id, actorId: message.from.id, now: options.now().toISOString() });
    await telegram(env, options.fetcher, "sendMessage", { chat_id: chat.id,
      text: status === "corrected" ? `Corrected Dive #${correction[1]} score to ${score}.` :
        status === "missing" ? "No score exists for that player and dive." : "Score already matches." });
    return status;
  }
  const result = parseCopiedResult(text, message.message_id);
  if (!result || result.gameDate > gameToday(options.now())) return "ignored";
  const status = await saveGroupScore(env.DB, group.id, message.from.id, result, options.now().toISOString());
  if (status === "recorded") try { await telegram(env, options.fetcher, "sendMessage", {
    chat_id: chat.id, text: `Saved ${displayName(message.from)}'s Dive #${result.diveNumber} score: ${result.score}.\n${groupSite(url, group)}`,
    reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true },
  }); } catch { options.logger.error("Group score acknowledgement failed"); }
  return status;
}

async function update(body, env, options, url) {
  if (body?.message) {
    const message = body.message;
    if (["group", "supergroup"].includes(message.chat?.type)) {
      const oldChatId = message.migrate_from_chat_id ?? message.chat.id;
      const newChatId = message.migrate_to_chat_id ?? message.chat.id;
      if (message.migrate_from_chat_id || message.migrate_to_chat_id) {
        if (!Number.isSafeInteger(oldChatId) || !Number.isSafeInteger(newChatId) ||
            oldChatId >= 0 || newChatId >= 0) return "ignored";
        const group = await getGroupByChat(env.DB, oldChatId);
        if (!group) return "ignored";
        await env.DB.prepare("UPDATE groups SET chat_id = ? WHERE id = ?").bind(newChatId, group.id).run();
        return "group-migrated";
      }
      if (validId(message.left_chat_member?.id) && Number.isSafeInteger(message.chat.id)) {
        const group = await getGroupByChat(env.DB, message.chat.id);
        if (!group) return "ignored";
        return await leaveGroup(env.DB, group.id, message.left_chat_member.id,
          nextGameDate(options.now())) ? "group-player-left" : "ignored";
      }
      return groupMessage(message, env, options, url);
    }
    return direct(message, env, options, url);
  }
  if (body?.business_connection) return connection(body.business_connection, env);
  if (body?.callback_query) return callback(body.callback_query, env, options, url);
  if (body?.business_message) return business(body.business_message, env, options);
  if (body?.my_chat_member) {
    const member = body.my_chat_member;
    if (!["group", "supergroup"].includes(member.chat?.type) || !Number.isSafeInteger(member.chat?.id)) return "ignored";
    const group = await getGroupByChat(env.DB, member.chat.id);
    if (!group) return "ignored";
    const active = ["member", "administrator"].includes(member.new_chat_member?.status) ? 1 : 0;
    await env.DB.prepare("UPDATE groups SET active = ? WHERE id = ?").bind(active, group.id).run();
    return active ? "group-reactivated" : "group-deactivated";
  }
  return "ignored";
}

export async function handleRequest(request, env, injected = {}) {
  const options = { now: injected.now ?? (() => new Date()), fetcher: injected.fetcher ?? fetch,
    randomSlug: injected.randomSlug ?? token, randomToken: injected.randomToken ?? token,
    logger: injected.logger ?? console };
  const url = new URL(request.url);
  const api = url.pathname.match(/^\/api\/p\/([A-Za-z0-9_-]{8,64})\/(scores|summary|version)$/);
  const groupApi = url.pathname.match(/^\/api\/g\/([A-Za-z0-9_-]{8,64})\/(scores|summary|version)$/);
  if (groupApi) {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    if (!env.DB) return json({ error: "Storage unavailable" }, 503);
    try {
      const group = await getGroupBySlug(env.DB, groupApi[1]);
      if (!group) return json({ error: "Not found" }, 404);
      const players = await getGroupPlayers(env.DB, group.id);
      const publicIds = new Map(players.map((player, index) => [player.userId, `p${index + 1}`]));
      if (groupApi[2] === "scores") {
        const month = url.searchParams.get("month") ?? "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "Use month=YYYY-MM" }, 400);
        const scores = await getGroupMonth(env.DB, group.id, month);
        return json({ month, scores: scores.map(({ userId, ...row }) => ({ ...row, userId: publicIds.get(userId) })) });
      }
      if (groupApi[2] === "summary") {
        const month = url.searchParams.get("month") || gameToday(options.now()).slice(0, 7);
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "Use month=YYYY-MM" }, 400);
        const totals = summarizeGroup(await getGroupAllScores(env.DB, group.id), players, month, gameToday(options.now()));
        return json({ title: group.title, today: gameToday(options.now()), month,
          ...totals, players: totals.players.map(({ userId, periods, ...player }) => ({
            ...player, userId: publicIds.get(userId),
            periods: periods.map(({ userId: _ignored, ...period }) => period),
          })) });
      }
      return json({ revision: group.revision, today: gameToday(options.now()) });
    } catch { options.logger.error("Group read failed"); return json({ error: "Storage unavailable" }, 503); }
  }
  if (api) {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    if (!env.DB) return json({ error: "Storage unavailable" }, 503);
    try {
      const pair = await getPairBySlug(env.DB, api[1]);
      if (!pair?.activated_on) return json({ error: "Not found" }, 404);
      if (api[2] === "scores") {
        const month = url.searchParams.get("month") ?? "";
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "Use month=YYYY-MM" }, 400);
        return json({ month, scores: await getPairMonth(env.DB, pair.id, month) });
      }
      if (api[2] === "summary") return json(await getPairSummary(env.DB, pair.id));
      return json({ revision: await getPairRevision(env.DB, pair.id) });
    } catch { options.logger.error("Pair read failed"); return json({ error: "Storage unavailable" }, 503); }
  }
  if (url.pathname === "/api/telegram") {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!env.TELEGRAM_WEBHOOK_SECRET ||
        request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Unauthorized" }, 401);
    if (!env.DB || !env.TELEGRAM_BOT_TOKEN) return json({ error: "Service unavailable" }, 503);
    let body;
    try {
      const text = await request.text();
      if (new TextEncoder().encode(text).length > 65536) return json({ error: "Too large" }, 413);
      body = JSON.parse(text);
      if (!body || typeof body !== "object") throw new Error("Invalid");
    } catch { return json({ error: "Invalid JSON" }, 400); }
    try { return json({ status: await update(body, env, options, url) }); }
    catch { options.logger.error("Telegram update failed"); return json({ error: "Retry later" }, 503); }
  }
  if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "Method not allowed" }, 405);
  if (url.pathname === "/") {
    if (!/^[A-Za-z0-9_]{5,32}$/.test(env.BOT_USERNAME ?? "") || env.BOT_USERNAME.startsWith("REPLACE_"))
      return new Response("Bot setup unavailable", { status: 503 });
    const asset = await env.ASSETS?.fetch(new Request(new URL("/welcome.html", url)));
    if (!asset) return new Response("Not found", { status: 404 });
    if (request.method === "HEAD") return new Response(null, { status: asset.status, headers: asset.headers });
    return new Response((await asset.text()).replaceAll("{{BOT_URL}}", `https://t.me/${env.BOT_USERNAME}`),
      { status: asset.status, headers: asset.headers });
  }
  const pairPage = url.pathname.match(/^\/p\/([A-Za-z0-9_-]{8,64})\/?$/);
  const groupPage = url.pathname.match(/^\/g\/([A-Za-z0-9_-]{8,64})\/?$/);
  if (groupPage) {
    if (!env.DB) return new Response("Unavailable", { status: 503 });
    const group = await getGroupBySlug(env.DB, groupPage[1]);
    if (!group) return new Response("Not found", { status: 404 });
    return env.ASSETS?.fetch(new Request(new URL("/group.html", url))) ?? new Response("Not found", { status: 404 });
  }
  if (pairPage) {
    if (!env.DB) return new Response("Unavailable", { status: 503 });
    const pair = await getPairBySlug(env.DB, pairPage[1]);
    if (!pair?.activated_on) return new Response("Not found", { status: 404 });
    return env.ASSETS?.fetch(new Request(new URL("/index.html", url))) ?? new Response("Not found", { status: 404 });
  }
  return env.ASSETS?.fetch(request) ?? new Response("Not found", { status: 404 });
}

export async function scheduleDailyReminders(env, injected = {}) {
  const now = (injected.now ?? (() => new Date()))();
  const date = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Singapore",
    year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
  const threshold = new Date(now.getTime() - 86400000).toISOString();
  const rows = await queueDailyReminders(env.DB, date, now.toISOString(), threshold, Number(env.MAX_PAIRS) || 50);
  const messages = rows.filter(row => row.status === "queued").map(row => ({ body: { pairId: row.pairId, gameDate: date } }));
  if (messages.length) {
    try { await env.REMINDERS.sendBatch(messages); }
    catch { await failQueuedReminders(env.DB, date, now.toISOString()); }
  }
  const groups = await queueGroupReminders(env.DB, date, now.toISOString(), Number(env.MAX_GROUPS) || 25);
  if (groups.length) {
    try { await env.REMINDERS.sendBatch(groups.map(group => ({ body: { groupId: group.id, gameDate: date } }))); }
    catch {
      for (const group of groups) await setGroupReminderStatus(env.DB, group.id, date, "failed");
    }
  }
}

export async function deliverReminder(env, job, injected = {}) {
  if (validId(job?.groupId)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(job?.gameDate ?? "")) return;
    const group = await getGroupById(env.DB, job.groupId);
    if (!group?.active) return;
    if (!await claimGroupReminderDelivery(env.DB, group.id, job.gameDate)) return;
    try {
      const sent = await telegram(env, injected.fetcher ?? fetch, "sendMessage", { chat_id: group.chat_id,
        text: `Daily Dive time 🦐\nhttps://krillion.io/\n\nScore calendar: ${env.PUBLIC_ORIGIN}/g/${group.slug}\nPaste your copied results here when you finish.` });
      await setGroupReminderStatus(env.DB, group.id, job.gameDate, "sent", sent.message_id ?? null);
    } catch { await setGroupReminderStatus(env.DB, group.id, job.gameDate, "failed"); }
    return;
  }
  if (!validId(job?.pairId) || !/^\d{4}-\d{2}-\d{2}$/.test(job?.gameDate ?? "")) return;
  if (!await claimReminderDelivery(env.DB, job.pairId, job.gameDate)) return;
  const now = (injected.now ?? (() => new Date()))();
  const pair = await getPairById(env.DB, job.pairId);
  if (!pair?.activated_on || !pair.connection_enabled || !pair.last_incoming_at ||
      pair.last_incoming_at <= new Date(now.getTime() - 86400000).toISOString()) {
    await setReminderStatus(env.DB, job.pairId, job.gameDate, "skipped");
    return;
  }
  try {
    await telegram(env, injected.fetcher ?? fetch, "sendMessage", {
      business_connection_id: pair.connection_id, chat_id: pair.chat_id,
      text: `Daily Dive time 🦐\nhttps://krillion.io/\n\nScore calendar: ${env.PUBLIC_ORIGIN}/p/${pair.slug}\nPaste your copied results here when you finish.`,
    });
    await setReminderStatus(env.DB, job.pairId, job.gameDate, "sent");
  } catch {
    await setReminderStatus(env.DB, job.pairId, job.gameDate, "failed");
  }
}

export default {
  fetch: handleRequest,
  scheduled: (_controller, env) => scheduleDailyReminders(env),
  queue: async (batch, env) => {
    for (const message of batch.messages) await deliverReminder(env, message.body);
  },
};
