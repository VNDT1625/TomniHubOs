# Round 32 — D-070 read-only OneDrive (personal Microsoft account)

Baseline: main at f04e24cb7 and Round 31 of connector-acceptance-33.md.
Preserve Asana grants and all existing connections. No console registration,
live grant, deployment or Billing in this round.

| Provider | Authorization / token | Least privilege | Read tools |
| --- | --- | --- | --- |
| OneDrive (personal Microsoft account only) | https://login.microsoftonline.com/consumers/oauth2/v2.0/authorize ; https://login.microsoftonline.com/consumers/oauth2/v2.0/token | User.Read, Files.Read, offline_access | get_me, list_drive_items, get_drive_item |

OneDrive reuses the D-067 personal-account Microsoft lane: authorization code
with PKCE S256, response_mode=query, form token exchange, Graph v1.0.
Files.Read is the least-privileged delegated permission for driveItem reads
and is valid on personal Microsoft accounts. Scope honesty: on personal
accounts Microsoft also lets Files.Read see files shared with the signed-in
user; the Settings consent text states this. Work/school tenant support
requires a separate review, not a broader authority in this pilot.

Reads are metadata-only. list_drive_items returns at most 25 items from the
drive root or one folder addressed by an opaque item id
(^[A-Za-z0-9!_-]{1,128}$; path addressing is never accepted). $select pins
id,name,size,file,folder,lastModifiedDateTime (plus createdDateTime for the
single-item read). Projections drop webUrl, @microsoft.graph.downloadUrl,
thumbnails, parentReference paths and sharing identities; @odata.nextLink is
reported only as has_more and never followed. No downloads, uploads, sharing
changes or delta enumeration.

All providers share the existing callback /v1/oauth-mcp/callback, encrypted
owner/provider-bound grants, per-call confirmation, fixed endpoint/argument
allowlists, and DPAPI reference binding ('onedrive', D-067 local lane). The
example row has no client credentials; absent vault entries remain
unregistered. Provider-side revoke and real grant verification are separate
acceptance gates. No secrets, real account IDs or token values belong in
docs, fixtures or logs.

Official references reviewed:
- Microsoft: https://learn.microsoft.com/en-us/onedrive/developer/rest-api/concepts/permissions_reference?view=odsp-graph-online
- Microsoft: https://learn.microsoft.com/en-us/graph/api/driveitem-get?view=graph-rest-1.0
- Microsoft: https://learn.microsoft.com/en-us/graph/auth-v2-user
- Microsoft: https://learn.microsoft.com/en-us/entra/identity-platform/v2-oauth2-auth-code-flow

Cloud implementation: oauth-read-providers.mjs (onedrive-rest definition,
tools and read projection), providerAuthParams response_mode=query,
oauth-mcp.mjs Microsoft scope attestation, local-connector-vault.mjs DPAPI
ref + D-067 lane, broker facade route + read allowlist, dev-broker start
route, example provider row. Desktop wiring in the same round:
BrokerConnectorId, service ids/labels/authorize pin, runtime read allowlist
+ endpoint pin, local broker transport allowlist, Settings panel OneDrive
row with personal-account guidance (catalog entry already api-adapter).
Unregistered providers show Not configured with Connect disabled until their
DPAPI client entries are registered and the broker is reloaded. No connector
marked live or fully accepted by these unit tests.

Registration still required before Connect works (owner/operator): register
a Microsoft Entra app for personal Microsoft accounts only, add delegated
Microsoft Graph permissions User.Read + Files.Read, set the redirect URI to
https://omni-mcp.xyz/v1/oauth-mcp/callback, store its client id/secret as
DPAPI entry 'onedrive' in connector-clients-v1.dpapi with the existing local
vault tooling, reload the broker, then Connect OneDrive in Tomny Settings
and verify Ready in Agent + live reads get_me/list_drive_items. The same
Entra app registration may serve Outlook and OneDrive only if both
permission sets stay least-privilege per connector; separate DPAPI entries
keep the grants independently revocable. No client secrets in chat/files.
