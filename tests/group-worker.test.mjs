import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers.mjs";
import { handleRequest, scheduleDailyReminders, deliverReminder } from "../src/worker.mjs";

function fixture() {
  const DB = makeDb();
  const calls = [];
  const env = { DB, TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: "secret",
    BOT_USERNAME: "shared_dive_test_bot", MAX_PAIRS: "50", MAX_GROUPS: "25", MAX_GROUP_PLAYERS: "12",
    PUBLIC_ORIGIN: "https://example.workers.dev",
    ASSETS: { fetch: async request => new Response(new URL(request.url).pathname) } };
  let serial = 0;
  const injected = {
    now: () => new Date("2026-12-09T08:00:00Z"),
    randomSlug: () => `group-slug-${++serial}`,
    fetcher: async (url, init) => {
      const method = url.split("/").at(-1);
      const payload = JSON.parse(init.body);
      calls.push({ method, payload });
      if (method === "getChatAdministrators") return Response.json({ ok: true, result: [
        { status: "administrator", user: { id: 11 } },
        { status: "creator", user: { id: 33 } },
      ] });
      return Response.json({ ok: true, result: { message_id: calls.length } });
    },
  };
  const send = async update => handleRequest(new Request("https://example.workers.dev/api/telegram", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "secret" }, body: JSON.stringify(update),
  }), env, injected);
  const message = (chatId, sender, text, messageId = 1) => ({ message: {
    message_id: messageId, chat: { id: chatId, type: "supergroup", title: "Ocean Club" },
    from: { id: sender, first_name: sender === 11 ? "Alex" : "Sam" }, text,
  } });
  const callback = (chatId, sender, data, id) => ({ callback_query: {
    id, data, from: { id: sender, first_name: sender === 11 ? "Alex" : "Sam" },
    message: { chat: { id: chatId, type: "supergroup" } },
  } });
  return { DB, calls, env, injected, send, message, callback };
}

test("admin sets up a group and members join before scores are accepted", async () => {
  const f = fixture();
  const { DB, send, message, callback, env, injected } = f;
  assert.equal((await (await send(message(-1001, 11, "/dive_setup"))).json()).status, "group-created");
  assert.equal((await (await send(message(-1001, 22, "Krillion #147\n330", 2))).json()).status, "ignored");
  assert.equal((await (await send(callback(-1001, 11, "group:join:1", "join-11"))).json()).status, "group-joined");
  assert.equal((await (await send(callback(-1001, 22, "group:join:1", "join-22"))).json()).status, "group-joined");
  assert.equal((await (await send(message(-1001, 22, "Krillion #146\n330", 3))).json()).status, "ignored");
  assert.equal((await (await send(message(-1001, 22, "Krillion #147\n330", 4))).json()).status, "recorded");
  const response = await handleRequest(new Request("https://example.workers.dev/api/g/group-slug-1/scores?month=2026-12"), env, injected);
  assert.equal(response.status, 200);
  assert.equal((await response.json()).scores[0].score, 330);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/g/group-slug-1"), env, injected)).status, 200);
  DB.close();
});

test("group setup is admin-only and scores stay isolated across groups", async () => {
  const { DB, send, message, callback, env, injected } = fixture();
  assert.equal((await (await send(message(-1001, 22, "/dive_setup"))).json()).status, "ignored");
  assert.equal((await (await send(message(-1001, 11, "/dive_setup", 2))).json()).status, "group-created");
  assert.equal((await (await send(message(-1002, 33, "/dive_setup", 3))).json()).status, "group-created");
  assert.equal((await (await send(callback(-1002, 22, "group:join:1", "wrong-chat"))).json()).status, "ignored");
  await send(callback(-1001, 22, "group:join:1", "join-a"));
  await send(callback(-1002, 22, "group:join:2", "join-b"));
  await send(message(-1001, 22, "Krillion #147\n300", 4));
  await send(message(-1002, 22, "Krillion #147\n450", 4));
  const get = async slug => (await (await handleRequest(new Request(
    `https://example.workers.dev/api/g/${slug}/scores?month=2026-12`), env, injected)).json()).scores;
  assert.equal((await get("group-slug-1"))[0].score, 300);
  assert.equal((await get("group-slug-2"))[0].score, 450);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/g/group-slug-1/summary", { method: "POST" }), env, injected)).status, 405);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/g/unknown-group/summary"), env, injected)).status, 404);
  DB.close();
});

