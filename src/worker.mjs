import { parseCopiedResult, parseCorrection } from "./game.mjs";
import { addCandidate, claimPair, confirmCandidate, correctScore, getCandidate, getCommandReceipt, getLastScore, getMonth, getPair, getRevision, getSummary, listConflicts, markCandidateNotified, runOwnerCommand, saveScore, setConnection } from "./store.mjs";

const json = (value, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const validId = value => Number.isSafeInteger(value) && value > 0;
const gameToday = date => {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(date);
  const part = type => parts.find(item => item.type === type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
};
const displayName = user => {
  const name = [user?.first_name, user?.last_name].filter(Boolean).join(" ").trim();
  return (name || user?.username || "Player").slice(0, 32);
};
const validName = name => typeof name === "string" && name.length >= 1 && name.length <= 32 && !/[\p{Cc}\p{Cf}]/u.test(name);

async function telegram(env, fetcher, method, payload) {
  if (!env.TELEGRAM_BOT_TOKEN) throw new Error("Bot token unavailable");
  const response = await fetcher(`https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/${method}`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  if (!response.ok || (await response.json())?.ok !== true) throw new Error(`Telegram ${method} failed`);
}

async function handleDirect(message, env, options) {
  const sender = message?.from?.id;
  if (!validId(sender) || message.chat?.type !== "private" || message.chat.id !== sender || !validId(message.message_id)) return "ignored";
  const text = typeof message.text === "string" ? message.text.trim() : "";
  const now = options.now().toISOString();
  if (env.SETUP_CODE?.length >= 24 && text === `/start ${env.SETUP_CODE}`) {
    const claimed = await claimPair(env.DB, sender, displayName(message.from), now);
    if (!claimed) return "ignored";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender,
      text: "This bot is yours. Connect it in Settings → Chat Automation and allow only your chosen one-to-one chat. Ask the other person to send a message there, then confirm them here." });
    return "claimed";
  }
  const pair = await getPair(env.DB);
  if (pair?.owner_id !== sender) return "ignored";
  const previous = await getCommandReceipt(env.DB, message.message_id);
  if (previous) {
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender, text: previous.replyText });
    return previous.result;
  }
  if (text === "/reject") {
    const candidate = pair.connection_id && !pair.partner_id && await env.DB.prepare("SELECT 1 FROM candidates WHERE connection_id = ? LIMIT 1").bind(pair.connection_id).first();
    const result = candidate ? "candidate-rejected" : "ignored";
    const reply = candidate ? "Candidate rejected. Ask the right person to send a new message in your selected chat." : "There is no unconfirmed candidate to reject.";
    const statements = candidate ? [env.DB.prepare(`DELETE FROM candidates WHERE connection_id = ?
      AND EXISTS (SELECT 1 FROM command_receipts WHERE message_id = ? AND applied = 0)`)
      .bind(pair.connection_id, message.message_id)] : [];
    const receipt = await runOwnerCommand(env.DB, message.message_id, "reject", result, reply, statements);
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender, text: receipt.replyText });
    return receipt.result;
  }
  if (text === "/reconnect") {
    const reply = "Business connection cleared. Reconnect this bot in Chat Automation, selecting only the same private chat. Your pair and scores stay saved.";
    const receipt = await runOwnerCommand(env.DB, message.message_id, "reconnect", "connection-reset", reply, [
      env.DB.prepare("DELETE FROM candidates WHERE EXISTS (SELECT 1 FROM command_receipts WHERE message_id = ? AND applied = 0)").bind(message.message_id),
      env.DB.prepare(`UPDATE pair SET connection_id = NULL, connection_enabled = 0 WHERE id = 1
        AND EXISTS (SELECT 1 FROM command_receipts WHERE message_id = ? AND applied = 0)`).bind(message.message_id),
    ]);
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender, text: receipt.replyText });
    return receipt.result;
  }
  const names = text.match(/^\/names\s+([^|]+)\|(.+)$/i);
  if (names) {
    const first = names[1].trim(); const second = names[2].trim();
    if (!validName(first) || !validName(second)) return "ignored";
    const receipt = await runOwnerCommand(env.DB, message.message_id, "names", "names-updated", `Calendar names updated: ${first} and ${second}.`, [
      env.DB.prepare(`UPDATE pair SET owner_name = ?, partner_name = ? WHERE id = 1
        AND EXISTS (SELECT 1 FROM command_receipts WHERE message_id = ? AND applied = 0)`)
        .bind(first, second, message.message_id),
    ]);
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender, text: receipt.replyText });
    return receipt.result;
  }
  if (text === "/status") {
    const last = await getLastScore(env.DB);
    const connection = !pair.connection_id ? "not connected" : pair.connection_enabled ? "active" : "paused";
    const confirmation = pair.partner_id ? "confirmed" : "waiting for partner confirmation";
    const latest = last ? `${last.gameDate} (Dive #${last.diveNumber})` : "none yet";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender,
      text: `Connection: ${connection}\nPair: ${confirmation}\nLatest recorded dive: ${latest}` });
    return "status-shown";
  }
  if (text === "/conflicts") {
    const conflicts = await listConflicts(env.DB);
    const detail = conflicts.length ? conflicts.map(row => `${row.gameDate}: player ${row.playerSlot} copied ${row.score} (message ${row.messageId})`).join("\n") : "No conflicting scores recorded.";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: sender, text: detail });
    return "conflicts-listed";
  }
  const correction = parseCorrection(text);
  if (!correction) return "ignored";
  const status = await correctScore(env.DB, correction.gameDate, correction.playerSlot, correction.score, message.message_id, now,
    `Dive #${correction.diveNumber}, player ${correction.playerSlot}`);
  const receipt = await getCommandReceipt(env.DB, message.message_id);
  await telegram(env, options.fetcher, "sendMessage", { chat_id: sender, text: receipt.replyText });
  return status;
}

