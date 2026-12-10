<a id="readme-top"></a>

<div align="center">
  <h1>Daily Dive Shared</h1>
  <p><strong>One bot. Separate Daily Dive calendars for private pairs and Telegram groups.</strong></p>
  <p>A hosted Krillion Daily Dive scorekeeper for existing chats.</p>
  <p>
    <a href="#for-private-pairs">For private pairs</a>
    &middot;
    <a href="#for-groups">For groups</a>
    &middot;
    <a href="#for-the-operator">For the operator</a>
    &middot;
    <a href="#how-it-works">How it works</a>
  </p>
</div>

## Overview

The service owner runs one Cloudflare Worker, D1 database, Queue, and Telegram bot. Other players need no Cloudflare account, hosting setup, or BotFather bot. Each private pair or group gets its own unlisted calendar link. Anyone with that link can view player names and scores.

**Live service:** [Open Daily Dive Shared](https://daily-dive-shared.pavanmadhup.workers.dev/) or [start @daily_dive_pairs_bot](https://t.me/daily_dive_pairs_bot). The service is hosted by Pavan.

This is an independent fan project, not affiliated with [Krillion](https://krillion.io/). It accepts copied **Daily Dive** results only. It does not track locations, read Find My, or send the personal reminders used by any existing pair. The old single-pair version is available at the `pair-template-v1.0.0` Git tag.

## For private pairs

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

## For groups

1. Add [@daily_dive_pairs_bot](https://t.me/daily_dive_pairs_bot) to an existing Telegram group. It does **not** need to be made an admin.
2. A group admin sends `/dive_setup` in that group. The bot posts an unlisted calendar link and a **Join Daily Dive** button.
3. Each player taps **Join Daily Dive** (or sends `/dive_join` if the button is unavailable). Only joined members' copied results count, beginning with the game date on which they join. There is no backfill before that date. The current launch limit is **12 players per group** and **25 configured groups**.
4. Paste copied Daily Dive results anywhere in the group. The bot records one score per joined player and dive; duplicate copies do not add a second score. Conflicting copies are kept for admin review.

**Group privacy:** To read scores pasted anywhere, the operator disables the bot's [group privacy mode](https://core.telegram.org/bots/features#privacy-mode). Telegram then delivers new group messages from people to this bot. If the bot was already in a group when privacy mode changed, remove and re-add it for the change to take effect. The Worker does not store unrelated message text; it stores joined players' names, Telegram IDs, memberships, Daily Dive scores, score conflicts, corrections, and reminder statuses. Only add the bot to a group after its members understand this. Group calendars are unlisted but **not password protected**.

| Command | Who | Purpose |
| --- | --- | --- |
| `/dive_setup` | Group admin | Create or show the group calendar and Join button |
| `/dive_join` | Member | Join the scoreboard |
| `/dive_leave` | Joined player | Stop counting from the next game day; keep older scores |
| `/dive_forget` | Player | Confirm permanent removal of their scores and membership |
| `/dive_roster` | Group admin | Show player names and numeric IDs for corrections |
| `/dive_conflicts` | Group admin | Show the ten latest conflicting copies |
| `/dive_correct #147 123456789 350` | Group admin | Correct an existing score with an audit record |
| `/dive_remove 123456789` | Group admin | Remove a player from future dives, keeping past scores |
| `/dive_delete` | Group admin | Confirm permanent deletion of that group's calendar and scores |

Admins are verified through Telegram's `getChatAdministrators` response when an admin command is used. The public calendar API uses opaque player labels; it does not expose numeric Telegram IDs. Today's leader is provisional. Once the next New York game day opens, the highest submitted score wins even if another member did not submit; equal highest scores tie. A late eligible score recalculates a past result. Rockets show each player's points for the displayed month. The calendar also shows all-time wins, ties, total points, and best scores.

### Daily message

At **1:00 PM Singapore time**, the service attempts to post the game link and calendar in each active pair's shared chat. Telegram allows Business bot replies in private chats only when that chat has received a message in the preceding 24 hours. A quiet chat can therefore miss its reminder. The service records one attempt per pair and day and does not send a direct-message fallback. This is best effort, not a guaranteed notification.

At the same time, it sends the link to configured groups with at least two active joined players. Group reminders use ordinary bot messages, so the private-chat Business reply window does not apply. Delivery is still best effort and is recorded once per group and day.

## How it works

```text
Private chats and groups ──> Telegram webhook ──> Worker ──> D1
                                                     │
Unlisted calendars <───── public read-only API <──────┘
                                                     │
1 PM Singapore Cron ──> Queue ──> pair or group reminder
```

The Worker checks Telegram's webhook secret before processing updates. It stores Telegram IDs, connection and candidate details, copied Daily Dive scores, conflicts, correction audit records, and reminder statuses. It does **not** store unrelated chat message text. Scores, names, revisions, commands, and reminders are scoped by pair ID. There is no public score-write endpoint or public pair directory.

Public routes are `/p/<pair-link>`, `GET /api/p/<pair-link>/scores?month=YYYY-MM`, `GET /api/p/<pair-link>/summary`, and `GET /api/p/<pair-link>/version`. Unknown and unapproved pair links return 404. Only `POST /api/telegram` can change scores, and it requires the Telegram webhook secret.

Group routes use `/g/<group-link>` and `GET /api/g/<group-link>/{scores,summary,version}`. Both modes share one webhook and database but have separate chat and player checks. The group calendar reads only public data. No public score-write route exists.

The calendar shows each day's winner, tie, or pending state; both scores; all-time wins, points, and best scores. While visible, it checks for changes every five minutes and refreshes when the tab regains focus.

## For the operator

The operator needs a Cloudflare account on the free Workers plan and one **new** Telegram bot. Other players need neither. Keep existing pair deployments separate.

1. In [@BotFather](https://t.me/BotFather), create a new bot and enable **Business Mode** for private pairs. Enable adding it to groups. If using group calendars with scores pasted anywhere, set **Group Privacy** to **Disabled**. Keep its token private. Existing private-pair access remains limited by each account's selected Business chat.
2. Create a D1 database and Queue using Wrangler:

   ```sh
   npx --yes wrangler@4.162.0 login
   npx --yes wrangler@4.162.0 d1 create daily-dive-shared-scores
   npx --yes wrangler@4.162.0 queues create daily-dive-reminders
   ```

3. Put the returned D1 ID in `wrangler.jsonc`. Set `BOT_USERNAME` and `PUBLIC_ORIGIN` there; the origin must be the final HTTPS Worker URL without a trailing slash. Set `MAX_PAIRS=50`, `MAX_GROUPS=25`, and `MAX_GROUP_PLAYERS=12` at launch.
4. Generate a random webhook secret and store it and the BotFather token as Cloudflare secrets:

   ```sh
   openssl rand -hex 24
   npx --yes wrangler@4.162.0 secret put TELEGRAM_BOT_TOKEN
   npx --yes wrangler@4.162.0 secret put TELEGRAM_WEBHOOK_SECRET
   ```

5. Run `npm run migrate:remote`, then `npm run deploy`. If the Worker URL was not known before deployment, fill in `PUBLIC_ORIGIN` and deploy again.
6. Run `npm run webhook:register`. Enter the HTTPS Worker URL, bot token, and the same webhook secret. Never commit either secret.
7. Test a private pair and a temporary group, including member opt-in, a pasted score, and their calendars. Monitor Worker requests, D1 usage, Queue deliveries, and reminder failure statuses in Cloudflare. Keep regular D1 backups.

The scheduled trigger is `0 5 * * *` UTC, equal to 1:00 PM Singapore time year-round. Queue consumption is limited to one message at a time and never enables Telegram paid broadcasting. Signup pauses at 50 confirmed pairs and 25 configured groups; existing calendars continue. Public traffic could still exhaust a free allowance, so watch usage before increasing the caps.

## Development and tests

Node.js 22 or later:

```sh
npm test
```

Tests use an in-memory SQLite database and mocked Telegram calls. No token or cloud account is needed. For local Worker testing, create a temporary Wrangler config with a local D1 ID and the required environment values, run `npm run migrate:local`, then `npm run dev`. Keep local build state outside a deliverable directory.

## License

MIT. See [LICENSE](LICENSE).
