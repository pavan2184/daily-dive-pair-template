import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers.mjs";
import { handleRequest } from "../src/worker.mjs";

function fixture() {
  const db = makeDb();
  const calls = [];
  const errors = [];
  const env = { DB: db, TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: "webhook-secret", SETUP_CODE: "a-long-random-one-time-code-value" };
  const options = {
    now: () => new Date("2026-11-14T09:00:00Z"),
    logger: { error: message => errors.push(message) },
    fetcher: async (url, init) => {
      calls.push({ method: url.split("/").at(-1), payload: JSON.parse(init.body) });
      return Response.json({ ok: true, result: { message_id: calls.length } });
    },
  };
  const send = async (update, secret = env.TELEGRAM_WEBHOOK_SECRET) => handleRequest(new Request("https://example.workers.dev/api/telegram", {
    method: "POST", headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": secret }, body: JSON.stringify(update),
  }), env, options);
  return { db, calls, errors, env, options, send };
}

test("public reads work but Telegram writes require the webhook secret", async () => {
  const { db, env, options, send } = fixture();
  const month = await handleRequest(new Request("https://example.workers.dev/api/scores?month=2026-11"), env, options);
  assert.equal(month.status, 200);
  assert.deepEqual((await month.json()).scores, []);
  const summary = await handleRequest(new Request("https://example.workers.dev/api/summary"), env, options);
  assert.deepEqual((await summary.json()).names, ["Player 1", "Player 2"]);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/scores?month=bad"), env, options)).status, 400);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/scores", { method: "POST" }), env, options)).status, 405);
  assert.equal((await send({}, "wrong")).status, 401);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/version", { method: "POST" }), env, options)).status, 405);
  db.close();
});

test("public revision advances only when visible data changes", async () => {
  const { db, env, options, send } = fixture();
  const version = async () => (await (await handleRequest(new Request("https://example.workers.dev/api/version"), env, options)).json()).revision;
  assert.equal(await version(), 0);
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,partner_id,partner_name,chat_id,connection_id,connection_enabled,confirmed_on,created_at) VALUES (1,11,'First',22,'Second',22,'c',1,'2026-11-14','now')");
  assert.equal(await version(), 1);
  const business = (score, id) => ({ business_message: { business_connection_id: "c", message_id: id,
    chat: { id: 22, type: "private" }, from: { id: 22 }, text: `Krillion #122 🦐\n${score}` } });
  await send(business(200, 3));
  assert.equal(await version(), 2);
  await send(business(200, 3));
  await send(business(300, 4));
  assert.equal(await version(), 2);
  db.close();
});

test("one owner claims the bot, confirms a candidate, and both scores appear", async () => {
  const { db, calls, env, options, send } = fixture();
  const direct = (id, text, messageId = 1) => ({ message: { message_id: messageId, chat: { id, type: "private" }, from: { id, first_name: "First" }, text } });
  assert.equal((await (await send(direct(11, `/start ${env.SETUP_CODE}`))).json()).status, "claimed");
  assert.equal((await (await send(direct(99, `/start ${env.SETUP_CODE}`))).json()).status, "ignored");
  assert.equal((await (await send({ business_connection: { id: "connection-11", user: { id: 11 }, is_enabled: true } })).json()).status, "connection-updated");
  const business = (senderId, chatId, text, messageId) => ({ business_message: {
    business_connection_id: "connection-11", message_id: messageId,
    chat: { id: chatId, type: "private" }, from: { id: senderId, first_name: "Second" }, text,
  } });
  assert.equal((await (await send(business(22, 22, "hello", 2))).json()).status, "candidate-notified");
  assert.equal(calls.at(-1).payload.reply_markup.inline_keyboard[0][0].callback_data, "pair:confirm:22");
  assert.match(calls.at(-1).payload.text, /Telegram ID 22/);
  assert.equal((await (await send({ callback_query: { id: "callback-1", from: { id: 11 }, data: "pair:confirm:22", message: { chat: { id: 11, type: "private" } } } })).json()).status, "confirmed");
  assert.equal((await (await send(business(11, 22, "Krillion #122 🦐\n240", 3))).json()).status, "recorded");
  assert.equal((await (await send(business(22, 22, "Krillion #122 🦐\n260", 4))).json()).status, "recorded");
  const month = await handleRequest(new Request("https://example.workers.dev/api/scores?month=2026-11"), env, options);
  assert.equal((await month.json()).scores.length, 2);
  const summary = await handleRequest(new Request("https://example.workers.dev/api/summary"), env, options);
  assert.deepEqual((await summary.json()).wins, [0, 1]);
  db.close();
});

