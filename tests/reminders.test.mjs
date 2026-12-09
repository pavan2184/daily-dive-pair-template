import test from "node:test";
import assert from "node:assert/strict";
import { makeDb } from "./helpers.mjs";
import { scheduleDailyReminders, deliverReminder } from "../src/worker.mjs";

test("1 PM Singapore schedules once, sends only for a recent chat, and ignores duplicate jobs", async () => {
  const DB = makeDb();
  DB.raw.exec(`INSERT INTO pairs (id, slug, owner_id, owner_name, partner_id, partner_name, chat_id, connection_id, connection_enabled, activated_on, last_incoming_at, created_at)
    VALUES (1, 'first-slug', 11, 'First', 22, 'Second', 22, 'c1', 1, '2026-11-14', '2026-11-15T04:30:00Z', 'now'),
           (2, 'stale-slug', 33, 'Third', 44, 'Fourth', 44, 'c2', 1, '2026-11-14', '2026-11-13T00:00:00Z', 'now')`);
  const jobs = [], calls = [];
  const env = { DB, PUBLIC_ORIGIN: "https://shared.example", TELEGRAM_BOT_TOKEN: "test",
    REMINDERS: { async sendBatch(messages) { jobs.push(...messages.map(m => m.body)); } } };
  const now = new Date("2026-11-15T05:00:00Z");
  await scheduleDailyReminders(env, { now: () => now });
  await scheduleDailyReminders(env, { now: () => now });
  assert.deepEqual(jobs, [{ pairId: 1, gameDate: "2026-11-15" }]);
  assert.equal(DB.raw.prepare("SELECT status FROM reminder_attempts WHERE pair_id = 2").get().status, "skipped");
  const fetcher = async (url, init) => {
    calls.push(JSON.parse(init.body));
    return Response.json({ ok: true, result: { message_id: 12 } });
  };
  await deliverReminder(env, jobs[0], { now: () => now, fetcher });
  await deliverReminder(env, jobs[0], { now: () => now, fetcher });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].business_connection_id, "c1");
  assert.equal(calls[0].chat_id, 22);
  assert.match(calls[0].text, /https:\/\/shared.example\/p\/first-slug/);
  assert.equal(DB.raw.prepare("SELECT status FROM reminder_attempts WHERE pair_id = 1").get().status, "sent");
  DB.close();
});

test("Telegram rejection records a failed attempt without duplicate sends", async () => {
  const DB = makeDb();
  DB.raw.exec(`INSERT INTO pairs (id, slug, owner_id, owner_name, partner_id, partner_name, chat_id, connection_id, connection_enabled, activated_on, last_incoming_at, created_at)
    VALUES (1, 'first-slug', 11, 'First', 22, 'Second', 22, 'c1', 1, '2026-11-14', '2026-11-15T04:30:00Z', 'now')`);
  const jobs = [];
  const env = { DB, PUBLIC_ORIGIN: "https://shared.example", TELEGRAM_BOT_TOKEN: "test",
    REMINDERS: { async sendBatch(messages) { jobs.push(...messages.map(m => m.body)); } } };
  const now = new Date("2026-11-15T05:00:00Z");
  await scheduleDailyReminders(env, { now: () => now });
  let attempts = 0;
  const fetcher = async () => { attempts++; return Response.json({ ok: false, description: "reply window closed" }, { status: 403 }); };
  await deliverReminder(env, jobs[0], { now: () => now, fetcher });
  await deliverReminder(env, jobs[0], { now: () => now, fetcher });
  assert.equal(attempts, 1);
  assert.equal(DB.raw.prepare("SELECT status FROM reminder_attempts").get().status, "failed");
  DB.close();
});

test("queue failure is recorded and New York daylight saving does not shift Singapore's 1 PM trigger", async () => {
  const DB = makeDb();
  DB.raw.exec(`INSERT INTO pairs (id, slug, owner_id, owner_name, partner_id, partner_name, chat_id, connection_id, connection_enabled, activated_on, last_incoming_at, created_at)
    VALUES (1, 'first-slug', 11, 'First', 22, 'Second', 22, 'c1', 1, '2026-10-01', '2026-11-01T04:30:00Z', 'now')`);
  const env = { DB, REMINDERS: { async sendBatch() { throw new Error("queue offline"); } } };
  await scheduleDailyReminders(env, { now: () => new Date("2026-11-01T05:00:00Z") });
  assert.equal(DB.raw.prepare("SELECT game_date, status FROM reminder_attempts").get().game_date, "2026-11-01");
  assert.equal(DB.raw.prepare("SELECT status FROM reminder_attempts").get().status, "failed");
  DB.raw.exec("UPDATE pairs SET last_incoming_at = '2027-03-14T04:30:00Z'");
  await scheduleDailyReminders(env, { now: () => new Date("2027-03-14T05:00:00Z") });
  assert.equal(DB.raw.prepare("SELECT game_date FROM reminder_attempts ORDER BY game_date DESC LIMIT 1").get().game_date, "2027-03-14");
  DB.close();
});
