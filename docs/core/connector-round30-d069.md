# Round 30 — D-069 read-only Shopify preparation (per-shop OAuth host)

Baseline: main at 28910c017 and Round 29 of connector-acceptance-33.md.
Preserve Asana MCP + Asana API live grants and all existing connections.
No console registration, live grant, deployment or Billing in this round.

Shopify cannot use the fixed-host pattern of D-067/D-068: the authorize
and token hosts are per-shop (https://{shop}.myshopify.com). The pilot is
therefore single-shop, matching the broker's single-owner model:

- The shop domain lives only in the DPAPI vault entry `shopify`
  ({clientId, clientSecret, shopDomain}); it is never accepted from the
  renderer, the config row, or a callback parameter. The broker derives
  authorize https://{shop}/admin/oauth/authorize, token
  https://{shop}/admin/oauth/access_token and resource
  https://{shop}/admin/api/2025-10/ from the vault value after anchored
  validation ^[a-z0-9][a-z0-9-]{0,60}\\.myshopify\\.com$. A config row
  that carries its own authorize/token/resource/shopDomain is rejected,
  so no URL substitution is possible.
- Authorization follows Shopify's authorization code grant for
  standalone/API-only apps: client_id, comma-separated scope
  (read_products only — no orders/customers, so no protected customer
  data), redirect_uri (the shared https://omni-mcp.xyz/v1/oauth-mcp/callback)
  and the broker state nonce. Shopify does not document PKCE for this
  grant, so no code_challenge is sent.
- Callback validation adds Shopify's two checks before the code
  exchange: the `shop` parameter must equal the vault shop domain
  exactly, and `hmac` must equal the HMAC-SHA256 (client secret) of the
  remaining query parameters sorted alphabetically with Shopify's
  %/&/= escaping, compared in constant time. The public callback worker
  already forwards the full query string, so no worker change is needed.
- Token exchange posts client_id/client_secret/code with expiring=1:
  apps created on or after 2026-12-01 must use expiring offline tokens.
  The grant requires a rotating refresh_token (90-day refresh lifetime)
  and a comma-separated scope string attesting exactly read_products;
  any write_* scope (Shopify notes write_* implies its read_* pair) or a
  missing read_products rejects the grant. Local renewal is capped at
  7 days like Figma. Refresh posts grant_type=refresh_token to the same
  token endpoint and persists the rotated pair; Shopify's terminal
  401 invalid_request means reconnect.
- Reads use fixed GraphQL Admin API queries (2025-10) with the
  X-Shopify-Access-Token header: get_shop (name, myshopifyDomain,
  currencyCode, plan displayName — no email/address/phone),
  list_products (first 25 by UPDATED_AT desc; id/title/status/
  updatedAt only), get_product (numeric id, gid built server-side;
  id/title/status/updatedAt plus up to 5 variant id/title/price).
  Descriptions, image URLs, inventory and order/customer data are
  never requested or returned. GraphQL errors map to a generic 503
  without echoing provider text.

Desktop wiring mirrors D-068 with one difference: the authorize pin is
a per-shop pattern (https://<shop>.myshopify.com/admin/oauth/authorize)
instead of a fixed origin, because the shop is only known to the
broker vault. The broker remains authoritative: it builds the URL from
the vault shop, and the callback re-validates shop + HMAC before any
token exchange. The Settings row stays Not configured with Connect
disabled until registration.

Registration still required before Connect works (owner/operator):
create the app in the Shopify Dev Dashboard (or Partners), set the
allowed redirection URL https://omni-mcp.xyz/v1/oauth-mcp/callback and
the single Admin API scope read_products, install on the target shop,
store {clientId, clientSecret, shopDomain} as DPAPI entry `shopify` in
connector-clients-v1.dpapi with the existing local vault tooling,
reload the broker (health then shows shopify registered), then Connect
Shopify in Tomny Settings and verify Ready in Agent + live reads
get_shop/list_products. No client secret in chat/files.

Official references reviewed (2026-12-07):
- https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens/authorization-code-grant
- https://shopify.dev/docs/apps/build/authentication-authorization/implement-token-exchange (refresh parameters and rotation)

No connector is marked live or fully accepted by these unit tests.