test("wrong chat and sender cannot record, duplicates and conflicts stay safe", async () => {
  const { db, env, options, send } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,partner_id,partner_name,chat_id,connection_id,connection_enabled,confirmed_on,created_at) VALUES (1,11,'First',22,'Second',22,'c',1,'2026-11-14','now')");
  const message = (from, chat, score, id, connection = "c") => ({ business_message: { business_connection_id: connection,
    message_id: id, from: { id: from }, chat: { id: chat, type: "private" }, text: `Krillion #122 🦐\n${score}` } });
  for (const update of [message(99,22,200,1), message(22,99,200,2), message(22,22,200,3,"wrong")]) {
    assert.equal((await (await send(update)).json()).status, "ignored");
  }
  assert.equal((await (await send(message(22,22,200,4))).json()).status, "recorded");
  assert.equal((await (await send(message(22,22,200,4))).json()).status, "duplicate");
  assert.equal((await (await send(message(22,22,300,5))).json()).status, "conflict");
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM score_conflicts").get().n, 1);
  db.close();
});

test("confirmed players can backfill older copied dives but cannot post future dives", async () => {
  const { db, env, options, send } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,partner_id,partner_name,chat_id,connection_id,connection_enabled,confirmed_on,created_at) VALUES (1,11,'First',22,'Second',22,'c',1,'2026-11-14','now')");
  const message = (text, id) => ({ business_message: { business_connection_id: "c", message_id: id,
    from: { id: 22 }, chat: { id: 22, type: "private" }, text } });
  assert.equal((await (await send(message("Krillion ⟲ #17 🦐\n205", 10))).json()).status, "recorded");
  assert.equal((await (await send(message("Krillion #123 🦐\n205", 11))).json()).status, "ignored");
  assert.equal((await (await handleRequest(new Request("https://example.workers.dev/api/scores?month=2026-08"), env, options)).json()).scores[0].score, 205);
  db.close();
});

test("a delayed correction retry cannot overwrite a newer correction", async () => {
  const { db, env, send } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,partner_id,partner_name,chat_id,connection_id,connection_enabled,confirmed_on,created_at) VALUES (1,11,'First',22,'Second',22,'c',1,'2026-11-14','now')");
  db.raw.exec("INSERT INTO scores VALUES ('2026-11-14',1,122,240,3,'now')");
  const direct = (id, score) => ({ message: { message_id: id, chat: { id: 11, type: "private" }, from: { id: 11 }, text: `/correct #122 1 ${score}` } });
  assert.equal((await (await send(direct(7, 300))).json()).status, "corrected");
  assert.equal((await (await send(direct(8, 350))).json()).status, "corrected");
  await send(direct(7, 300));
  assert.equal(db.raw.prepare("SELECT score FROM scores").get().score, 350);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM score_corrections").get().n, 2);
  db.close();
});

