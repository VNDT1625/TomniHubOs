# OAuth app registration and DPAPI acceptance checklist

Status: **PREPARATION ONLY**. No provider app has been registered, no secret has been generated, and no real credential has been stored in this round.

This checklist is derived from the current Cloud OAuth implementation and the provider configuration template at `cloud/connectors/local-dpapi-providers.example.json`.

## 1. Shared callback and security rules

Expected callback for all five OAuth providers in this checklist:

```text
https://omni-mcp.xyz/v1/oauth-mcp/callback
```

- Outlook, Dropbox and Notion are in the D-067 pinned local-DPAPI lane. Their callback and origin are exact-match checks.
- Discord and Trello use the provider callback derived from `TOMNY_CLOUD_ORIGIN`; the current example and tests use `https://omni-mcp.xyz`, producing the same callback above.
- This is the Cloud API callback, **not** `webui.omni-mcp.xyz`.
- Do not use the HubSpot-only callback `/oauth/callback/hubspot`.
- Register the full URI exactly, including scheme, hostname, path and case. Do not add a trailing slash.
- Telegram uses BotFather and the Telegram Bot API; it has **no OAuth redirect URI**.

## 2. Provider registration checklist

### Outlook / Microsoft Graph

**Register**
1. Open Microsoft Entra admin center → Identity → Applications → App registrations → New registration.
2. Choose a name for the Tomny integration.
3. Current code uses the Microsoft `/consumers` authorization and token endpoints. Select **Personal Microsoft accounts only**. Supporting organizational Microsoft 365 accounts requires a separate endpoint/configuration change first.
4. Under Authentication, add a **Web** platform and the shared callback URI.
5. Under API permissions, add Microsoft Graph **Delegated** permissions only: `User.Read` and `Mail.ReadBasic`. Tomny requests `offline_access` in the authorization URL; it is not an extra Microsoft Graph API permission to add in that panel.
6. Create a client secret. Copy the secret value once into the protected credential store; never commit or paste it into chat.

**Credentials / aliases**
- DPAPI entry: `outlook`
- Fields: `clientId`, `clientSecret`
- Cloud secret-bearing configuration: `TOMNY_OAUTH_MCP_PROVIDERS`
- Shared OAuth encryption key: `TOMNY_OAUTH_MCP_ENCRYPTION_KEY`

**Acceptance**
- Authorization returns to the exact shared callback and state is accepted once only.
- `get_me` returns the basic profile.
- `list_messages` returns at most 25 message metadata rows.
- Confirm no message body or attachment content is returned.
- Confirm refresh, disconnect, reconnect and owner isolation.

Official guide: https://learn.microsoft.com/graph/auth-register-app-v2

### Dropbox

**Register**
1. Open the Dropbox App Console and create a new **Scoped access** app.
2. Choose **App folder** for least privilege. Choose **Full Dropbox** only if the product requirement is to browse existing folders across the user's entire Dropbox account and the owner explicitly approves that broader access.
3. In OAuth 2 settings, add the shared callback URI.
4. In Permissions, enable only `account_info.read` and `files.metadata.read`.
5. Record the App key and App secret in the protected credential store.
6. The current Tomny authorization request adds `token_access_type=offline` to obtain a refresh token. Do not enable file-content scopes for this read-metadata integration.

**Credentials / aliases**
- DPAPI entry: `dropbox`
- Fields: `clientId` (App key), `clientSecret` (App secret)
- Cloud secret-bearing configuration: `TOMNY_OAUTH_MCP_PROVIDERS`
- Shared OAuth encryption key: `TOMNY_OAUTH_MCP_ENCRYPTION_KEY`

**Acceptance**
- `get_me` returns account ID and display name only.
- `list_folder` lists at most 25 metadata entries in the authorized root/folder.
- Confirm no file contents or download links are returned.
- Confirm refresh-token rotation, disconnect and owner isolation.

Official guide: https://developers.dropbox.com/oauth-guide

### Notion

**Register**
1. Open the Notion integrations developer portal and create a new integration.
2. Choose **Public distribution** if Tomny users from unrelated workspaces must connect their own Notion workspace. An internal integration is limited to its associated workspace and is not the public OAuth lane used here. Follow any Notion security-review/distribution requirements before broad public release.
3. In capabilities, enable **Read content only**. Do not enable Update content or Insert content. User information is not required by the current tools.
4. In OAuth Domain & URLs, add the shared callback URI.
5. Copy the OAuth Client ID and Client Secret into the protected credential store.
6. The current code uses Notion's Basic client authentication at token exchange, sends Notion-Version `2025-09-03`, and does not request OAuth scope strings. Users must select/share the pages or databases they want the integration to access during consent.

