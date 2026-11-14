# Daily Dive Pair Template

A self-hosted Krillion Daily Dive score calendar for **two people in an existing one-to-one Telegram chat**. Each pair owns its own Telegram bot, Cloudflare Worker, and D1 database. The website is public and read-only; only the confirmed chat can supply scores. There are no reminders or location features.

This is an independent fan project, not affiliated with Krillion. Play the game at [krillion.io](https://krillion.io/).

## What you need

- Node.js 22 or later and a free Cloudflare account.
- A Telegram account for one person to set up the bot. The other person needs only their existing Telegram account. **Neither person needs Telegram Premium or a Telegram Business subscription.** Telegram says [connected bots are available to non-Premium users](https://core.telegram.org/api/bots/connected-business-bots).
- A **new bot** created with [@BotFather](https://t.me/BotFather). Enable **Business Mode** for the *bot* in BotFather; this is a bot setting, not a subscription for either person. Do not reuse another pair's bot token: a Telegram bot has one webhook destination.

## Deploy your own copy

1. On GitHub, click **Use this template** to create your own repository, then clone it. Install dependencies and sign in:

   ```sh
   npm ci
   npx wrangler login
   ```

2. Create your D1 database:

   ```sh
   npx wrangler d1 create daily-dive-scores
   ```

   Put the returned database ID in `wrangler.jsonc`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`. Keep exactly one D1 entry with binding `DB`; if Wrangler added another entry automatically, remove the duplicate. You can change the Worker name in that file before deploying to choose an available `workers.dev` address.

3. Apply the schema and deploy the Worker:

   ```sh
   npm run migrate:remote
   npm run deploy
   ```

   Copy the HTTPS `workers.dev` URL printed by the deploy command. The public page may say storage or setup is unavailable until the next steps are finished.

4. Generate **two different** random strings, one for `TELEGRAM_WEBHOOK_SECRET` and one for `SETUP_CODE`:

   ```sh
   openssl rand -hex 24
   openssl rand -hex 24
   ```

   Keep the values somewhere private until setup finishes. Store all three secrets with Wrangler, pasting each value at its prompt:

   ```sh
   npx wrangler secret put TELEGRAM_BOT_TOKEN
   npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
   npx wrangler secret put SETUP_CODE
   ```

   Use the BotFather token for `TELEGRAM_BOT_TOKEN`. Secret values are not stored in this repository. Wrangler publishes a new Worker version when a secret is added.

5. Register the webhook:

   ```sh
   npm run webhook:register
   ```

   Enter your Worker URL, BotFather token, and **the same** webhook secret. The script hides secret input and registers only the Telegram update types this app uses.

6. In a **direct message to your new bot**, send `/start YOUR_SETUP_CODE`. The first account that does this claims this deployment. In your own Telegram account, open **Settings → Chat Automation** and connect the bot, allowing it to access **only the one-to-one chat with your partner**. Use Chat Automation, not the paid Telegram Business settings. [Telegram says every user can connect a bot there](https://telegram.org/blog/ai-bot-revolution-11-new-features?setln=en). Ask your partner to send a normal message in that chat. The bot will DM you a confirmation button showing the first candidate's name and numeric Telegram ID; check both and press **Confirm**. Scores start with the current game date after confirmation. Messages from any other chat are ignored.

7. Both of you can now paste the full text from Krillion's Daily Dive **Copy result** button anywhere in that chat. Open your Worker URL to see the calendar. If desired, DM the bot `/names First Name | Second Name` to change the displayed names.

## Score rules

- The calendar uses the game's dive date, calculated from the copied dive number; the starting reference is **Dive #101 = 24 October 2026**. The default selected day follows New York time, where the game resets.
- Each completed day has one win for the higher score. Equal scores are a tie. A day with one or no scores stays pending.
- Reposting the same result does nothing. A different score for the same person and dive is held as a conflict instead of overwriting the original. The owner can DM `/conflicts` to see the latest conflicts.
- Only the owner can DM `/correct #122 1 300` to change an existing score. `1` means the bot owner and `2` means the partner. Corrections are recorded in an audit table. The partner cannot correct scores.
- The website and its `GET /api/scores?month=YYYY-MM` and `GET /api/summary` endpoints can be viewed by anyone with the link. There is no public score-write endpoint.

## Run locally

Use a disposable copy of the project for local tests if you want to keep build and runtime state outside your source folder.

```sh
npm test
npm run migrate:local
npm run dev
```

Local Telegram testing needs a temporary `.dev.vars` file containing the three secret names above; `.dev.vars*` is ignored by Git. Never commit your real bot token, webhook secret, or setup code. The deployed app stores no message text beyond the parsed score, dive number, and conflicting numeric score.

## Troubleshooting

- **Telegram asks for Premium:** This template uses the free connected-bot feature. Open **Settings → Chat Automation**, not **Telegram Business → Chatbots**, and update Telegram if Chat Automation is missing. If the Telegram app itself still shows a paywall, check its version and capture that screen before subscribing; the website cannot change Telegram's account settings.
- **Bot does not see results:** Confirm BotFather Business Mode, Telegram Chat Automation access to the selected chat, webhook registration, and the owner's candidate confirmation. Results from before confirmation are intentionally excluded.
- **Wrong candidate appeared:** Do not confirm it. Restrict Chat Automation to the intended chat, DM the bot `/reject`, then ask the intended partner to send a message. Only one candidate can be pending at a time.
- **Business connection changed:** The bot keeps the first Business connection ID pinned. If you disconnect or reconfigure Chat Automation, disconnect the bot there first, DM it `/reconnect`, then connect it again with access only to the same chat. The confirmed player IDs, chat ID, and scores stay saved.
- **A score differs from the first copy:** Check `/conflicts`, then use `/correct` if needed.
- **Website says scores unavailable:** Check the `DB` binding, apply the D1 migration remotely, and verify the Worker deployment. Telegram receives a retryable error if score storage fails.
- **Webhook has stopped:** Run `npm run webhook:register` again with the same Worker URL and webhook secret. Creating another bot deployment with the same bot token will replace its webhook.

## Publish as a GitHub template

Review your fork for secrets, personal images, and any test data before making it public. In the repository's GitHub **Settings → General**, enable **Template repository**. The MIT license permits others to reuse and adapt this project while retaining its notice.
