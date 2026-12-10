import test from "node:test";
import assert from "node:assert/strict";
import { registerWebhook } from "../src/webhook.mjs";

test("registration sets only the updates this template needs", async () => {
  const calls = [];
  const fetcher = async (url, init) => {
    calls.push({ url, body: JSON.parse(init.body) });
    return Response.json({ ok: true, result: true });
  };
  await registerWebhook({ botToken: "123:abc", workerUrl: "https://example.workers.dev", webhookSecret: "long-random-secret" }, fetcher);
  assert.equal(calls[0].body.url, "https://example.workers.dev/api/telegram");
  assert.deepEqual(calls[0].body.allowed_updates, ["message", "business_connection", "business_message", "callback_query", "my_chat_member"]);
  assert.equal(calls[0].body.secret_token, "long-random-secret");
});

test("registration rejects non-HTTPS endpoints and Telegram failures", async () => {
  await assert.rejects(registerWebhook({ botToken: "123:abc", workerUrl: "http://example.com", webhookSecret: "secret" }), /HTTPS/);
  await assert.rejects(registerWebhook({ botToken: "123:abc", workerUrl: "https://example.workers.dev", webhookSecret: "secret" }, async () => Response.json({ ok: false, description: "bad" }, { status: 400 })), /Telegram rejected/);
});
