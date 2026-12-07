# Round 29 — D-068 read-only Zoom / Figma / Canva preparation

Baseline: main at a1066f971 and Round 28 of connector-acceptance-33.md.
Preserve Asana MCP + Asana API live grants and all existing connections.
No console registration, live grant, deployment or Billing in this round.
Shopify stays out of D-068: its authorize host is per-shop
({shop}.myshopify.com), so it needs its own shop-domain design (D-069)
instead of the fixed-host pattern used here.

| Provider | Authorization / token | Least privilege | Read tools |
| --- | --- | --- | --- |
| Zoom (user-managed General app) | https://zoom.us/oauth/authorize ; https://zoom.us/oauth/token | user:read:user, meeting:read:list_meetings, meeting:read:meeting | get_me, list_meetings, get_meeting |
| Figma (private OAuth app) | https://www.figma.com/oauth ; https://api.figma.com/v1/oauth/token ; refresh https://api.figma.com/v1/oauth/refresh | current_user:read, file_metadata:read | get_me, get_file_metadata |
| Canva (public/private app) | https://www.canva.com/api/oauth/authorize ; https://api.canva.com/rest/v1/oauth/token | profile:read, design:meta:read, folder:read | get_me, list_designs, list_folder_items |

Zoom uses the confidential authorization-code flow: scopes are configured
on the Zoom app, so the authorize request carries no scope parameter and
no PKCE parameters. Zoom documents PKCE as a public-client mode with a
separate secretless client ID; the broker is a confidential server-side
client, so it authenticates the token request with HTTP Basic client
credentials and form fields instead. The token response scope string must
attest exactly the configured read scopes (subset and superset checks),
otherwise the grant is rejected. Meeting reads pin type=scheduled and
page_size=25, never follow next_page_token, and drop join_url, start_url,
passwords, host email and settings. Meeting IDs must match ^[0-9]{9,15}$.
The resource stays pinned to https://api.zoom.us/v2/; the api_url field
in token responses is ignored, never followed.

Figma uses authorization code with PKCE S256 (space-separated scope
subset of the app-configured scopes), Basic client authentication and a
form token exchange. Figma authorization codes expire 30 seconds after
issue; the broker exchanges immediately in the callback. Refresh uses
the separate POST /v1/oauth/refresh endpoint with only the refresh_token
field; the refresh token is reusable and refreshing invalidates the
previous access token, which is safe here because the broker holds one
grant per owner. Access tokens live 90 days, beyond the generic grant
bound, so a Figma-specific grant check accepts expires_in up to 7776000
and caps the local renewal bound at 7 days. The token response carries
no scope string, so scope attestation rests on the app configuration
plus the authorize subset. get_me drops email and profile image;
get_file_metadata reads GET /v1/files/:key/meta and drops thumbnail_url,
file url and creator identities. File keys must match
^[A-Za-z0-9]{10,64}$. Folder listing is intentionally out of this pilot:
the projects endpoints are deprecated, the folders endpoints need a team
ID that Figma does not expose programmatically, and file keys come from
user-supplied Figma URLs.

Canva uses authorization code with mandatory PKCE S256, Basic client
authentication (recommended by Canva) and a form token exchange. Access
tokens last 4 hours; refresh tokens are single-use and rotate, which the
existing grant merge already persists. The token response scope string
must attest exactly the configured read scopes. list_designs pins
limit=25 with an optional bounded search query and never follows the
continuation token; design edit/view URLs and thumbnail URLs are dropped
(they are temporary signed links). list_folder_items pins limit=25,
defaults to the root folder, accepts folder IDs matching
^(root|[A-Za-z0-9_-]{1,64})$, and projects only type, id, name/title and
updated_at per item. get_me returns only the user and team IDs.

All three share the existing callback /v1/oauth-mcp/callback, encrypted
owner/provider-bound grants, per-call confirmation, fixed
endpoint/argument allowlists, and DPAPI reference binding. The example
rows have no client credentials; absent vault entries remain
unregistered. Provider-side revoke and real grant verification are
separate acceptance gates. No secrets, real account IDs or token values
belong in docs, fixtures or logs.

Official references reviewed:
- Zoom: https://developers.zoom.us/docs/integrations/PKCE/
- Zoom: https://developers.zoom.us/docs/integrations/oauth-scopes/
- Zoom: https://developers.zoom.us/docs/api/meetings/
- Zoom: https://developers.zoom.us/docs/api/users/
- Figma: https://developers.figma.com/docs/rest-api/oauth-apps/
- Figma: https://developers.figma.com/docs/rest-api/scopes/
- Figma: https://developers.figma.com/docs/rest-api/file-endpoints/
- Canva: https://www.canva.dev/docs/apps/rest-apis/authentication/
- Canva: https://www.canva.dev/docs/apps/rest-apis/scopes/
- Canva: https://www.canva.dev/docs/apps/rest-apis/reference/authentication/generate-access-token/
- Canva: https://www.canva.dev/docs/apps/rest-apis/reference/designs/list-designs/
- Canva: https://www.canva.dev/docs/apps/rest-apis/reference/folders/list-folder-items/
- Canva: https://www.canva.dev/docs/apps/rest-apis/reference/users/users-me/

Cloud implementation: oauth-read-providers.mjs (definitions, tools, read
routes, figmaGrant), oauth-provider-strategies.mjs (Zoom authorize/token
shaping, Figma/Canva Basic token auth, Figma refresh URL passthrough),
oauth-mcp.mjs (Figma refresh endpoint selection and grant branch,
Zoom/Canva scope attestation), broker facade, dev-broker start gate,
DPAPI vault refs and the example provider rows. Desktop wiring in the
same round: BrokerConnectorId, service ids/labels/authorize pins,
runtime read allowlist + endpoint pin, local broker transport allowlist,
Settings panel rows and api-adapter catalog entries. Unregistered
providers show Not configured with Connect disabled until their DPAPI
client entries are registered and the broker is reloaded. No connector
is marked live or fully accepted by these unit tests.
