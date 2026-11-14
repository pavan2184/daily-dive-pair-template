import { createInterface, emitKeypressEvents } from "node:readline";
import { stdin, stdout, stderr } from "node:process";
import { registerWebhook } from "../src/webhook.mjs";

if (!stdin.isTTY) {
  stderr.write("Run this command in an interactive terminal.\n");
  process.exitCode = 1;
} else {
  async function visibleQuestion(label) {
    const input = createInterface({ input: stdin, output: stdout });
    const answer = await new Promise(resolve => input.question(label, resolve));
    input.close();
    return answer.trim();
  }

  async function hiddenQuestion(label) {
    stdout.write(label);
    emitKeypressEvents(stdin);
    stdin.setRawMode(true);
    stdin.resume();
    return new Promise((resolve, reject) => {
      let answer = "";
      const onKey = (character, key) => {
        if (key?.ctrl && key.name === "c") {
          cleanup(); stdout.write("\n"); reject(new Error("Cancelled")); return;
        }
        if (key?.name === "return" || key?.name === "enter") {
          cleanup(); stdout.write("\n"); resolve(answer.trim()); return;
        }
        if (key?.name === "backspace") { answer = answer.slice(0, -1); return; }
        if (character && !key?.ctrl && !key?.meta) answer += character;
      };
      const cleanup = () => { stdin.off("keypress", onKey); stdin.setRawMode(false); stdin.pause(); };
      stdin.on("keypress", onKey);
    });
  }

  try {
    const workerUrl = await visibleQuestion("Worker URL (https://...workers.dev): ");
    const botToken = await hiddenQuestion("Telegram bot token (input hidden): ");
    const webhookSecret = await hiddenQuestion("Webhook secret (input hidden): ");
    const endpoint = await registerWebhook({ botToken, workerUrl, webhookSecret });
    stdout.write(`Webhook registered: ${endpoint}\n`);
  } catch (error) {
    stderr.write(`${error.message}\n`);
    process.exitCode = 1;
  }
}
