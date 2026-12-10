export async function registerWebhook({ botToken, workerUrl, webhookSecret }, fetcher = fetch) {
  let base;
  try { base = new URL(workerUrl); } catch { throw new Error("Use an HTTPS Worker URL"); }
  if (base.protocol !== "https:" || base.username || base.password || base.search || base.hash || base.pathname !== "/") throw new Error("Use an HTTPS Worker URL without a path");
  if (!/^\d+:[A-Za-z0-9_-]+$/.test(botToken ?? "")) throw new Error("Invalid Telegram bot token");
  if (!/^[A-Za-z0-9_-]{1,256}$/.test(webhookSecret ?? "")) throw new Error("Invalid webhook secret");
  const endpoint = new URL("/api/telegram", base).toString();
  const response = await fetcher(`https://api.telegram.org/bot${botToken}/setWebhook`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url: endpoint, secret_token: webhookSecret,
      allowed_updates: ["message", "business_connection", "business_message", "callback_query", "my_chat_member"] }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || body?.ok !== true) throw new Error("Telegram rejected the webhook registration");
  return endpoint;
}