**Credentials / aliases**
- DPAPI entry: `notion`
- Fields: `clientId`, `clientSecret`
- Cloud secret-bearing configuration: `TOMNY_OAUTH_MCP_PROVIDERS`
- Shared OAuth encryption key: `TOMNY_OAUTH_MCP_ENCRYPTION_KEY`

**Acceptance**
- Complete public OAuth and choose a test workspace/page.
- `search_pages`, `get_page` and `list_blocks` can read only shared content.
- Confirm writes are unavailable and an unshared page is not accessible.
- Confirm token encryption, disconnect and owner isolation.

Official guide: https://www.notion.com/help/create-integrations-with-the-notion-api

### Discord

**Register**
1. Open Discord Developer Portal and create an application.
2. In OAuth2 settings, add the shared callback URI to Redirects.
3. Use the authorization-code flow. The current example configuration requests only `identify` and `guilds`.
4. Do not request `bot`, `email`, `guilds.join`, `guilds.members.read` or `connections` for the current minimal registration. Although some additional scopes exist in the provider implementation, they are not enabled in the checked-in example.
5. Record the Application ID and Client Secret in the protected credential store.

**Credentials / aliases**
- DPAPI entry: `discord`
- Fields: `clientId`, `clientSecret`
- Cloud secret-bearing configuration: `TOMNY_OAUTH_MCP_PROVIDERS`
- Shared OAuth encryption key: `TOMNY_OAUTH_MCP_ENCRYPTION_KEY`

**Acceptance**
- `get_me` returns the authenticated user's basic identity without email.
- `list_guilds` returns the guilds visible to that user.
- Confirm no bot is installed and no server write/moderation action is available.
- Confirm state validation, token encryption, disconnect and owner isolation.

Official guide: https://discord.com/developers/docs/topics/oauth2

### Trello

**Register**
1. Open Trello Apps administration and create an OAuth 2.0 client.
2. Set the client security type to **Confidential** because Tomny has a server-side token exchange and stores the client secret.
3. In the OAuth 2.0 tab, add the shared callback URI and save it.
4. Configure read scopes only: `read:member:trello`, `read:board:trello`, `read:organization:trello`.
5. `offline_access` is added by the current authorization request to obtain refresh tokens; it is a special request scope, not an extra read/write permission to enable in the scope table.
6. Record the OAuth Client ID and Client Secret in the protected credential store. The current flow uses authorization code + PKCE S256 and `prompt=consent`.

**Credentials / aliases**
- DPAPI entry: `trello`
- Fields: `clientId`, `clientSecret`
- Cloud secret-bearing configuration: `TOMNY_OAUTH_MCP_PROVIDERS`
- Shared OAuth encryption key: `TOMNY_OAUTH_MCP_ENCRYPTION_KEY`

**Acceptance**
- `get_me` returns the authenticated member's public profile.
- `list_boards`, `list_lists`, `list_cards` and `list_workspaces` return read-only metadata.
- Confirm no write scopes are configured.
- Confirm refresh-token rotation, disconnect and owner isolation.

Official guides:
- https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-client-configuration/
- https://developer.atlassian.com/cloud/trello/guides/rest-api/oauth-2-confidential-client-usage/

### Telegram

**Register**
1. Open Telegram and start a conversation with `@BotFather`.
2. Run `/newbot`, choose the display name and a unique username ending in `bot`.
3. BotFather issues a bot token. This is a bot credential, not an OAuth Client ID/Client Secret.
4. No redirect URI, OAuth scope or OAuth client registration is required.
5. Add the bot only to the test chats it must read. Grant administrator status only if the selected chat operation requires it; do not grant unrelated permissions.

**Credentials / aliases**
- DPAPI entry: `telegram`
- Field: `botToken`
- Cloud secret-bearing configuration: `TOMNY_OAUTH_MCP_PROVIDERS`
- Shared OAuth encryption key: `TOMNY_OAUTH_MCP_ENCRYPTION_KEY`

**Acceptance**
- `get_me` validates the bot identity.
- Test `get_chat`, `get_chat_member_count` and `get_chat_administrators` against a dedicated test chat the bot can access.
- Confirm no message-send, edit, delete or moderation tools are configured.
- Confirm token redaction, encrypted storage, disconnect and token rotation/replacement procedure.