test("owner commands replay their stored reply after a Telegram failure without repeating mutations", async () => {
  const { db, env, options, send, calls } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,partner_id,partner_name,chat_id,connection_id,connection_enabled,confirmed_on,created_at) VALUES (1,11,'First',22,'Second',22,'c',1,'2026-11-14','now')");
  db.raw.exec("INSERT INTO scores VALUES ('2026-11-14',1,122,240,3,'now')");
  const direct = (id, text) => ({ message: { message_id: id, chat: { id: 11, type: "private" }, from: { id: 11 }, text } });
  const request = update => new Request("https://example.workers.dev/api/telegram", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET }, body: JSON.stringify(update) });
  const failed = await handleRequest(request(direct(7, "/correct #122 1 300")), env, { ...options,
    fetcher: async () => Response.json({ ok: false }, { status: 500 }) });
  assert.equal(failed.status, 503);
  assert.equal(db.raw.prepare("SELECT score FROM scores").get().score, 300);
  await send(direct(8, "/correct #122 1 350"));
  await send(direct(7, "/correct #122 1 300"));
  assert.equal(db.raw.prepare("SELECT score FROM scores").get().score, 350);
  assert.match(calls.at(-1).payload.text, /now 300/);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM score_corrections").get().n, 2);
  await send(direct(9, "/names Alice | Bob"));
  await send(direct(10, "/names Later | Names"));
  await send(direct(9, "/names Alice | Bob"));
  assert.equal(db.raw.prepare("SELECT owner_name FROM pair").get().owner_name, "Later");
  await send(direct(11, "/status"));
  assert.match(calls.at(-1).payload.text, /Latest recorded dive: 2026-11-14/);
  db.close();
});

test("only owner can correct a recorded score and correction is audited", async () => {
  const { db, env, options, send } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,partner_id,partner_name,chat_id,connection_id,connection_enabled,confirmed_on,created_at) VALUES (1,11,'First',22,'Second',22,'c',1,'2026-11-14','now')");
  db.raw.exec("INSERT INTO scores VALUES ('2026-11-14',1,122,240,3,'now')");
  const direct = (id, text, messageId) => ({ message: { message_id: messageId, chat: { id, type: "private" }, from: { id }, text } });
  assert.equal((await (await send(direct(22, "/correct #122 1 300", 5))).json()).status, "ignored");
  assert.equal((await (await send(direct(11, "/correct #122 1 300", 6))).json()).status, "corrected");
  assert.equal(db.raw.prepare("SELECT score FROM scores").get().score, 300);
  assert.equal(db.raw.prepare("SELECT count(*) AS n FROM score_corrections").get().n, 1);
  db.close();
});

test("Telegram send and storage failures ask Telegram to retry", async () => {
  const { db, env, options, send } = fixture();
  const update = { message: { message_id: 1, chat: { id: 11, type: "private" }, from: { id: 11 }, text: `/start ${env.SETUP_CODE}` } };
  const failed = await handleRequest(new Request("https://example.workers.dev/api/telegram", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET }, body: JSON.stringify(update) }), env, { ...options, fetcher: async () => Response.json({ ok: false }, { status: 500 }) });
  assert.equal(failed.status, 503);
  assert.equal((await (await send(update)).json()).status, "claimed");
  const missingDb = await handleRequest(new Request("https://example.workers.dev/api/summary"), { ...env, DB: null }, options);
  assert.equal(missingDb.status, 503);
  db.close();
});

test("candidate confirmation is owner-only and failed notice can be retried", async () => {
  const { db, env, options, send } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,connection_id,connection_enabled,created_at) VALUES (1,11,'First','c',1,'now')");
  const candidate = { business_message: { business_connection_id: "c", message_id: 2,
    chat: { id: 22, type: "private" }, from: { id: 22, first_name: "Second" }, text: "hello" } };
  const failed = await handleRequest(new Request("https://example.workers.dev/api/telegram", { method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET }, body: JSON.stringify(candidate) }), env, { ...options, fetcher: async () => Response.json({ ok: false }, { status: 500 }) });
  assert.equal(failed.status, 503);
  assert.equal((await (await send(candidate)).json()).status, "candidate-notified");
  const callback = id => ({ callback_query: { id: "callback-1", from: { id }, data: "pair:confirm:22", message: { chat: { id: 11, type: "private" } } } });
  assert.equal((await (await send(callback(99))).json()).status, "ignored");
  assert.equal((await (await send(callback(11))).json()).status, "confirmed");
  db.close();
});