test("duplicate copies stay singular, conflicts are reviewed, and only admins correct", async () => {
  const { DB, send, message, callback, env, injected } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  await send(callback(-1001, 22, "group:join:1", "join-22"));
  assert.equal((await (await send(message(-1001, 22, "Krillion #147\n300", 2))).json()).status, "recorded");
  assert.equal((await (await send(message(-1001, 22, "Krillion #147\n300", 3))).json()).status, "duplicate");
  assert.equal((await (await send(message(-1001, 22, "Krillion #147\n350", 4))).json()).status, "conflict");
  assert.equal((await (await send(message(-1001, 22, "/dive_correct #147 22 350", 5))).json()).status, "ignored");
  assert.equal((await (await send(message(-1001, 11, "/dive_correct #147 22 350", 6))).json()).status, "corrected");
  const score = await handleRequest(new Request("https://example.workers.dev/api/g/group-slug-1/scores?month=2026-12"), env, injected);
  assert.equal((await score.json()).scores[0].score, 350);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM group_score_conflicts").get().n, 1);
  assert.equal(DB.raw.prepare("SELECT actor_id FROM group_score_corrections").get().actor_id, 11);
  DB.close();
});

test("leaving keeps earlier scores but stops new dives, and forgetting erases history", async () => {
  const { DB, send, message, callback, injected } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  await send(callback(-1001, 22, "group:join:1", "join-22"));
  await send(message(-1001, 22, "Krillion #147\n300", 2));
  assert.equal((await (await send(message(-1001, 22, "/dive_leave", 3))).json()).status, "group-left");
  injected.now = () => new Date("2026-12-10T08:00:00Z");
  assert.equal((await (await send(message(-1001, 22, "Krillion #148\n350", 4))).json()).status, "ignored");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM group_scores").get().n, 1);
  assert.equal((await (await send(message(-1001, 22, "/dive_forget", 5))).json()).status, "forget-pending");
  assert.equal((await (await send(callback(-1001, 22, "group:forget:1:22", "forget-22"))).json()).status, "group-forgotten");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM group_scores").get().n, 0);
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM group_players").get().n, 0);
  DB.close();
});

test("admins can remove a player and delete only their own group after confirmation", async () => {
  const { DB, send, message, callback, env, injected } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  await send(message(-1002, 33, "/dive_setup", 2));
  await send(callback(-1001, 22, "group:join:1", "join-22"));
  assert.equal((await (await send(message(-1001, 22, "/dive_remove 22", 3))).json()).status, "ignored");
  assert.equal((await (await send(message(-1001, 11, "/dive_remove 22", 4))).json()).status, "group-removed");
  assert.equal((await (await send(message(-1001, 22, "/dive_delete", 5))).json()).status, "ignored");
  assert.equal((await (await send(message(-1001, 11, "/dive_delete", 6))).json()).status, "delete-pending");
  assert.equal((await (await send(callback(-1001, 22, "group:delete:1", "bad-delete"))).json()).status, "ignored");
  assert.equal((await (await send(callback(-1001, 11, "group:delete:1", "good-delete"))).json()).status, "group-deleted");
  assert.equal((await handleRequest(new Request("https://example.workers.dev/g/group-slug-1"), env, injected)).status, 404);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/g/group-slug-2"), env, injected)).status, 200);
  DB.close();
});

test("public group summary has totals but never exposes Telegram IDs", async () => {
  const { DB, send, message, callback, env, injected } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  await send(callback(-1001, 11, "group:join:1", "a"));
  await send(callback(-1001, 22, "group:join:1", "b"));
  injected.now = () => new Date("2026-12-10T08:00:00Z");
  await send(message(-1001, 11, "Krillion #147\n230", 2));
  await send(message(-1001, 22, "Krillion #147\n330", 3));
  const summary = await (await handleRequest(new Request(
    "https://example.workers.dev/api/g/group-slug-1/summary?month=2026-12"), env, injected)).json();
  assert.equal(summary.players.find(player => player.name === "Sam").wins, 1);
  assert.equal(summary.players.find(player => player.name === "Sam").points, 330);
  assert.equal(summary.completedDays, 1);
  assert.equal(JSON.stringify(summary).includes('"userId":22'), false);
  const score = await (await handleRequest(new Request(
    "https://example.workers.dev/api/g/group-slug-1/scores?month=2026-12"), env, injected)).json();
  assert.match(score.scores[0].userId, /^p\d+$/);
  DB.close();
});

