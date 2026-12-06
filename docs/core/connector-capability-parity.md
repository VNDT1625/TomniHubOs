# Connector capability parity — 2026-12-04

## Acceptance definition

A catalog entry is not an implementation. Each connector must have a supported setup route, valid credentials, live discovery, actual calls through the same Core authorization seam in both Default and Custom Harness, provider-required confirmations, revocation and recovery, and real-account read/write tests wherever the provider exposes those operations. Do not simulate success or silently expand account permissions. Unsupported provider operations are explicitly out of scope, not counted as passing.

## Current inventory

50 catalog identities; 29 have a documented remote or registered-OAuth endpoint eligible for connection attempts, not a certification of provider acceptance.

- Remote (17): GitHub, GitLab, Supabase, Vercel, Cloudflare, AWS, Sentry, Context7, Notion, Jira, Confluence, Linear, ClickUp, monday, Miro, Zapier, Stripe.
- Registered OAuth (12): Google Drive, Gmail, Google Calendar, Google Contacts, Box, Google Sheets, Google Cloud, Asana, Slack, Zoom, Canva, HubSpot.
- API adapter required (9): Outlook, OneDrive, SharePoint, Dropbox, Trello, Discord, Telegram, Teams, Shopify.
- Signed package required (9): Firebase, Docker, Azure, Photoshop, Illustrator, Premiere Pro, Unity, Unreal Engine, AutoCAD.
- Approved client (1): Figma.
- Instance-specific setup (1): n8n.
- Dedicated local package (1): Blender.

The latter 21 routes are not covered by the generic remote onboarding path. Blender has its own package/pairing path. Some of the 29 endpoints require approved/registered OAuth clients, administrator settings or product-specific scopes. Jira/Confluence share a provider endpoint. Never describe 29 discovery routes as 29 fully working services.

## Implemented in this pass

- Remote/registered OAuth routes can attempt discovery, without claiming readiness before a successful live probe.
- Paginated MCP tool enumeration with duplicate/cursor/size limits.
- Refuse disabled, deleted, changed or unverified preset launches; registry owns the live tool guide.
- Registered remote preset calls now use the common connector gate. Reviewed Google read tools use an exact documented endpoint/name allowlist; unclassified remote actions require fresh confirmation. Unknown/stale tools fail closed. Non-interactive workflows do not silently perform unclassified remote writes.
- Google read/manage choice is explicit; no automatic scope expansion. Google Contacts' published MCP toolset is read-only. Refresh expired Google tokens with a bounded request, previous scope validation, coalescing and compare-and-set commit so logout/new login wins.
- Source: https://developers.google.com/workspace/guides/mcp-server-tools and https://developers.google.com/workspace/guides/mcp-elicitation (reviewed 2026-12-04).

## Remaining blockers / next milestones

1. Implement and verify provider-side form elicitation (stateless MCP input-required/retry) with the same human confirmation seam in both native and custom runtimes. Google write scopes alone do not establish Gmail send, trash, shared file or calendar event success.
2. Provider-specific OAuth registration/approved-client setup and non-Google token renewal, live scope and entitlement verification.
3. Implement the nine API adapters, nine signed packages, n8n instance setup and Figma approved-client route; verify Blender local pairing and all supported tools.
4. Run non-destructive real-account read tests and explicitly authorized reversible write tests per service. Never use personal production data as a destructive fixture.
5. Desktop build/launch, connection UI responsiveness, and end-to-end tests.

## Evidence

77/77 automated tests passed across six test files (connector gate, runtime seam, MCP launch, coverage, settings catalogs). Includes fixtures for full 50 unique IDs, Google scopes, refresh and revocation, and pagination. Does not constitute live provider certification. Final whole-project TypeScript command failed at the connector tool boundary; no clean typecheck/build claim.
