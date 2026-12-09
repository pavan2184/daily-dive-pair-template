import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers.mjs";
import { handleRequest } from "../src/worker.mjs";

function fixture() {
  const DB = makeDb();
  const calls = [];
  const env = { DB, TELEGRAM_BOT_TOKEN: "test-token", TELEGRAM_WEBHOOK_SECRET: "secret",
    BOT_USERNAME: "shared_dive_test_bot", MAX_PAIRS: "50",
    ASSETS: { fetch: async request => new Response(new URL(request.url).pathname === "/welcome.html" ?
      '<a href="{{BOT_URL}}">START YOUR PAIR</a>' : new URL(request.url).pathname, { status: 200 }) } };
  let serial = 0;
  const injected = { now: () => new Date("2026-11-14T09:00:00Z"),
    randomSlug: () => `pair-slug-${++serial}`, randomToken: () => `invite-token-${++serial}`,
    fetcher: async (url, init) => {
      calls.push({ method: url.split("/").at(-1), payload: JSON.parse(init.body) });
      return Response.json({ ok: true, result: { message_id: calls.length } });
    } };
  const send = async update => handleRequest(new Request("https://example.workers.dev/api/telegram", {
    method: "POST", headers: { "X-Telegram-Bot-Api-Secret-Token": "secret" }, body: JSON.stringify(update),
  }), env, injected);
  const direct = (id, text, messageId = 1) => ({ message: { message_id: messageId, chat: { id, type: "private" },
    from: { id, first_name: `Player ${id}` }, text } });
  const connection = (id, owner) => ({ business_connection: { id, user: { id: owner }, is_enabled: true } });
  const business = (connectionId, sender, peer, text, messageId) => ({ business_message: {
    business_connection_id: connectionId, message_id: messageId, chat: { id: peer, type: "private" },
    from: { id: sender, first_name: `Player ${sender}` }, text } });
  const callback = (id, sender, data) => ({ callback_query: { id, from: { id: sender }, data,
    message: { chat: { id: sender, type: "private" } } } });
  return { DB, calls, env, injected, send, direct, connection, business, callback };
}

test("two independently approved chats keep their calendars and corrections separate", async () => {
  const f = fixture();
  const { send, direct, connection, business, callback, calls, DB, env, injected } = f;
  for (const [owner, peer, id] of [[11, 22, "c11"], [33, 44, "c33"]]) {
    assert.equal((await (await send(direct(owner, "/start"))).json()).status, "created");
    await send(connection(id, owner));
    assert.equal((await (await send(business(id, peer, peer, "hello", 2))).json()).status, "candidate-notified");
    assert.equal((await (await send(callback(`cb-${owner}`, owner, `pair:confirm:${owner === 11 ? 1 : 2}:${peer}`))).json()).status, "owner-approved");
    const invite = calls.at(-2).payload.text.match(/start=join_(invite-token-\d+)/)?.[1] ?? calls.at(-1).payload.text.match(/start=join_(invite-token-\d+)/)?.[1];
    assert.ok(invite);
    assert.equal((await (await send(direct(peer, `/start join_${invite}`, 3))).json()).status, "joined");
  }
  assert.equal((await (await send(business("c11", 22, 22, "Krillion #122 🦐\n210", 4))).json()).status, "recorded");
  assert.equal((await (await send(business("c33", 44, 44, "Krillion #122 🦐\n320", 4))).json()).status, "recorded");
  const score = async slug => (await (await handleRequest(new Request(`https://example.workers.dev/api/p/${slug}/scores?month=2026-11`), env, injected)).json()).scores;
  assert.equal((await score("pair-slug-1"))[0].score, 210);
  assert.equal((await score("pair-slug-3"))[0].score, 320);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/p/unknown/summary"), env, injected)).status, 404);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/p/pair-slug-1/scores?month=2026-11", { method: "POST" }), env, injected)).status, 405);
  await send(direct(11, "/correct #122 2 250", 5));
  assert.equal((await score("pair-slug-1"))[0].score, 250);
  assert.equal((await score("pair-slug-3"))[0].score, 320);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/p/pair-slug-1"), env, injected)).status, 200);
  const welcome = await handleRequest(new Request("https://example.workers.dev/"), env, injected);
  assert.equal(welcome.status, 200);
  assert.match(await welcome.text(), /https:\/\/t\.me\/shared_dive_test_bot/);
  DB.close();
});

