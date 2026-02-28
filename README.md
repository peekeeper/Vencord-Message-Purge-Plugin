# PurgeMessages — Vencord Plugin by peekeeper

Bulk-delete **your own** messages in any Discord channel or DM, directly from the right-click context menu.

## Features

- **Context menu button** — Right-click any message → "Purge My Messages"
- **Asks how many** — A prompt lets you type the number of messages to delete
- **Confirmation dialog** — Asks "are you sure?" before starting
- **Rate-limit safe** — Configurable delays between deletions (default 1500 ms) with automatic retry on 429 responses, inspired by [undiscord](https://github.com/victornpb/undiscord)
- **Cancel anytime** — While a purge is running, a "Cancel Purge" option appears in the context menu
- **Progress toasts** — Shows progress every 10 messages and a final summary
- **Works in servers and DMs** — Uses the correct search endpoint for both

## Installation

1. Make sure you have a **development build** of Vencord (git clone install).
2. Copy the `purgeMessages` folder into:
   ```
   <your-vencord-folder>/src/userplugins/purgeMessages/
   ```
   So the file structure looks like:
   ```
   src/userplugins/purgeMessages/index.tsx
   ```
3. Rebuild Vencord:
   ```bash
   pnpm build
   ```
   Or if you're using the dev server:
   ```bash
   pnpm dev
   ```
4. Restart / reload Discord.
5. Go to **Settings → Vencord → Plugins** and enable **PurgeMessages**.

## Settings

| Setting | Default | Description |
|---------|---------|-------------|
| Delete Delay | 1500 ms | Time between each message deletion. Raise this if you get rate-limited often. |
| Search Delay | 1000 ms | Time between search API calls to find your messages. |

## Usage

1. Right-click any message in a channel or DM.
2. Click **"Purge My Messages"** (in red at the bottom of the menu).
3. Enter how many messages you want to delete.
4. Confirm the action.
5. The plugin works in the background — you'll see toast notifications with progress.
6. To cancel mid-purge, right-click any message again and click **"Cancel Purge"**.

## Important Notes

- **Only deletes YOUR messages** — it searches by your author ID and can only delete messages you own.
- **Irreversible** — deleted messages cannot be recovered.
- **Rate limits** — Discord rate-limits delete requests. The plugin automatically waits and retries when hit with a 429. If you get rate-limited frequently, increase the Delete Delay in settings.
- **Recommended delays** (from undiscord community testing): 1500–2100 ms delete delay works well for most users. Going below 1000 ms will almost certainly trigger rate limits.

## How It Works

1. Uses Discord's internal search API (`/guilds/{id}/messages/search` or `/channels/{id}/messages/search`) to find your messages in batches.
2. Deletes each message one-by-one via `DELETE /channels/{id}/messages/{id}`.
3. Dispatches a local `MESSAGE_DELETE` event so the message disappears from your UI immediately.
4. Adds random jitter (0–300 ms) to each delay to reduce rate-limit risk.
5. On a 429 response, waits the server-indicated `retry_after` time plus 1 second, then retries.
