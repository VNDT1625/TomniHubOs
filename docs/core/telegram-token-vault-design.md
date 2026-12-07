# Telegram connector — bot-token vault mode design (D-066 remainder)

Status: implemented 2026-12-07 (Round 27) — cloud telegram-bot mode, DPAPI vault entry, verify-only connect, desktop wiring and tests landed; live Connect still needs a BotFather bot token in DPAPI plus Tomny re-login. Recorded 2026-12-07 (Round 26 prep) so implementation
does not force Telegram into the OAuth authorization-code flow. Trello left this design
bucket in Round 25 after Atlassian Trello OAuth 2.0 3LO was verified; Telegram has no
user-OAuth flow for bots, so it needs the token-vault mode below.

## Native bot reuse — Desktop notifications (2026-12-08)

The native voice/remote-control bot already owns its encrypted secret, pairing, polling, and response/file forwarding. Desktop Agent notifications now use that same service via the local scoped `telegram_notify` tool. This path requires one verified private recipient, active native channel and account, granted external authority, and fresh approval of each exact outbound message. No extra BotFather registration, DPAPI copy, getUpdates consumer, or broker connection is needed. Disable/revoke prevents new deliveries. The tool sends short text only; existing Telegram-started conversation replies and artifacts continue to use the native flow. It does not read personal inboxes or allow arbitrary recipients. The broker adapter described below is a separate optional read-only metadata path, not a prerequisite for notification use. Live delivery remains to be accepted.

## Why a separate mode

- Telegram bots authenticate with a BotFather bot token, not OAuth. There is no
  authorize redirect, no PKCE, no refresh token, and no per-user grant.
- The token is a long-lived credential that can also WRITE (send/edit/delete
  messages). Tomny must therefore enforce read-only at the broker tool allowlist,
  exactly like the Asana MCP scope correction in Round 17: the UI states the
  authority honestly and the broker only exposes fixed read routes.

## Credential handling

- DPAPI vault entry `telegram` in `connector-clients-v1.dpapi`, shape
  `{botToken}` with format check `^[0-9]{5,16}:[A-Za-z0-9_-]{30,}$`
  (`validBotToken`, sibling of `validClient` in local-connector-vault).
- The token is created by the owner (or Muse in a live laptop session) via
  BotFather `/newbot` and stored with the existing local vault tooling.
  Never in chat, files, logs, or the renderer. The Settings panel never renders
  a token text field; it shows Not configured until the DPAPI entry exists.
- Bot API URLs embed the token in the path (`https://api.telegram.org/bot<token>/...`).
  The request layer must build these URLs server-side only, never log them, and
  map errors without echoing the URL. Resource pin: `https://api.telegram.org/`.

## Broker mode: `telegram-bot`

- Provider row: `authKind: 'bot-token'`, no authorize/token endpoints. The dev
  broker treats it like other providers for the unregistered list: missing DPAPI
  entry -> listed in `unregistered`, startup unaffected.
- Connect flow (no browser): broker calls `getMe` once to validate the token,
  then seals `{access: botToken}` into `hub_oauth_connections` with a rolling
  `expiresAt` (now + 365 days, refreshed on each successful Verify). Disconnect
  deletes the sealed grant; revocation at the source is BotFather `/revoke`
  (documented in the panel guide).
- Facade: same `/v1/oauth-mcp/telegram/mcp` route, names allowlist below,
  owner isolation unchanged.

## Read tools (fixed routes only)

- `get_me` -> `getMe` -> `{id, username, first_name, can_join_groups, can_read_all_group_messages}`.
- `get_chat` -> `getChat` with `chat_id` matching `^-?[0-9]{1,20}$` or
  `^@[A-Za-z0-9_]{5,32}$` -> whitelist `{id, type, title, username, description}`
  (description sliced to 200 chars; photo file ids, pinned messages and member
  data dropped).
- `get_chat_member_count` -> `getChatMemberCount` -> `{count}`.
- `get_chat_administrators` -> `getChatAdministrators` -> cap 25
  `{user_id, status, is_bot}` (names dropped).

Explicitly excluded: `getUpdates` (consumes/acks updates — a side effect, not a
pure read), every send/edit/delete/pin method, `getFile`/downloads (separate
file-lane decision), and webhook management.

## Limits and errors

- Telegram returns `{ok:false, error_code, description}`; map 401/404 (bad or
  revoked token) to the generic 503 grant-rejected path without echoing the
  description, 429 to the existing rate-limit path. Add a conservative
  process-wide minimum interval (250 ms) between Telegram calls in the pilot,
  mirroring the Slack history pilot limiter.

## Desktop wiring (mirror Discord/Trello)

- `BrokerConnectorId` += `telegram`; service ids/labels; no authorize URL pin
  (Connect verifies in place instead of opening a browser — service needs a
  `verify-only` start branch); runtime read allowlist + endpoint pin; local
  transport allowlist; Settings panel row "Telegram" with guide text covering
  BotFather creation, DPAPI storage, adding the bot to a group, and `/revoke`.

## Chat discovery gap

Without `getUpdates`, Tomny cannot enumerate the bot's chats. Public chats work
via `@username`; private groups need the numeric chat id, which the owner
supplies after adding the bot (any BotFather-compatible id lookup is an
owner-assisted step). This limitation is stated in the panel guide rather than
worked around with an update-consuming call.

## Tests required before code-complete

- Config rejects write methods and non-Telegram resource; token format check.
- `getMe` validation path: bad token -> 503 without URL/token echo in the error.
- Minimization fixtures for all four tools (extra fields dropped, caps applied).
- 429 mapping; facade rejects `send_message` with -32602; desktop service test
  for verify-only connect and unconfigured state; full cloud suite + tsc.