async function handleConnection(connection, env) {
  const pair = await getPair(env.DB);
  if (!pair || connection?.user?.id !== pair.owner_id || typeof connection.id !== "string" || !connection.id) return "ignored";
  return await setConnection(env.DB, connection.id, connection.is_enabled === true) ? "connection-updated" : "ignored";
}

async function handleCallback(callback, env, options) {
  const pair = await getPair(env.DB);
  const match = callback?.data?.match(/^pair:confirm:(\d{1,15})$/);
  const peerId = match ? Number(match[1]) : null;
  if (!pair || !validId(peerId) || callback.from?.id !== pair.owner_id ||
      callback.message?.chat?.id !== pair.owner_id || callback.message?.chat?.type !== "private" ||
      typeof callback.id !== "string" || !callback.id) return "ignored";
  const confirmed = await confirmCandidate(env.DB, peerId, pair.connection_id, gameToday(options.now()));
  await telegram(env, options.fetcher, "answerCallbackQuery", { callback_query_id: callback.id,
    text: confirmed ? "Pair confirmed. New Daily Dive results will now count." : "This pair is already set or the candidate is unavailable.", show_alert: true });
  return confirmed ? "confirmed" : "ignored";
}

async function handleBusiness(message, env, options) {
  const pair = await getPair(env.DB);
  if (!pair || !pair.connection_enabled || message?.business_connection_id !== pair.connection_id ||
      message.chat?.type !== "private" || !validId(message.chat.id) || !validId(message.from?.id) ||
      !validId(message.message_id) || message.from.is_bot || message.sender_business_bot) return "ignored";
  const sender = message.from.id;
  if (!pair.partner_id) {
    if (sender === pair.owner_id || sender !== message.chat.id) return "ignored";
    await addCandidate(env.DB, sender, pair.connection_id, displayName(message.from));
    const candidate = await getCandidate(env.DB, sender, pair.connection_id);
    if (!candidate) return "ignored";
    if (candidate?.notified_at) return "ignored";
    await telegram(env, options.fetcher, "sendMessage", { chat_id: pair.owner_id,
      text: `Confirm ${candidate.display_name} (Telegram ID ${sender}) as your Daily Dive partner? Only this private chat will count.`,
      reply_markup: { inline_keyboard: [[{ text: `Confirm ${candidate.display_name}`, callback_data: `pair:confirm:${sender}` }]] },
    });
    await markCandidateNotified(env.DB, sender, pair.connection_id, options.now().toISOString());
    return "candidate-notified";
  }
  if (message.chat.id !== pair.chat_id || (sender !== pair.owner_id && sender !== pair.partner_id)) return "ignored";
  const result = parseCopiedResult(message.text, message.message_id);
  if (!result || result.gameDate > gameToday(options.now())) return "ignored";
  return saveScore(env.DB, { ...result, playerSlot: sender === pair.owner_id ? 1 : 2 }, options.now().toISOString());
}