test("partner must approve, wrong senders and chats fail, and either member can delete", async () => {
  const f = fixture();
  const { send, direct, connection, business, callback, DB, env, injected } = f;
  await send(direct(11, "/start"));
  await send(connection("c11", 11));
  await send(business("c11", 22, 22, "hello", 2));
  await send(callback("cb-1", 11, "pair:confirm:1:22"));
  assert.equal((await (await send(business("c11", 22, 22, "Krillion #122 🦐\n200", 3))).json()).status, "ignored");
  assert.equal((await handleRequest(new Request("https://example.workers.dev/p/pair-slug-1"), env, injected)).status, 404);
  assert.equal((await (await send(direct(99, "/start join_invite-token-2", 4))).json()).status, "invalid-invite");
  await send(direct(22, "/start join_invite-token-2", 5));
  for (const item of [business("c11", 99, 22, "Krillion #122 🦐\n200", 6),
    business("c11", 22, 99, "Krillion #122 🦐\n200", 7),
    business("wrong", 22, 22, "Krillion #122 🦐\n200", 8)]) {
    assert.equal((await (await send(item)).json()).status, "ignored");
  }
  assert.equal((await (await send(business("c11", 22, 22, "Krillion #122 🦐\n200", 9))).json()).status, "recorded");
  await send(direct(22, "/deletepair pair-slug-1", 10));
  assert.equal((await (await send(callback("cb-delete", 22, "pair:delete:1"))).json()).status, "deleted");
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/p/pair-slug-1/summary"), env, injected)).status, 404);
  DB.close();
});

test("public writes and untrusted webhook requests are rejected", async () => {
  const { DB, env, injected } = fixture();
  const url = "https://example.workers.dev/api/telegram";
  assert.equal((await handleRequest(new Request(url, { method: "POST", body: "{}" }), env, injected)).status, 401);
  assert.equal((await handleRequest(new Request("https://example.workers.dev/api/p/unknown-slug/summary", { method: "POST" }), env, injected)).status, 405);
  DB.close();
});

test("signup pauses at the confirmed-pair cap but an existing owner can still open the bot", async () => {
  const { DB, env, send, direct } = fixture();
  env.MAX_PAIRS = "1";
  DB.raw.exec(`INSERT INTO pairs (slug, owner_id, owner_name, partner_id, partner_name, activated_on, created_at)
    VALUES ('first-active', 11, 'First', 22, 'Second', '2026-11-14', 'now')`);
  assert.equal((await (await send(direct(33, "/start"))).json()).status, "full");
  assert.equal(DB.raw.prepare("SELECT COUNT(*) AS n FROM pairs").get().n, 1);
  assert.equal((await (await send(direct(11, "/start"))).json()).status, "existing");
  DB.close();
});

test("delayed owner command retries do not undo later names or connections", async () => {
  const { DB, send, direct, connection } = fixture();
  await send(direct(11, "/start"));
  await send(connection("old-connection", 11));
  await send(direct(11, "/names First | Pair", 20));
  await send(direct(11, "/names New | Names", 21));
  await send(direct(11, "/names First | Pair", 20));
  assert.equal(DB.raw.prepare("SELECT owner_name FROM pairs").get().owner_name, "New");
  await send(direct(11, "/reconnect", 22));
  await send(connection("new-connection", 11));
  await send(direct(11, "/reconnect", 22));
  assert.equal(DB.raw.prepare("SELECT connection_id FROM pairs").get().connection_id, "new-connection");
  DB.close();
});

test("wrong owner callback and storage failures do not expose pair data", async () => {
  const { DB, env, injected, send, direct, connection, business, callback } = fixture();
  await send(direct(11, "/start"));
  await send(connection("c11", 11));
  await send(business("c11", 22, 22, "hello", 2));
  assert.equal((await (await send(callback("bad", 99, "pair:confirm:1:22"))).json()).status, "ignored");
  assert.equal(DB.raw.prepare("SELECT owner_approved FROM candidates").get().owner_approved, 0);
  const offline = { ...env, DB: { prepare() { throw new Error("offline"); } } };
  const response = await handleRequest(new Request("https://example.workers.dev/api/p/pair-slug-1/summary"), offline, {
    ...injected, logger: { error() {} },
  });
  assert.equal(response.status, 503);
  DB.close();
});

test("a delayed Telegram message keeps its original time for reminder eligibility", async () => {
  const { DB, send, business } = fixture();
  DB.raw.exec(`INSERT INTO pairs (slug, owner_id, owner_name, partner_id, partner_name, chat_id, connection_id, connection_enabled, activated_on, created_at)
    VALUES ('active-pair-123', 11, 'First', 22, 'Second', 22, 'c11', 1, '2026-11-01', 'now')`);
  const delayed = business("c11", 22, 22, "hello", 10);
  delayed.business_message.date = Math.floor(Date.parse("2026-11-12T09:00:00Z") / 1000);
  await send(delayed);
  assert.equal(DB.raw.prepare("SELECT last_incoming_at FROM pairs").get().last_incoming_at, "2026-11-12T09:00:00.000Z");
  DB.close();
});