test("group reminders queue once at Singapore 1 PM and retry failures without duplicate sends", async () => {
  const { DB, send, message, callback, env, injected, calls } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  await send(callback(-1001, 11, "group:join:1", "a"));
  await send(callback(-1001, 22, "group:join:1", "b"));
  const queued = [];
  env.REMINDERS = { sendBatch: async batch => queued.push(...batch.map(item => item.body)) };
  injected.now = () => new Date("2026-12-09T05:00:00Z");
  await scheduleDailyReminders(env, injected);
  await scheduleDailyReminders(env, injected);
  assert.equal(queued.filter(item => item.groupId === 1).length, 1);
  const before = calls.filter(call => call.method === "sendMessage").length;
  await deliverReminder(env, queued.find(item => item.groupId === 1), injected);
  await deliverReminder(env, queued.find(item => item.groupId === 1), injected);
  assert.equal(calls.filter(call => call.method === "sendMessage").length, before + 1);
  assert.equal(DB.raw.prepare("SELECT status FROM group_reminders").get().status, "sent");
  DB.close();
});

test("joining again cancels a pending leave and caps active membership", async () => {
  const { DB, send, message, callback, env } = fixture();
  env.MAX_GROUP_PLAYERS = "2";
  await send(message(-1001, 11, "/dive_setup"));
  await send(callback(-1001, 11, "group:join:1", "a"));
  await send(callback(-1001, 22, "group:join:1", "b"));
  await send(message(-1001, 22, "/dive_leave", 2));
  assert.equal((await (await send(callback(-1001, 22, "group:join:1", "rejoin"))).json()).status, "group-joined");
  assert.equal(DB.raw.prepare("SELECT left_on FROM group_memberships WHERE user_id = 22").get().left_on, null);
  assert.equal((await (await send(callback(-1001, 33, "group:join:1", "full"))).json()).status, "group-full");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM group_players").get().n, 2);
  DB.close();
});

test("a failed group reminder is recorded and a Telegram send failure does not lose a score", async () => {
  const { DB, send, message, callback, env, injected } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  await send(callback(-1001, 11, "group:join:1", "a"));
  await send(callback(-1001, 22, "group:join:1", "b"));
  env.REMINDERS = { sendBatch: async () => {} };
  injected.now = () => new Date("2026-12-09T05:00:00Z");
  await scheduleDailyReminders(env, injected);
  injected.fetcher = async () => Response.json({ ok: false }, { status: 500 });
  await deliverReminder(env, { groupId: 1, gameDate: "2026-12-09" }, injected);
  assert.equal(DB.raw.prepare("SELECT status FROM group_reminders").get().status, "failed");
  const response = await send(message(-1001, 22, "Krillion #147\n310", 2));
  assert.equal((await response.json()).status, "recorded");
  assert.equal(DB.raw.prepare("SELECT score FROM group_scores").get().score, 310);
  DB.close();
});

test("a player leaving the Telegram group stops future scores without erasing history", async () => {
  const { DB, send, message, callback, injected } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  await send(callback(-1001, 22, "group:join:1", "b"));
  await send(message(-1001, 22, "Krillion #147\n300", 2));
  const left = message(-1001, 11, "", 3);
  left.message.left_chat_member = { id: 22, first_name: "Sam" };
  assert.equal((await (await send(left)).json()).status, "group-player-left");
  injected.now = () => new Date("2026-12-10T08:00:00Z");
  assert.equal((await (await send(message(-1001, 22, "Krillion #148\n350", 4))).json()).status, "ignored");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM group_scores").get().n, 1);
  DB.close();
});

test("a Telegram group upgrade retains its calendar and rejects the old chat ID", async () => {
  const { DB, send, message, callback, env, injected } = fixture();
  await send(message(-1001, 11, "/dive_setup"));
  const migrated = message(-1001, 11, "", 2);
  migrated.message.migrate_to_chat_id = -1002;
  assert.equal((await (await send(migrated)).json()).status, "group-migrated");
  assert.equal((await (await send(callback(-1001, 22, "group:join:1", "old"))).json()).status, "ignored");
  assert.equal((await (await send(callback(-1002, 22, "group:join:1", "new"))).json()).status, "group-joined");
  assert.equal((await (await send(message(-1002, 22, "Krillion #147\n310", 3))).json()).status, "recorded");
  assert.equal((await handleRequest(new Request("https://example.workers.dev/g/group-slug-1"), env, injected)).status, 200);
  DB.close();
});