async function handleUpdate(update, env, options) {
  if (update?.message) return handleDirect(update.message, env, options);
  if (update?.business_connection) return handleConnection(update.business_connection, env);
  if (update?.callback_query) return handleCallback(update.callback_query, env, options);
  if (update?.business_message) return handleBusiness(update.business_message, env, options);
  return "ignored";
}

export async function handleRequest(request, env, injected = {}) {
  const options = { now: injected.now ?? (() => new Date()), fetcher: injected.fetcher ?? fetch, logger: injected.logger ?? console };
  const url = new URL(request.url);
  if (url.pathname === "/api/scores") {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    const month = url.searchParams.get("month") ?? "";
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return json({ error: "Use month=YYYY-MM" }, 400);
    if (!env.DB) return json({ error: "Storage unavailable" }, 503);
    try { return json({ month, scores: await getMonth(env.DB, month) }); }
    catch { options.logger.error("Score read failed"); return json({ error: "Storage unavailable" }, 503); }
  }
  if (url.pathname === "/api/summary") {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    if (!env.DB) return json({ error: "Storage unavailable" }, 503);
    try { return json(await getSummary(env.DB)); }
    catch { options.logger.error("Summary read failed"); return json({ error: "Storage unavailable" }, 503); }
  }
  if (url.pathname === "/api/version") {
    if (request.method !== "GET") return json({ error: "Method not allowed" }, 405);
    if (!env.DB) return json({ error: "Storage unavailable" }, 503);
    try { return json({ revision: await getRevision(env.DB) }); }
    catch { options.logger.error("Revision read failed"); return json({ error: "Storage unavailable" }, 503); }
  }
  if (url.pathname === "/api/telegram") {
    if (request.method !== "POST") return json({ error: "Method not allowed" }, 405);
    if (!env.TELEGRAM_WEBHOOK_SECRET || request.headers.get("X-Telegram-Bot-Api-Secret-Token") !== env.TELEGRAM_WEBHOOK_SECRET) return json({ error: "Unauthorized" }, 401);
    if (!env.DB || !env.TELEGRAM_BOT_TOKEN) return json({ error: "Service unavailable" }, 503);
    if (Number(request.headers.get("Content-Length") ?? 0) > 65536) return json({ error: "Update too large" }, 413);
    let update;
    try {
      const body = await request.text();
      if (new TextEncoder().encode(body).length > 65536) return json({ error: "Update too large" }, 413);
      update = JSON.parse(body);
      if (!update || typeof update !== "object") throw new Error("Invalid update");
    } catch { return json({ error: "Invalid JSON" }, 400); }
    try { return json({ status: await handleUpdate(update, env, options) }); }
    catch { options.logger.error("Telegram update failed; retry requested"); return json({ error: "Update unavailable; retry later" }, 503); }
  }
  if (url.pathname.startsWith("/api/")) return json({ error: "Not found" }, 404);
  if (!["GET", "HEAD"].includes(request.method)) return json({ error: "Method not allowed" }, 405);
  return env.ASSETS?.fetch(request) ?? new Response("Not found", { status: 404 });
}

export default { fetch: handleRequest };
