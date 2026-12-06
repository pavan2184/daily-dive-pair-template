<a id="readme-top"></a>

<div align="center">
  <h1>Daily Dive Pair</h1>
  <p><strong>One dive a day. Two scores. A shared calendar.</strong></p>
  <p>A self-hosted Krillion Daily Dive scorekeeper for two people in an existing one-to-one Telegram chat.</p>
  <p>
    <a href="#overview"><strong>Explore the project »</strong></a>
    <br /><br />
    <a href="#getting-started">Get started</a>
    &middot;
    <a href="../../issues/new">Report a bug</a>
    &middot;
    <a href="../../issues/new">Request a feature</a>
  </p>
</div>

<p align="center">
  <img src="https://img.shields.io/badge/Cloudflare-Workers-F38020?logo=cloudflare&amp;logoColor=white" alt="Cloudflare Workers" />
  <img src="https://img.shields.io/badge/Storage-D1-0F766E" alt="Cloudflare D1" />
  <img src="https://img.shields.io/badge/Telegram-Bot_API-26A5E4?logo=telegram&amp;logoColor=white" alt="Telegram Bot API" />
  <img src="https://img.shields.io/badge/License-MIT-6B7280" alt="MIT License" />
</p>

## Table of Contents

- [Overview](#overview)
- [Features](#features)
- [Technical Architecture](#technical-architecture)
- [Project Structure](#project-structure)
- [Technology Stack](#technology-stack)
- [Database Schema](#database-schema)
- [API Reference](#api-reference)
- [Authentication & Security](#authentication--security)
- [Getting Started](#getting-started)
- [Backups & Recovery](#backups--recovery)
- [Bot Commands & Score Rules](#bot-commands--score-rules)
- [Local Development](#local-development)
- [Environment Variables](#environment-variables)
- [Troubleshooting](#troubleshooting)
- [License](#license)
- [Contributing](#contributing)

---

## Overview

Daily Dive Pair turns copied [Krillion Daily Dive](https://krillion.io/) results into a public, read-only calendar. Each pair deploys its own Telegram bot, Cloudflare Worker, and D1 database. The bot reads only the confirmed private chat; the site shows each day's scores and the all-time head-to-head record.

The project starts with an empty calendar. It includes generic pixel-ocean artwork, with no personal photos, player IDs, scores, or site URLs. There are no reminders, location features, or timetable features. This is an independent fan project and is not affiliated with Krillion.

---

## Features

### Telegram Score Collection

- Accepts copied **Daily Dive** results from either confirmed player in their existing one-to-one chat.
- Maps the dive number to the game's date, even when a result is pasted later.
- Accepts archived copied results with the `Krillion ⟲ #17` header after the pair is confirmed.
- Ignores other messages and game modes, deduplicates repeated copies, and retains conflicting scores for owner review.
- Lets the owner correct a score with an audit record.

### Calendar & Standings

- Colors completed days by winner, with separate tie and pending states.
- Shows both scores and the dive number when a day is selected.
- Shows the selected month's calendar, plus all-time wins, total points, and best scores.
- Works on desktop and phone, with an ocean-inspired design and no account required to view it.

---

## Technical Architecture

```text
Two players in one Telegram chat
              │ copied Daily Dive results
              ▼
     Telegram Bot API webhook
              │ POST /api/telegram + webhook secret
              ▼
       Cloudflare Worker ◄────► D1 database
              ▲
              │ static assets + public GET responses
              │
      Calendar in browser
```

One Worker serves the webhook, public score endpoints, and static calendar assets. One D1 database belongs to one pair. The browser has no credential that can write scores.

---

## Project Structure

```text
daily-dive-pair-template/
├── migrations/
│   ├── 0001_init.sql          # Pair, scores, conflicts, and audit tables
│   └── 0002_reliability.sql   # Command receipts and public revision
├── public/
│   ├── index.html             # Calendar page
│   ├── styles.css             # Responsive pixel-ocean design
│   ├── app.mjs                # Browser data loading and rendering
│   ├── calendar-model.mjs     # Calendar dates and winner states
│   └── ocean-duel.svg         # Generic artwork
├── scripts/
│   └── register-webhook.mjs   # Telegram webhook registration
├── src/
│   ├── worker.mjs             # Routes and Telegram update handling
│   ├── game.mjs               # Result parsing and dive-date mapping
│   ├── store.mjs              # D1 operations
│   └── webhook.mjs            # Webhook registration request
├── tests/                     # Parser, storage, Worker, and calendar tests
├── wrangler.jsonc             # Worker, assets, and D1 bindings
├── package.json
└── README.md
```

---

## Technology Stack

| Technology | Purpose |
|------------|---------|
| Cloudflare Workers | Hosts the webhook, read-only API, and calendar |
| Cloudflare D1 | Stores pair settings, scores, conflicts, and corrections |
| Telegram Bot API | Delivers messages from the selected chat to the Worker |
| HTML, CSS, JavaScript | Renders the calendar without a frontend framework |
| Wrangler | Applies migrations and deploys the Worker |
| Node.js 22+ | Runs setup commands and tests |

---

## Database Schema

| Table | Purpose |
|-------|---------|
| `pair` | Pins the owner's and partner's numeric IDs, chat ID, Business connection ID, and display names |
| `candidates` | Holds the first chat participant until the owner confirms or rejects them |
| `scores` | Stores one score per player and game date |
| `score_conflicts` | Retains a different submitted score without replacing the recorded one |
| `score_corrections` | Audits owner changes to recorded scores |
| `command_receipts` | Makes owner commands safe to replay after Telegram failures |
| `public_revision` | Lets browsers check for changes with one small read |

The schema is in [`migrations/`](migrations/). Each deployment begins with no pair and no scores. Existing deployments must apply all pending migrations before deploying this version.

---

## API Reference

| Method | Endpoint | Access | Purpose |
|--------|----------|--------|---------|
| `GET` | `/api/scores?month=YYYY-MM` | Public | Scores and dive numbers for one month |
| `GET` | `/api/summary` | Public | Display names, wins, ties, points, and best scores |
| `GET` | `/api/version` | Public | Small revision number for change checks |
| `POST` | `/api/telegram` | Telegram webhook secret | Processes setup and score updates |

There is **no public score-write endpoint**. The calendar checks `/api/version` every 30 seconds while visible, and reloads scores and summary only after a change or when viewing another month. Only authenticated Telegram updates can change scores.

---

## Authentication & Security

- The first person to DM the new bot `/start YOUR_SETUP_CODE` claims that deployment. Keep the code private.
- The owner confirms the first candidate by name and numeric Telegram ID. Recording begins only after confirmation.
- The Worker accepts results only from the two pinned player IDs, the pinned private chat, and the active Business connection.
- Telegram sends the configured webhook secret in a request header, which the Worker checks. Bot and setup secrets stay in Cloudflare's secret store, not in browser code.
- Anyone with the calendar link can read the pair's display names and scores. Only the owner can correct a score.

---

## Getting Started

### Prerequisites

- Node.js 22 or later and a free Cloudflare account.
- A Telegram account for the bot owner and an existing one-to-one chat with the other player.
- A new bot from [@BotFather](https://t.me/BotFather). Enable **Business Mode** for the *bot* in BotFather. This bot setting is not a paid subscription. [Telegram says connected bots do not require Premium](https://core.telegram.org/api/bots/connected-business-bots).

Each pair needs its own bot token because a Telegram bot has one webhook destination. The other player needs no Cloudflare account or Telegram subscription.

### Quick Setup Checklist

1. Make a new repository with **Use this template** and create your own BotFather bot with **Business Mode** enabled.
2. Create a D1 database, put its ID in `wrangler.jsonc`, and run the remote migrations.
3. Deploy the Worker, store the three secrets, and register the webhook at the deployed HTTPS URL.
4. DM the bot `/start YOUR_SETUP_CODE`, connect it at **Telegram Settings → Chat Automation** for only the chosen private chat, and confirm the partner candidate.
5. Paste a copied Daily Dive result from each player and check the calendar. Run `/status` in the bot DM if setup is unclear.

The detailed commands follow below. You can use Cloudflare's free plan; the project does not require Telegram Premium.

### 1. Create Your Repository

Click **Use this template** on GitHub, create a repository in your own account, and clone it. In the cloned folder:

```sh
npm ci
npx wrangler login
```

### 2. Create and Migrate D1

```sh
npx wrangler d1 create daily-dive-scores
```

Copy the returned database ID into `wrangler.jsonc`, replacing `REPLACE_WITH_YOUR_D1_DATABASE_ID`. Keep exactly one D1 entry with binding `DB`; if Wrangler added another entry automatically, remove the duplicate. You can change the Worker name in that file to choose an available `workers.dev` address.

```sh
npm run migrate:remote
npm run deploy
```

Keep the HTTPS `workers.dev` URL printed by the deploy command. The page may say setup is unavailable until the secrets and bot are configured.

### 3. Store Secrets

Generate **two different** random values, one for `TELEGRAM_WEBHOOK_SECRET` and one for `SETUP_CODE`:

```sh
openssl rand -hex 24
openssl rand -hex 24
```

Store those values and your BotFather token with Wrangler. Paste each value at its prompt:

```sh
npx wrangler secret put TELEGRAM_BOT_TOKEN
npx wrangler secret put TELEGRAM_WEBHOOK_SECRET
npx wrangler secret put SETUP_CODE
```

Secret values are not stored in this repository. Adding a secret publishes a new Worker version.

### 4. Register the Telegram Webhook

```sh
npm run webhook:register
```

Enter your Worker URL, BotFather token, and the **same** webhook secret you stored in Cloudflare. The script hides secret input and registers only the update types this app uses.

### 5. Claim and Confirm the Pair

1. DM your new bot `/start YOUR_SETUP_CODE`. The first account to do this becomes the owner.
2. Open **Telegram Settings → Chat Automation** and connect the bot. Allow access **only** to your existing chat with your partner. [Telegram makes Chat Automation available to all users](https://telegram.org/blog/ai-bot-revolution-11-new-features?setln=en); use this setting rather than a paid Telegram Business subscription screen.
3. Ask your partner to send a normal message in that chat.
4. The bot will DM you the first candidate's name and numeric ID. Check both and press **Confirm**.

The bot does not read earlier chat history. After confirmation, either player can paste an older copied Daily Dive result to backfill its game date. Messages from other chats or senders are ignored.

### 6. Play and View Scores

Both players can paste the full text from Krillion's Daily Dive **Copy result** button anywhere in the confirmed chat. Open your Worker URL to view the calendar. Each player sees the same public page.

As a quick check, paste one result from each player and verify that the selected day shows both scores and a winner or tie. In a direct message to the bot, `/status` shows whether the connection and pair are ready and the latest recorded dive.

---

## Backups & Recovery

Keep backups **private** because a D1 export includes names, Telegram IDs, and scores. From your own deployment, export the remote database to a file outside the repository:

```sh
npx wrangler d1 export daily-dive-scores --remote --output=/private/path/daily-dive-backup.sql
```

To recover, first create a replacement D1 database and update its ID in `wrangler.jsonc`. Import the saved SQL into that empty database, then deploy the Worker and register the webhook again:

```sh
npx wrangler d1 execute daily-dive-scores --remote --file=/private/path/daily-dive-backup.sql
npm run deploy
npm run webhook:register
```

Check `/api/summary` and `/api/scores?month=YYYY-MM` before relying on the restored site. Store the backup securely; never commit it to GitHub. Cloudflare also provides [D1 Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) for recent recovery.

---

## Bot Commands & Score Rules

| Command | Who can use it | Purpose |
|---------|----------------|---------|
| `/start YOUR_SETUP_CODE` | First owner | Claim a new deployment |
| `/names First Name \| Second Name` | Owner | Change calendar display names |
| `/conflicts` | Owner | List recent conflicting submissions |
| `/correct #122 1 300` | Owner | Change an existing score for player 1; use `2` for the partner |
| `/reject` | Owner | Reject an unconfirmed candidate |
| `/reconnect` | Owner | Clear the pinned Business connection before reconnecting Chat Automation |
| `/status` | Owner | Check connection, pair confirmation, and latest recorded dive |

Send commands in a **direct message to the bot**, not in the shared chat.

- The game date comes from the copied dive number, using **Dive #101 = 24 October 2026** as the reference. The default selected day follows New York time, where the game resets.
- A higher score wins only when both players have submitted. Equal scores are a tie; a day with one or no scores stays pending.
- Reposting the same result changes nothing. A different score for the same player and dive is held as a conflict instead of overwriting the original.
- A correction changes an existing score only and creates an audit record. The partner cannot correct scores.
- To backfill an old day, open that Daily Dive in Krillion and paste its copied result after the pair has been confirmed. Headers such as `Krillion ⟲ #17` are accepted. The bot ignores dive numbers whose game date is in the future and cannot recover old chat messages on its own.

---

## Local Development

Use a disposable copy of the project if you want build and runtime state outside your source folder.

```sh
npm test
npm run migrate:local
npm run dev
```

Local Telegram testing needs a temporary `.dev.vars` file with the three secret names in the [Environment Variables](#environment-variables) table. `.dev.vars*` is ignored by Git. Never commit your bot token, webhook secret, or setup code.

---

## Environment Variables

| Name | Type | Purpose |
|------|------|---------|
| `TELEGRAM_BOT_TOKEN` | Cloudflare secret | Token issued by BotFather for this pair's bot |
| `TELEGRAM_WEBHOOK_SECRET` | Cloudflare secret | Verifies calls to `POST /api/telegram` |
| `SETUP_CODE` | Cloudflare secret | One-time owner claim code; use at least 24 characters |
| `DB` | D1 binding | Pair and score database configured in `wrangler.jsonc` |
| `ASSETS` | Static assets binding | Serves the calendar from `public/` |

---

## Troubleshooting

| Problem | Check |
|---------|-------|
| Telegram asks for Premium | Open **Settings → Chat Automation**, not **Telegram Business → Chatbots**, and update Telegram if Chat Automation is missing. Connected bots are available to non-Premium users. If Telegram itself still shows a paywall, capture that screen and check the app version before subscribing. |
| Bot does not see results | Check BotFather Business Mode, access to the chosen chat in Chat Automation, webhook registration, and owner confirmation. |
| A pasted older result is absent | Confirm the pair first, then paste the full copied result again. The bot cannot scan past chat history; `/status` shows the latest recorded dive. |
| Wrong candidate appears | Do not confirm them. Restrict Chat Automation to the intended chat, DM `/reject`, and ask the right person to send a new message. |
| Business connection changes | Disconnect the bot in Chat Automation, DM `/reconnect`, then connect it again to the same private chat. The pair IDs and scores remain saved. |
| A score differs from the first copy | DM `/conflicts`, then use `/correct` if the recorded score needs changing. |
| Website says scores are unavailable | Check the `DB` binding, apply the D1 migration remotely, and verify the Worker deployment. Storage failures return a retryable webhook error. |
| Webhook stops | Run `npm run webhook:register` again with the same Worker URL and webhook secret. Another deployment using the same bot token replaces its webhook. |

---

## License

This project is licensed under the MIT License. See [LICENSE](LICENSE).

---

## Contributing

Contributions are welcome. Open an [issue](../../issues/new) for a bug or feature request, or submit a pull request:

1. Fork the repository.
2. Create a branch such as `feature/calendar-improvement`.
3. Make and test the change with `npm test`.
4. Open a pull request describing what changed and how you verified it.

Before publishing a copy, check it for personal photos, player IDs, tokens, and scores. To make your copy reusable, enable **Template repository** in GitHub **Settings → General**.
