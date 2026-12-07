# Tomny Cloud — standalone web application

The public product and legal website lives in [site/](site/), independently deployable as static files. See [PUBLIC_SITE.md](PUBLIC_SITE.md) for staging, hosting and OAuth verification gates.

See [PLATFORM.md](PLATFORM.md) for Store, Distribution, workspace and task queue contracts, signing pipeline and release gates.

This project is outside the Desktop `packages/*` workspace. Build, run and deploy from `cloud/` independently; Desktop and Mobile are API clients, not runtime dependencies. The folder is presently in the same Git repository, but can be moved into its own repository without importing Desktop source.

Independent account/device control plane, not the workspace relay or Store ledger. Use a dedicated PostgreSQL database with a least-privileged runtime role and HTTPS reverse proxy. The migration must be executed by an authorized database owner. Account authorization uses the configured Supabase project, never a user ID provided by clients. Device credentials are returned once; only hashes are stored. Device lists are owner-scoped, revocation blocks heartbeats, active enrollment is capped. No paid resource is provisioned.

Install dependencies here with `npm install --workspaces=false`. Run from this directory: `node --env-file=.env src/migrate.mjs` then `node --env-file=.env src/server.mjs`. Tests: `npm test`. Set the existing trusted Store API origin and the official Cloud origin. The independently signed release catalog provides Distribution; no duplicate Store payment or publication authority is introduced. Managed endpoint and connector lease routes intentionally fail closed until provider, entitlement, device proof and reconciliation are integrated. This is not production-ready: add idempotent enrollment, device key proof, rate limiting, tenant isolation integration tests, deployment and operational monitoring; do not expose an untested database publicly.

Mobile may use its independent AI chat without this service or Desktop. Desktop pairing remains a separate remote workspace protocol.
