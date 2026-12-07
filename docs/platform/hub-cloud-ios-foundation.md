# Hub Cloud + iOS implementation foundation

Hub Cloud is a separate account/device service at cloud. It verifies the existing Supabase account, manages device enrollment, heartbeat and revocation, links to existing Store and Distribution authorities, and serves a same-origin web management page. No managed resources are created. Existing relay, Store ledger, Quick and custom domain are not replaced.

iOS uses the existing Expo project in mobile. The new Home surface opens independent BYOK chat (HTTPS OpenAI-compatible text API), Hub Cloud account/device view and existing Remote Workspace. Independent chat is session-only, not on-device inference or full agent execution. Remote QR supports HTTPS and WSS and restricts cleartext to local network addresses. The former inherited Apple submission account and hardcoded EAS project were removed; set project-owned identity before release.

## Local verification
- Hub: node --test cloud/test/config.test.mjs
- Mobile: cd mobile; bun install --frozen-lockfile; npm run ts:check; npm test -- --runInBand
- Run Hub migration only on the intended database; supply the environment variables in .env.example.
- Set mobile/.env public Supabase and Hub values; never put provider service credentials there.

## Release gates (not completed by code scaffolding)
- PostgreSQL/Supabase integration tests including tenant isolation, revocation, quota concurrency, device proof and idempotency.
- Desktop enrollment and device credential lifecycle wired to its OS vault and remote gateway; mobile pairing via a deployed gateway tested on a real device.
- Named tunnel provider, verified billing entitlement, stable hostname, reconciliation and revocation. No public unauthenticated managed endpoints.
- Real distribution metadata/signatures, developer publishing and checkout continue to belong to Store; confirm deployed URLs and integration.
- Account signup, recovery, MFA, refresh, Apple sign-in decision and privacy/account deletion.
- Native iOS test/build with owned Apple/EAS credentials, bundle identifier, physical device and TestFlight.
- Managed execution remains off until the reservation/provision/settlement/termination gates in cloud-execution.md pass.
