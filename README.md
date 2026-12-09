<a id="readme-top"></a>

<div align="center">
  <h1>Daily Dive Shared</h1>
  <p><strong>One bot. A separate Daily Dive calendar for every pair.</strong></p>
  <p>A hosted Krillion Daily Dive scorekeeper for two people in an existing one-to-one Telegram chat.</p>
  <p>
    <a href="#for-players">For players</a>
    &middot;
    <a href="#for-the-operator">For the operator</a>
    &middot;
    <a href="#how-it-works">How it works</a>
  </p>
</div>

## Overview

The service owner runs one Cloudflare Worker, D1 database, Queue, and Telegram bot. Other pairs need no Cloudflare account, hosting setup, or BotFather bot. Each pair gets its own unlisted calendar link. Anyone with that link can view its player names and scores.

**Live service:** [Open Daily Dive Shared](https://daily-dive-shared.pavanmadhup.workers.dev/) or [start @daily_dive_pairs_bot](https://t.me/daily_dive_pairs_bot). The service is hosted by Pavan; these links are for players who want their own pair calendar.

This is an independent fan project, not affiliated with [Krillion](https://krillion.io/). It accepts copied **Daily Dive** results only. It does not track locations, read Find My, or send the personal reminders used by any existing pair. The old single-pair version is available at the `pair-template-v1.0.0` Git tag.

## For players

1. One player opens the service bot and sends `/start`.
2. In Telegram **Settings → Chat Automation**, add `@daily_dive_pairs_bot`. Choose **Only Selected Chats**, select just your chosen one-to-one chat, enable **Reply to Messages**, and save. Telegram says a connected Business bot [does not require Premium](https://core.telegram.org/api/bots/connected-business-bots), but an account can connect only one Business bot at a time.
3. After saving, ask your partner to send a **new** message in that chat. The bot privately shows you their name and numeric Telegram ID. Check them and tap **Confirm partner**.
4. Send the invitation link the bot gives you to that partner. They open it and approve joining. The bot sends both of you the calendar link. Recording starts only after both approvals.
5. Play [Daily Dive](https://krillion.io/) and paste the copied result anywhere in that chat. Older copied results are accepted too. Duplicates do not create extra scores; conflicting copies are kept for owner review.

The calendar starts empty. A result belongs to the date determined by its dive number, not the day it was pasted. The game link remains on the site.

### Bot commands

| Command | Who | Purpose |
| --- | --- | --- |
| `/start` | Pair owner | Start setup or retrieve setup instructions |
| `/status` | Pair owner | Check connection and calendar link |
| `/reject` | Pair owner | Reject the first candidate before joining |
| `/reconnect` | Pair owner | Clear a stale Business connection |
| `/names First | Second` | Pair owner | Set the public display names |
| `/conflicts` | Pair owner | Review up to ten conflicting copies |
| `/correct #122 1 300` | Pair owner | Correct player 1's score, with an audit record |
| `/deletepair LINK-CODE` | Either player | Confirm permanent deletion of the pair and its scores |

The link code is the final part of the calendar URL. A player may be a partner in more than one pair, so deletion names the exact pair.

### Daily message

At **1:00 PM Singapore time**, the service attempts to post the game link and calendar in each active pair's shared chat. Telegram allows Business bot replies in private chats only when that chat has received a message in the preceding 24 hours. A quiet chat can therefore miss its reminder. The service records one attempt per pair and day and does not send a direct-message fallback. This is best effort, not a guaranteed notification.

## How it works

```text
Selected one-to-one chats ──> Telegram webhook ──> Worker ──> D1
                                                     │
Unlisted pair calendar <── public read-only API <────┘
                                                     │
1 PM Singapore Cron ──> Queue ──> one Business send attempt
```

The Worker checks Telegram's webhook secret before processing updates. It stores Telegram IDs, connection and candidate details, copied Daily Dive scores, conflicts, correction audit records, and reminder statuses. It does **not** store unrelated chat message text. Scores, names, revisions, commands, and reminders are scoped by pair ID. There is no public score-write endpoint or public pair directory.

Public routes are `/p/<pair-link>`, `GET /api/p/<pair-link>/scores?month=YYYY-MM`, `GET /api/p/<pair-link>/summary`, and `GET /api/p/<pair-link>/version`. Unknown and unapproved pair links return 404. Only `POST /api/telegram` can change scores, and it requires the Telegram webhook secret.

The calendar shows each day's winner, tie, or pending state; both scores; all-time wins, points, and best scores. While visible, it checks for changes every five minutes and refreshes when the tab regains focus.

## For the operator

The operator needs a Cloudflare account on the free Workers plan and one **new** Telegram bot. Other players need neither. Keep existing pair deployments separate.

1. In [@BotFather](https://t.me/BotFather), create a new bot and enable **Business Mode** for it. Note its username without `@` and keep its token private.
2. Create a D1 database and Queue using Wrangler:

   ```sh
   npx --yes wrangler@4.162.0 login
   npx --yes wrangler@4.162.0 d1 create daily-dive-shared-scores
   npx --yes wrangler@4.162.0 queues create daily-dive-reminders
   ```

3. Put the returned D1 ID in `wrangler.jsonc`. Set `BOT_USERNAME` and `PUBLIC_ORIGIN` there; the origin must be the final HTTPS Worker URL without a trailing slash. Set `MAX_PAIRS` to `50` at launch.
4. Generate a random webhook secret and store it and the BotFather token as Cloudflare secrets:

   ```sh
   openssl rand -hex 24
   npx --yes wrangler@4.162.0 secret put TELEGRAM_BOT_TOKEN
   npx --yes wrangler@4.162.0 secret put TELEGRAM_WEBHOOK_SECRET
   ```

5. Run `npm run migrate:remote`, then `npm run deploy`. If the Worker URL was not known before deployment, fill in `PUBLIC_ORIGIN` and deploy again.
6. Run `npm run webhook:register`. Enter the HTTPS Worker URL, bot token, and the same webhook secret. Never commit either secret.
7. Test two pair setups and check the public pages before sharing the bot. Monitor Worker requests, D1 usage, Queue deliveries, and reminder failure statuses in Cloudflare. Keep regular D1 backups.

The scheduled trigger is `0 5 * * *` UTC, equal to 1:00 PM Singapore time year-round. Queue consumption is limited to one message at a time and never enables Telegram paid broadcasting. On the free plan, signup pauses at 50 confirmed pairs; existing pairs continue. Public traffic could still exhaust a free allowance, so watch usage before increasing the cap.

## Development and tests

Node.js 22 or later:

```sh
npm test
```

Tests use an in-memory SQLite database and mocked Telegram calls. No token or cloud account is needed. For local Worker testing, create a temporary Wrangler config with a local D1 ID and the required environment values, run `npm run migrate:local`, then `npm run dev`. Keep local build state outside a deliverable directory.

## License

MIT. See [LICENSE](LICENSE).