test("a changed connection is ignored and owner can reject a mistaken candidate", async () => {
  const { db, env, send } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,connection_id,connection_enabled,created_at) VALUES (1,11,'First','c',1,'now')");
  assert.equal((await (await send({ business_connection: { id: "other", user: { id: 11 }, is_enabled: true } })).json()).status, "ignored");
  assert.equal(db.raw.prepare("SELECT connection_id FROM pair").get().connection_id, "c");
  const candidate = id => ({ business_message: { business_connection_id: "c", message_id: id,
    chat: { id, type: "private" }, from: { id, first_name: `Person ${id}` }, text: "hello" } });
  assert.equal((await (await send(candidate(22))).json()).status, "candidate-notified");
  assert.equal((await (await send(candidate(33))).json()).status, "ignored");
  const reject = { message: { message_id: 50, chat: { id: 11, type: "private" }, from: { id: 11 }, text: "/reject" } };
  assert.equal((await (await send(reject)).json()).status, "candidate-rejected");
  assert.equal((await (await send(candidate(33))).json()).status, "candidate-notified");
  const reconnect = { message: { message_id: 51, chat: { id: 11, type: "private" }, from: { id: 11 }, text: "/reconnect" } };
  assert.equal((await (await send(reconnect)).json()).status, "connection-reset");
  assert.equal((await (await send({ business_connection: { id: "new", user: { id: 11 }, is_enabled: true } })).json()).status, "connection-updated");
  assert.equal(db.raw.prepare("SELECT connection_id FROM pair").get().connection_id, "new");
  db.close();
});

test("old reject and reconnect retries leave a newly chosen candidate and connection intact", async () => {
  const { db, send } = fixture();
  db.raw.exec("INSERT INTO pair (id,owner_id,owner_name,connection_id,connection_enabled,created_at) VALUES (1,11,'First','c',1,'now')");
  db.raw.exec("INSERT INTO candidates (peer_id,connection_id,display_name) VALUES (22,'c','Second')");
  const direct = (id, text) => ({ message: { message_id: id, chat: { id: 11, type: "private" }, from: { id: 11 }, text } });
  await send(direct(50, "/reject"));
  db.raw.exec("INSERT INTO candidates (peer_id,connection_id,display_name) VALUES (33,'c','Third')");
  await send(direct(50, "/reject"));
  assert.equal(db.raw.prepare("SELECT peer_id FROM candidates").get().peer_id, 33);
  await send(direct(51, "/reconnect"));
  await send({ business_connection: { id: "new", user: { id: 11 }, is_enabled: true } });
  await send(direct(51, "/reconnect"));
  assert.equal(db.raw.prepare("SELECT connection_id FROM pair").get().connection_id, "new");
  db.close();
});

test("invalid payloads and storage errors return safe HTTP errors", async () => {
  const { db, errors, env, options } = fixture();
  const url = "https://example.workers.dev/api/telegram";
  const headers = { "X-Telegram-Bot-Api-Secret-Token": env.TELEGRAM_WEBHOOK_SECRET };
  assert.equal((await handleRequest(new Request(url, { method: "POST", headers, body: "not-json" }), env, options)).status, 400);
  const update = { business_message: { business_connection_id: "c", message_id: 3, chat: { id: 22, type: "private" }, from: { id: 22 }, text: "Krillion #122 🦐\n250" } };
  const unavailable = await handleRequest(new Request(url, { method: "POST", headers, body: JSON.stringify(update) }), { ...env, DB: { prepare() { throw new Error("database offline"); } } }, options);
  assert.equal(unavailable.status, 503);
  assert.equal((await unavailable.json()).error, "Update unavailable; retry later");
  assert.deepEqual(errors, ["Telegram update failed; retry requested"]);
  db.close();
});