Official guide: https://core.telegram.org/bots/features#botfather

## 3. Credential aliases and environment contract

### Local Windows DPAPI lane

The current local vault is Windows DPAPI CurrentUser protected at:

```text
%LOCALAPPDATA%\TomnyPublisher\connector-clients-v1.dpapi
```

It is not a plaintext JSON file and must not be copied into Git, exported to chat, or shared between Windows user profiles.

| Provider | DPAPI entry alias | Fields held in the entry |
|---|---|---|
| Outlook | `outlook` | `clientId`, `clientSecret` |
| Dropbox | `dropbox` | `clientId`, `clientSecret` |
| Notion | `notion` | `clientId`, `clientSecret` |
| Discord | `discord` | `clientId`, `clientSecret` |
| Trello | `trello` | `clientId`, `clientSecret` |
| Telegram | `telegram` | `botToken` |

Required local flags/configuration names:
- `TOMNY_OAUTH_MCP_ENABLED`
- `TOMNY_OAUTH_DPAPI_LOCAL_ENABLED` (true only in the Windows local DPAPI lane)
- `TOMNY_OAUTH_MCP_ENCRYPTION_KEY` (32-byte key encoded as Base64)
- `TOMNY_OAUTH_MCP_PROVIDERS` (provider rows using `credentialRef`, not inline credentials)
- `TOMNY_CLOUD_ORIGIN` (must be the approved root HTTPS origin; D-067 currently pins `https://omni-mcp.xyz`)

### Cloud/Linux lane — important implementation boundary

`cloud/src/server.mjs` currently calls `oauthMcpConfig()` without a custom vault loader. The default DPAPI loader is Windows-only. Therefore:

- Do **not** put `credentialRef` rows into a Linux Cloud service and expect Windows DPAPI to resolve them.
- For Cloud, `TOMNY_OAUTH_MCP_PROVIDERS` must be supplied as a protected secret-bearing JSON configuration containing the provider Client IDs/Secrets (and Telegram bot token where enabled), or the code must first gain an approved non-DPAPI secret loader.
- Keep the whole `TOMNY_OAUTH_MCP_PROVIDERS` value in Secret Manager/protected runtime configuration; never put it in `.env.example`, a tracked file, shell history or logs.
- `TOMNY_OAUTH_MCP_ENCRYPTION_KEY` is a separate protected alias used to encrypt OAuth grants stored in the database. It is not interchangeable with `TOMNY_CONNECTOR_ENCRYPTION_KEY`.
- Do not enable `TOMNY_OAUTH_DPAPI_LOCAL_ENABLED` on Linux Cloud.

No alias has been created or populated in this preparation round.

## 4. Real OAuth/DPAPI acceptance sequence

1. Owner creates each provider app and enters its callback and least-privilege scopes exactly as above.
2. Owner transfers the Client ID/Secret or Telegram bot token directly into the Windows DPAPI credential flow; never send values in chat.
3. Verify the DPAPI vault can be read only by the intended Windows CurrentUser and that no plaintext credential file is created.
4. Verify provider rows use the correct `id` and `credentialRef`; Outlook/Dropbox/Notion must pass D-067's pinned callback/origin checks.
5. Verify OAuth start returns the exact registered redirect URI; state is random, expires and cannot be replayed.
6. Complete a real consent and callback. Verify the provider token exchange, expected scopes and expiry/refresh behavior.
7. Verify the database stores only the encrypted token box, never raw access or refresh tokens.
8. Verify one approved read-only tool per provider, owner isolation, disconnect, reconnect, revocation and redacted diagnostics.
9. Telegram uses bot-token validation and Bot API read calls instead of OAuth state/callback tests.
10. Repeat the Cloud/Linux lane separately only after its protected secret injection path and deployment approvals exist.

## 5. Current implementation coverage and remaining real tests

- Existing unit coverage: Outlook/Dropbox/Notion D-067 flow in `cloud/test/d067-registration.test.mjs`; Discord/Trello/Telegram registration configuration in `cloud/test/registration-kit.test.mjs` and Telegram behavior in `cloud/test/managed-oauth.test.mjs`.
- These tests use fixtures. They do not prove a real provider app, live consent, live token exchange or real DPAPI secret has been configured.
- The real-provider acceptance above remains pending until the owner registers the applications and supplies credentials through the approved local/secret-store path.
- No app registration, app review, secret creation, user consent or production deployment is authorized by this document.
