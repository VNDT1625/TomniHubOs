# Round 28 — D-067 read-only Outlook / Dropbox; Notion preparation

Baseline: main at 8432e3dc9 and Round 27 of connector-acceptance-33.md.
Preserve Telegram and all existing connections. No console registration,
broker reload, live grant, deployment or Billing in this round.

| Provider | Authorization / token | Least privilege | Read tools |
| --- | --- | --- | --- |
| Outlook (personal Microsoft account only) | https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize ; https://login.microsoftonline.com/consumers/oauth2/v2.0/token | User.Read, Mail.ReadBasic, offline_access | get_me, list_messages |
| Dropbox | https://www.dropbox.com/oauth2/authorize ; https://api.dropboxapi.com/oauth2/token | account_info.read, files.metadata.read | get_me, list_folder |
| Notion (prepared, unregistered) | https://api.notion.com/v1/oauth/authorize ; https://api.notion.com/v1/oauth/token | Read content capability only; no user information, no comment or write capabilities | search_pages, get_page, list_blocks |

Outlook uses personal-account delegated permissions, authorization code with
PKCE S256, response_mode=query, form token exchange, and Graph v1.0. Mail
metadata excludes message bodies, previews, attachment contents and addresses.
Work/school tenant support requires a separate review, not a broader authority
in this pilot.

Dropbox uses authorization code with PKCE S256, token_access_type=offline,
form token exchange and fixed read-only RPC POST routes. Folder listing is
nonrecursive, metadata-only, capped at 25; no downloads, uploads, team admin,
or automatically followed continuation cursors. Select the narrowest app
folder/full Dropbox access type consistent with the approved use case during
registration (app folder preferred for initial test).

Notion uses owner=user, one-time state, no invented OAuth scope strings or
undocumented PKCE parameters, Basic client authentication, JSON code/refresh
exchange and pinned Notion-Version 2025-09-03. Access is limited to pages
shared in its authorization UI. The official token schema types
refresh_token as string|null: a rotating refresh token is the normal public
flow result, and an explicit null is accepted as a non-rotating grant that
must reconnect after the local renewal bound (a missing key or non-string
value still fails). Where expires_in is absent, the one-hour renewal interval is local policy,
not provider-reported expiry. Only explicit read operations and bounded
text/title fields are exposed. Before registration, operator must verify
read-only connection capabilities in Notion's portal; token response alone
does not attest them.

All three share the existing callback /v1/oauth-mcp/callback, encrypted
owner/provider-bound grants, per-call confirmation, fixed endpoint/argument
allowlists, and DPAPI reference binding. The example rows have no client
credentials; absent vault entries remain unregistered. Provider-side revoke
and real grant verification are separate acceptance gates. No secrets, real
account IDs or token values belong in docs, fixtures or logs.

Official references reviewed:
- Microsoft: https://learn.microsoft.com/en-us/graph/auth-v2-user
- Microsoft: https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow
- Microsoft: https://learn.microsoft.com/en-us/graph/api/user-list-messages
- Dropbox: https://developers.dropbox.com/oauth-guide
- Dropbox: https://www.dropbox.com/developers/documentation/http/documentation
- Dropbox: https://dropbox.github.io/dropbox-sdk-js/Dropbox.html
- Notion: https://developers.notion.com/docs/authorization
- Notion: https://developers.notion.com/reference/create-a-token
- Notion: https://developers.notion.com/reference/capabilities
- Notion: https://developers.notion.com/reference/post-search
- Notion: https://developers.notion.com/reference/get-block-children

Cloud implementation: oauth-read-providers.mjs, strategy dispatch, token
exchange, local vault references, broker facade and callback readiness gate.
Desktop wiring completed in the same round: BrokerConnectorId, service ids/
labels/authorize pins, runtime read allowlist + endpoint pin, local broker
transport allowlist, Settings panel rows and the Notion catalog entry
(Outlook/Dropbox catalog entries already existed). Unregistered providers
show Not configured with Connect disabled until their DPAPI client entries
are registered and the broker is reloaded. No connector marked live or fully
accepted by these unit tests.

## Registration readiness follow-up (2026-12-07)

- D-067 now rejects inline client credentials even when no credentialRef is
  supplied. Only exact provider-specific DPAPI references, the explicit local
  DPAPI enable flag and the pinned https://omni-mcp.xyz origin are accepted;
  unknown declaration fields are rejected before opening the vault.
- Registration redirect for all three: https://omni-mcp.xyz/v1/oauth-mcp/callback.
  Public HTTPS GET without OAuth parameters returned HTTP 400, TLS verification
  result 0. This confirms reachability/rejection, not a successful live grant.
- App registration credentials use Windows CurrentUser DPAPI exclusively.
  Per-account OAuth grants remain AES-256-GCM ciphertext in the existing
  local SQLite broker, with the grant encryption key protected by DPAPI.
  No plaintext grant or client credential is persisted. No actual vault entries
  were created, changed, or displayed by this follow-up.
- When separately authorized to register: Outlook personal-account web app,
  Dropbox scoped app (App folder preferred for pilot), Notion public OAuth
  connection (Read content only). Set the exact HTTPS callback above; use the
  existing approved local DPAPI entry workflow, never a JSON/env client secret.
  Reload the local broker only after registration; perform real consent,
  one read, refresh and disconnect/revocation acceptance for each provider.
- Focused OAuth tests 22/22; 4 new registration tests cover DPAPI-only and
  wrong-origin rejection, callback state replay, owner isolation, encrypted
  storage, read allowlist and local disconnect. Full Cloud suite 264 tests:
  262 PASS, 0 FAIL, 2 SKIP (PostgreSQL test URL absent; Docker Engine unavailable).
  Isolated local broker startup probe PASS (4/14 configured, 3/3 MCP initialize,
  0 provider calls). Deploy offline manifest 31/31 and IAM/WIF/cost 49/49 PASS.
- No provider console registration, live broker reload, production migration,
  deployment, Billing, or change to existing Telegram connections. The optional
      local-only D-067 lane is not enabled in the default Cloud deployment.
