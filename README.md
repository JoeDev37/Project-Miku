# Miku

Miku is a text-only Telegram AI companion powered by the Gemini API. It uses grammY for Telegram, TypeScript for the application, and SQLite for persistent conversation data.

## Features

- Private Telegram chats, with conversations isolated by Telegram user and chat.
- Multiple named conversations per private chat (`/new`, `/chats`, `/switch`, `/delete`).
- Short-term context: the latest 24 user/assistant exchanges in each conversation, saved across restarts.
- Long-term memories are opt-in. Add them with `/remember`, review them with `/memories`, and remove them with `/forget`.
- Per-conversation personalities: `warm`, `playful`, `thoughtful`, `concise`, or a custom instruction.
- Creator questions receive Joe’s exact first-time introduction, then varied follow-up wording with his Telegram username.
- If Telegram delivers messages after Miku restarts, she sends one brief apology per user and then handles the queued messages.
- Text-only Gemini requests and Telegram replies.

## Requirements

- Node.js 24 or newer
- A Telegram bot token from [@BotFather](https://t.me/BotFather)
- A Gemini API key from [Google AI Studio](https://aistudio.google.com/apikey)

## Run locally

```sh
npm ci
cp .env.example .env
```

Put your real `TELEGRAM_BOT_TOKEN` and `GEMINI_API_KEY` values in `.env`. Keep that file private; it is ignored by Git. Then run:

```sh
npm run dev
```

The default database path is `./data/miku.sqlite`. Set `DATABASE_PATH` to change it. To compile and run the production build:

```sh
npm run build
npm start
```

## Telegram commands

| Command | Purpose |
| --- | --- |
| `/start`, `/help` | Show instructions |
| `/new [title]` | Create and switch to a conversation |
| `/chats` | List recent conversation IDs and titles |
| `/switch <id>` | Switch to one of your conversations |
| `/reset` | Clear recent history in the current conversation; saved memories stay |
| `/delete [id]` | Delete the selected conversation, or a specified one |
| `/personality` | Show this conversation’s personality and choices |
| `/personality <name>` | Set `warm`, `playful`, `thoughtful`, or `concise` |
| `/personality custom <instructions>` | Set custom instructions for this conversation |
| `/remember <text>` | Save a long-term memory explicitly |
| `/memories` | List your saved long-term memories |
| `/forget <id>` | Delete a saved memory |

Miku responds to private chats. In groups, different users could otherwise see one another’s bot conversations, so Miku asks users to move to a private chat. Non-text messages receive a text-only reminder.

## Deploy on Render

The included `render.yaml` defines a single-instance background worker that uses Telegram long polling and stores SQLite data on a persistent disk at `/var/data`. A paid Render worker and persistent disk are required for this configuration. The disk preserves data through deploys; SQLite on a mounted disk is intended for a single worker, not multiple replicas.

1. Push this project to a Git provider supported by Render.
2. In Render, create a Blueprint from the repository and review the `miku` worker and persistent disk.
3. Add `TELEGRAM_BOT_TOKEN` and `GEMINI_API_KEY` as secret environment values in the Render dashboard.
4. Deploy. Render runs `npm ci && npm run build`, then `npm start`.

For local runs, copy `.env.example` to `.env` and supply the same two secrets there. Do not commit credentials. `GEMINI_MODEL` and `DATABASE_PATH` can be overridden through environment variables.

## Data and operations

Conversation history and saved memories are stored in SQLite. Recent context is limited to 24 exchanges per conversation. Memories are scoped to the Telegram account and are included in Gemini prompts only for that account’s private chats. `/reset` clears short-term context; `/forget` removes individual long-term memories. Deleting the database removes all stored conversation and memory data.

Run `npm run typecheck` for a no-output TypeScript check or `npm run build` to create `dist/`.
