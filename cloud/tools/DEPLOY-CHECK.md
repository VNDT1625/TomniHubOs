# Offline deploy readiness gate

Run from the repository root with Node 22+ and the Cloud dependencies installed.

```sh
node cloud/tools/verify-deploy-manifests.mjs --self-test
# Load approved configuration privately into the process environment first.
node cloud/tools/verify-deploy-manifests.mjs
# Alternatively compare three locally rendered JSON manifests against the approved environment.
node cloud/tools/verify-deploy-manifests.mjs runtime.json worker.json api.json
```

The legacy deploy-day-dry-run entry point runs only synthetic self-tests. The default
gate uses real environment inputs, never a production identifier embedded in source.
It does not print any input value, manifest, raw exception, or credential.

Supply these variables from an operator-controlled environment outside the repo:

- PROJECT_ID; TOMNY_TASKS_PROJECT (must match); TOMNY_TASKS_REGION (asia-southeast1);
  TOMNY_TASKS_QUEUE; TOMNY_RUNTIME_IMAGE (Singapore Artifact Registry image by SHA-256 digest).
- TOMNY_RUNTIME_IDENTITY, TOMNY_EVENT_WORKER_IDENTITY, TOMNY_API_IDENTITY,
  TOMNY_TASKS_INVOKER (four distinct project service accounts).
- TOMNY_RUNTIME_AUTH_SECRET, TOMNY_RUNTIME_MODEL_SECRET, TOMNY_API_DB_SECRET,
  TOMNY_WORKER_DB_SECRET and each corresponding _VERSION variable (four different
  references, numeric versions, never actual secret contents).
- TOMNY_SUPABASE_URL and TOMNY_DEPLOY_APPROVED_SUPABASE_URL (independently verified
  Singapore target from Dashboard; must match exactly); TOMNY_SUPABASE_ANON_KEY
  (publishable key, not a service-role key).
- TOMNY_HEADLESS_PILOT_ACCOUNT and TOMNY_TEXT_PILOT_ACCOUNTS (same single approved
  account); TOMNY_TEXT_DAILY_CALLS (1–20); TOMNY_COMPUTE_ENTITLEMENTS_ENABLED
  (true); TOMNY_COMPUTE_TRIAL_PLAN (approved plan).
- TOMNY_TEXT_API_ORIGIN, TOMNY_TEXT_MODEL, TOMNY_HEADLESS_SERVICE_ORIGIN,
  TOMNY_EVENT_WORKER_ORIGIN (actual approved service URLs when available).
  Optional service names, cloud origin and provider-usage flag follow the renderer.

Keep environment files and rendered manifests outside version control. Do not pass
credentials as command-line arguments. Do not copy production values into fixtures,
logs, screenshots, commits or chat.

## IAM/WIF, resources and cost scenario

```sh
node cloud/tools/verify-deploy-policy.mjs --self-test
node cloud/tools/test-iam-draft.mjs
node cloud/tools/verify-deploy-policy.mjs --fixture-template
# With independently reviewed plan/rate JSON files outside Git, and approved environment:
node cloud/tools/verify-deploy-policy.mjs /private/plan.json /private/rates.json
```

The template uses randomized synthetic values only. Do not deploy it. The policy
checker compares a normalized planned resource/binding inventory with the exact
required scopes and denies extra or missing bindings. It is not a parser of
gcloud IAM output and cannot certify effective inherited permissions. Record
those from actual read-only checks on deployment day. The publisher may be a
trusted operator (no WIF), or a separately reviewed WIF workflow. The legacy
IAM shell draft now requires these same explicit resource references; it only
renders commands. Never source or execute its output automatically. Review
actual output privately; only the synthetic test may be reported.

Additional environment names: PROJECT_NUMBER, TOMNY_DEPLOY_REGISTRY_REPOSITORY,
TOMNY_DEPLOY_PUBLISH_MODE (operator or wif), TOMNY_DEPLOY_MONTHLY_BUDGET_VND,
TOMNY_RUNTIME_SERVICE_NAME, TOMNY_EVENT_WORKER_NAME, TOMNY_API_SERVICE_NAME.
WIF additionally requires TOMNY_DEPLOY_CI_IDENTITY, TOMNY_DEPLOY_WIF_POOL,
TOMNY_DEPLOY_WIF_PROVIDER, GITHUB_REPO, GITHUB_REPOSITORY_ID, GITHUB_OWNER_ID,
PUBLISH_REF and PUBLISH_WORKFLOW. None are stored in source. Use explicit
approved values from the operator, not fixture values.

The rate file is a separately reviewed scenario with an expiry and integer VND
allowances: compute, model and queue/API per completed/attempted job, monthly
ancillary costs and unexpected request allowance. Include retries, the expiry
event, cold starts, metered CPU/RAM, tokens, registry, secrets, logs, egress and
external provider charges. The script assumes a 31-day month at the full daily
model-call limit, and rejects scenarios above the approved budget (at most
500,000 VND). This is not a provider rate card, an invoice, or a guaranteed
spending ceiling. No real rate data are invented or committed.

See RUNTIME-ACCEPTANCE.md for the independent Desktop-off preflight, actual
Runtime/Worker/API acceptance and cost-evidence runbook.

## Deployment-day boundary

Offline PASS verifies intended configuration only: Singapore registry/queue,
digest-pinned unified image, separate identities and secret references, bounded
single-account pilot, one container per service, no VPC connector, min-0/max-1,
request-based CPU, disabled polling worker, registry keep-two policy. Supabase URL
does not itself prove physical region; verify Dashboard separately.

Before using a real resource, obtain explicit billing/project approval. Confirm the
dedicated Runtime project and enabled Cloud Run, Artifact Registry, Secret Manager,
Cloud Tasks, IAM, IAM Credentials and STS APIs. Verify effective inherited IAM:
API may enqueue on the exact queue and act as dispatch; dispatch may invoke only
the worker; worker may invoke only the Runtime; Runtime has no DB access. Grant
secret access only on the required references. Verify WIF and publisher scope if
using CI publishing. No public Runtime/worker invoker, no long-lived SA keys.
Approve API access boundary separately.

After approval, verify the green CI image archive and checksum, publish only that
image to the approved registry, resolve registry digest, deploy Runtime then
Worker then API with the appropriate actual URL at each step. No periodic probes
or polling worker. Verify effective IAM, deployed region, resource inventory, queue
limits, service health, actual Desktop-off acceptance, usage and eventual invoice.
Budget alerts are not a hard spending cap. Stop on any failed gate. This script
does not make Google API calls, enable billing, provision or deploy anything.




## Container build definitions (static inspection only)

Docker is a build prerequisite, not part of this offline gate. The two Dockerfiles
were inspected as text; no image build, registry push, or container runtime was
performed by this checklist.

| Image | Base image | Build inputs and steps | User | Port | Entrypoint |
|---|---|---|---|---:|---|
| Cloud API | Build: `oven/bun:1.3.9-alpine`; runtime: `node:22-alpine` | Copy `package.json` + `bun.lock`; `bun install --production --frozen-lockfile --ignore-scripts`; copy production `node_modules` into Node runtime, then `src/`, runtime worker/token clients, `migrations/`, and `web/` | `node` | 8080 | `node src/server.mjs` |
| Isolated Runtime | `node:22-bookworm-slim` | Install CA/OpenSSL/SQLite/GCC/C++ runtime libraries; copy runner/service/stream modules and prepared `release/`; chmod Core/CLI; execute both `--version` checks | `node` | 8090 | `node service.mjs` |

The Runtime build context must be the prepared Linux release directory containing
`core/`, `cli/`, and `release.json`, not the Desktop source tree. Dockerfile base
images currently use version tags rather than immutable digests; the published
service image must still be pinned by its resolved SHA-256 digest in the approved
manifest. These are static observations only; build success and final image digest
remain unverified until Docker is available.

## Database migrations 020–022 and rollback gate

Apply only in this order, using the dedicated migration owner and reviewed schema:

| Order | File | Changes | Re-run / rollback status |
|---:|---|---|---|
| 1 | `020_reminder_cancel.sql` | Schedule request ID/fingerprint/deletion tombstone; durable job-cancel intent table; RLS and public revoke | Draft: `cloud/tools/020_reminder_cancel-rollback.sql`; disposable PostgreSQL catalog verified; production unverified |
| 2 | `021_job_stream.sql` | Durable sequence, stream sequence columns, trigger/function, existing-job backfill and lookup index | Draft: `cloud/tools/021_job_stream-rollback.sql`; disposable PostgreSQL catalog verified; production unverified |
| 3 | `022_stream_push.sql` | Partial result, partial-stream trigger/function, device platform constraint, push provider column | Draft: `cloud/tools/022_stream_push-rollback.sql`; restores pre-022 platform set; disposable PostgreSQL catalog verified; production unverified |

**Rollback drafts passed a disposable PostgreSQL 16 rehearsal on 2026-12-07.**
They remain draft operational scripts, not approved production rollback scripts.
The original draft warning is retained in each SQL file. The rehearsal applied
020–022, rejected rollback 022 while an Android fixture existed, rolled back
022–020, matched the pre-020 catalog, and repeated rollback successfully.

| Reverse order | Draft file | Objects removed or restored |
|---:|---|---|
| 1 (undo 022) | `cloud/tools/022_stream_push-rollback.sql` | Drop partial-stream trigger/function; drop `hub_cloud_jobs.partial_result`; drop `hub_push_devices.provider`; restore `hub_devices_platform_check` to the original `desktop, ios, web` set |
| 2 (undo 021) | `cloud/tools/021_job_stream-rollback.sql` | Drop both stream triggers, lookup index and allocator function; remove both `stream_seq` columns and `hub_job_stream_seq` |
| 3 (undo 020) | `cloud/tools/020_reminder_cancel-rollback.sql` | Drop `hub_schedule_request`; drop `hub_job_cancel_requests` (including its RLS/revoke state); remove `deleted_at`, `request_fingerprint` and `request_id` from `hub_schedules` |

Static object correspondence:

| Forward migration object | Rollback action |
|---|---|
| 020: `hub_schedules.request_id`, `request_fingerprint`, `deleted_at` | Drop the three columns, after dropping their index |
| 020: `hub_schedule_request` | Drop index |
| 020: `hub_job_cancel_requests`, RLS enabled, PUBLIC revoked | Drop table without CASCADE; table-level RLS and revoke disappear with it |
| 021: `hub_job_stream_seq` | Drop sequence after triggers/function/columns |
| 021: `hub_cloud_jobs.stream_seq`, `hub_job_cancel_requests.stream_seq` | Drop both columns |
| 021: `hub_assign_job_stream_seq()`, `hub_job_stream_change`, `hub_cancel_stream_change` | Drop both triggers first, then allocator function |
| 021: `hub_job_stream_lookup` | Drop index |
| 022: `hub_assign_partial_stream_seq()`, `hub_job_partial_stream_change` | Drop trigger first, then function |
| 022: `hub_cloud_jobs.partial_result` | Drop column (and its attached check) |
| 022: `hub_push_devices.provider` | Drop column (and its attached check/default) |
| 022: `hub_devices_platform_check` | Restore the original check from migration 001: `desktop, ios, web` |

Apply the drafts in reverse order only: 022, then 021, then 020. Each file uses a
transaction, a 3-second lock timeout, the existing `tomny_cloud, pg_catalog`
search path convention, guarded drops, and no CASCADE. The 022 draft checks for
Android device rows before restoring the old constraint and raises an exception
rather than silently deleting or rewriting those rows.

**Data-loss boundary and preflight:** these scripts remove persisted request
metadata, cancellation intents, stream sequence values, partial results and
provider assignments. Because the forward migrations use `IF NOT EXISTS` and
`CREATE OR REPLACE`, first compare the pre-migration catalog/baseline: do not run
a rollback that would drop a same-named object that existed before its migration.
The 022 rollback is blocked if Android rows exist. Unexpected dependent objects
or lock timeouts should abort the transaction for review. Do not run any draft
against production. A subsequent exact block-count review for the 2026-12-07 preparation pass confirmed
the 021 trigger-drop and 022 constraint blocks already had matching IF/END IF
counts; the apparent extra terminators were indentation defects, not extra block
tokens. Their indentation is now normalized. The new
`test/migration-rollback-static.test.mjs` checks all three drafts for balanced
DO/IF blocks, dollar-quote delimiters, parentheses, transaction boundaries,
reverse dependency order and critical drop ordering. No usable PostgreSQL parser
is installed: `psql`, `pg_format`, `sqlfluff`, and the checked Node PostgreSQL
parser packages are unavailable. The structural suite is supplemented by the live disposable PostgreSQL suite
`test/migration-rollback-postgres.test.mjs`, which passed 1/1 (exit 0).
It compares relations, columns, constraints, indexes, functions, triggers, RLS
policies and ACLs before 020 and after rollback, then repeats rollback.
Production data restoration, lock contention, and representative post-migration
data preservation remain unverified; dropping migration-owned data is destructive.

## PostgreSQL-only proof boundary for migrations 020–022

The static unit suite verifies source structure and dependency order; it cannot
prove that PostgreSQL accepts every statement or that triggers, constraints,
RLS, locks and rollback behavior work against a live catalog.

When the approved local PostgreSQL test lane is available, use a **disposable
database only**:
1. Capture the initial schema/catalog and synthetic data baseline.
2. Apply forward migrations 020, 021 and 022 in order.
3. Verify the new columns, table, sequence, functions, triggers, indexes,
   constraints and grants/RLS state.
4. Exercise the 022 Android-row preflight with a synthetic Android row and
   confirm it aborts without partial changes.
5. Roll back in reverse order: 022, then 021, then 020. Verify the original
   platform constraint, absence of migration-owned objects, and preserved
   unrelated rows/objects.
6. Exercise lock timeout and transaction-abort behavior; compare catalog and
   data fingerprints before/after. Repeatability/idempotence is a disposable-DB
   test, not an assumption from `IF EXISTS`.
7. Save sanitized command/status evidence. Never run these drafts against
   production or a database containing user data.

This is a separate database gate. A WebUI origin Branch A (local non-Docker
service) does **not** mean PostgreSQL is available. On 2026-12-07 Docker Engine
29.6.1 and cached postgres:16-alpine were available. The loopback-only disposable
test lane passed database 1/1, fishing 5/5 and migration rollback 1/1 with zero
skips and exit 0 for each. No production database was used. Lock contention and
representative unrelated-data preservation still require additional tests.

## Environment variable inventory (names only)

Values belong in the protected deployment environment or secret store. This
inventory intentionally contains names only; do not put values, project IDs,
account IDs, URLs identifying a real project, or secret material in this file.

| Group | Names |
|---|---|
| Deploy / project | `PROJECT_ID`, `PROJECT_NUMBER`, `TOMNY_TASKS_PROJECT`, `TOMNY_TASKS_REGION`, `TOMNY_TASKS_QUEUE`, `TOMNY_DEPLOY_APPROVED_SUPABASE_URL`, `TOMNY_DEPLOY_REGISTRY_REPOSITORY`, `TOMNY_DEPLOY_PUBLISH_MODE`, `TOMNY_DEPLOY_MONTHLY_BUDGET_VND` |
| Deploy / Runtime, Worker, API | `TOMNY_RUNTIME_IMAGE`, `TOMNY_RUNTIME_UNIFIED_IMAGE`, `TOMNY_RUNTIME_IDENTITY`, `TOMNY_RUNTIME_SERVICE_ENABLED`, `TOMNY_RUNTIME_SERVICE_NAME`, `TOMNY_EVENT_WORKER_IDENTITY`, `TOMNY_EVENT_WORKER_NAME`, `TOMNY_API_IDENTITY`, `TOMNY_API_SERVICE_NAME`, `TOMNY_TASKS_INVOKER`, `TOMNY_EVENT_WORKER_ORIGIN`, `TOMNY_HEADLESS_SERVICE_ORIGIN` |
| Deploy / secret references | `TOMNY_RUNTIME_AUTH_SECRET`, `TOMNY_RUNTIME_AUTH_SECRET_VERSION`, `TOMNY_RUNTIME_MODEL_SECRET`, `TOMNY_RUNTIME_MODEL_SECRET_VERSION`, `TOMNY_API_DB_SECRET`, `TOMNY_API_DB_SECRET_VERSION`, `TOMNY_WORKER_DB_SECRET`, `TOMNY_WORKER_DB_SECRET_VERSION` |
| Deploy / WIF | `TOMNY_DEPLOY_CI_IDENTITY`, `TOMNY_DEPLOY_WIF_POOL`, `TOMNY_DEPLOY_WIF_PROVIDER`, `GITHUB_REPO`, `GITHUB_REPOSITORY_ID`, `GITHUB_OWNER_ID`, `PUBLISH_REF`, `PUBLISH_WORKFLOW` |
| Deploy / core, pilot and model | `PORT`, `TOMNY_SUPABASE_URL`, `TOMNY_SUPABASE_ANON_KEY`, `TOMNY_HUB_DATABASE_URL`, `TOMNY_CLOUD_ORIGIN`, `TOMNY_CLOUD_WORKER_ENABLED`, `TOMNY_EVENT_HEADLESS_ENABLED`, `TOMNY_EVENT_WORKER_PRIVATE`, `TOMNY_COMPUTE_ENTITLEMENTS_ENABLED`, `TOMNY_COMPUTE_TRIAL_PLAN`, `TOMNY_TEXT_REPORT_USAGE`, `TOMNY_TEXT_PILOT_ENABLED`, `TOMNY_TEXT_PILOT_ACCOUNTS`, `TOMNY_TEXT_DAILY_CALLS`, `TOMNY_TEXT_API_ORIGIN`, `TOMNY_TEXT_API_KEY`, `TOMNY_TEXT_MODEL`, `TOMNY_HEADLESS_PILOT_ENABLED`, `TOMNY_HEADLESS_PILOT_ACCOUNT`, `TOMNY_HEADLESS_AUTH_MODE`, `TOMNY_HEADLESS_SERVICE_KEY`, `TOMNY_CLOUD_ADMIN_ACCOUNTS`, `TOMNY_CLOUD_FISHING_ENABLED` |
| Deploy / Store and release | `TOMNY_STORE_ORIGIN`, `TOMNY_STORE_CHECKOUT_ORIGINS`, `TOMNY_DISTRIBUTION_ORIGIN`, `TOMNY_RELEASE_MANIFEST`, `TOMNY_RELEASE_SIGNATURE`, `TOMNY_RELEASE_PUBLIC_KEY`, `TOMNY_RELEASE_ORIGINS` |
| Deploy / optional integrations | `TOMNY_OBJECT_STORAGE_ENABLED`, `TOMNY_OBJECT_STORAGE_ENDPOINT`, `TOMNY_OBJECT_STORAGE_BUCKET`, `TOMNY_OBJECT_STORAGE_REGION`, `TOMNY_OBJECT_STORAGE_ACCESS_KEY`, `TOMNY_OBJECT_STORAGE_SECRET_KEY`, `TOMNY_OAUTH_MCP_ENABLED`, `TOMNY_OAUTH_MCP_ENCRYPTION_KEY`, `TOMNY_OAUTH_MCP_PROVIDERS`, `TOMNY_MANAGED_AUTHORITY_ENABLED`, `TOMNY_MANAGED_AUTHORITY_ORIGIN`, `TOMNY_MANAGED_AUTHORITY_SERVICE_KEY`, `TOMNY_MANAGED_CREDIT_ENABLED`, `TOMNY_MANAGED_COMPUTE_ENABLED`, `TOMNY_MANAGED_DOMAINS_ENABLED`, `TOMNY_GITHUB_CONNECTOR_ENABLED`, `TOMNY_CONNECTOR_ENCRYPTION_KEY` |
| Push | `TOMNY_PUSH_ENABLED`, `TOMNY_EVENT_PUSH_ENABLED`, `TOMNY_EXPO_PUSH_ENABLED`, `TOMNY_EXPO_PUSH_ACCESS_TOKEN`, `TOMNY_FCM_ENABLED`, `TOMNY_FCM_PROJECT`, `TOMNY_APNS_ENABLED`, `TOMNY_APNS_ENVIRONMENT`, `TOMNY_APNS_KEY_ID`, `TOMNY_APNS_PRIVATE_KEY`, `TOMNY_APNS_TEAM_ID`, `TOMNY_APNS_TOPIC` |
| Local development | `TOMNY_DEV_BROKER_PUBLIC_CALLBACK_READY`, `TOMNY_HEADLESS_BINARY_DIR`, `TOMNY_LOCAL_AGENT_CHANNEL_ENABLED`, `TOMNY_LOCAL_BROKER_DEV`, `TOMNY_OAUTH_DPAPI_LOCAL_ENABLED` |

The existing `cloud/.env.example` is a template, not a deployment manifest. Keep
secret values empty there and load all real values from the protected environment.
The WIF and deploy-renderer inputs above are operator inputs and are not evidence
that WIF or cloud resources are enabled.

## Health endpoint contract

| Service | Method and path | Expected response | Authentication / dependency |
|---|---|---|---|
| Cloud API | `GET /health` | HTTP 200, JSON `{"ok":true}` | Performs database `SELECT 1`; failure is not a healthy response |
| Cloud API worker probe | `GET /health/worker` | HTTP 200 or 503, JSON `{"configured":boolean,"online":boolean}` | Reports worker configuration and database-backed worker health |
| Event Worker | `GET /health` | HTTP 200, plain text `ok` | Lightweight process liveness response |
| Isolated Runtime | `GET /health` | With valid service Bearer: HTTP 200, JSON `{"configured":true,"busy":boolean}`; otherwise HTTP 401, JSON `{"error":"Unauthorized"}` | Private service credential required |

These contracts are grounded in `cloud/src/server.mjs`,
`cloud/src/event-worker.mjs`, `cloud/runtime/service.mjs` and their tests.
They do not prove deployed health, network reachability, TLS, IAM, or database
connectivity in a live service. Runtime health checks must use an approved
authenticated path and must not expose the service credential in shell history.

## Docker-gated PostgreSQL and runtime acceptance

Current gate (2026-12-07): Docker Engine 29.6.1 is available and
postgres:16-alpine was cached. Disposable PostgreSQL tests and rollback passed.
The Cloud API compose configuration still fails: `cloud/.env` is missing.
Do not create placeholder production credentials or pull images automatically.
Image build and live Cloud API/Worker/Runtime health remain NOT RUN until the
operator supplies approved environment configuration and required approvals.
The isolated round-A container was stopped after testing; removal was denied by
the MTUI command guard. No custom network was created or changed.

Run the following PowerShell from the repository root. It uses a disposable local
database with test-only trust authentication bound to host loopback only; it never
connects to production and never downloads an image:

```powershell
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path (Get-Location) 'cloud')

docker info
if ($LASTEXITCODE -ne 0) { throw 'Docker Engine unavailable' }

docker image inspect postgres:16-alpine *> $null
if ($LASTEXITCODE -ne 0) { throw 'postgres:16-alpine is not cached; do not pull automatically' }

$container = 'tomny-cloud-pg-test'
$existing = docker ps -a --filter "name=^/$container$" --format "{{.ID}}"
if ($existing) { throw 'Test container already exists; inspect it before proceeding' }

$started = $false
try {
  docker run -d --pull=never --name $container `
    --publish 127.0.0.1:55432:5432 `
    --env POSTGRES_USER=tomny_test `
    --env POSTGRES_HOST_AUTH_METHOD=trust `
    --env POSTGRES_DB=tomny_test postgres:16-alpine
  if ($LASTEXITCODE -ne 0) { throw 'PostgreSQL container startup failed' }
  $started = $true

  $ready = $false
  for ($i = 0; $i -lt 30; $i++) {
    docker exec $container pg_isready -U tomny_test -d tomny_test *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 2
  }
  if (-not $ready) { docker logs $container; throw 'PostgreSQL did not become ready' }

  $env:TOMNY_CLOUD_TEST_DATABASE_URL = 'postgresql://tomny_test@127.0.0.1:55432/tomny_test'
  node --test --test-reporter=spec test/database.test.mjs
  if ($LASTEXITCODE -ne 0) { throw 'database.test.mjs failed' }
    node --test --test-reporter=spec test/fishing.test.mjs
  if ($LASTEXITCODE -ne 0) { throw 'fishing.test.mjs failed' }
  node --test --test-reporter=spec test/migration-rollback-postgres.test.mjs
  if ($LASTEXITCODE -ne 0) { throw 'migration rollback rehearsal failed' }
}
finally {
  Remove-Item Env:TOMNY_CLOUD_TEST_DATABASE_URL -ErrorAction SilentlyContinue
  if ($started) { docker rm -f $container }
}
```

The tests create uniquely named schemas and drop only those schemas in their
cleanup blocks. Inspect the test container and logs if startup fails; do not
delete any other container or volume. A successful local PostgreSQL run still
does not substitute for a separately approved production migration rehearsal.

## WebUI 502 origin decision tree — branches A/B/C

**Current state (2026-12-07): CONTRACT NOT MET — BRANCH A CONFIRMED.**
The owner confirmed the WebUI ingress Service target is
`http://127.0.0.1:25809` (Desktop dev WebUI, not Cloud API).
The WebUI routing fix forwards /health and /v1/* to loopback Cloud API port 8080
before SPA fallback, preserving the caller's Bearer and SSE while excluding
Desktop cookies and internal authority headers. GET /login serves the SPA;
POST /login still reaches Desktop auth. Only the managed WebUI dev service was
reloaded using `node scripts/dev/index.cjs restart webui`; Electron Gateway
was not restarted. No tunnel, DNS or ingress was changed.

Public and local probes now return HTML 200 for /, /app, /chat and /login.
The three Cloud API probes return JSON 503 CLOUD_API_UNAVAILABLE because
8080 is not listening and compose reports missing cloud/.env. This is a safe
failure, not a healthy Cloud contract. The WebUI routing unit suite passed 16/16.
The owner must provide protected Cloud API configuration before full acceptance.
Required configuration names include TOMNY_SUPABASE_URL,
TOMNY_SUPABASE_ANON_KEY, TOMNY_HUB_DATABASE_URL and TOMNY_CLOUD_ORIGIN.
No values or real credentials are recorded here.

Before choosing a branch, record from Cloudflare Dashboard (values only; never
send tunnel tokens or credentials):
- Tunnel name/ID and connector status.
- Exact public-hostname/ingress row for `webui.omni-mcp.xyz`, including path
  match and the complete Service target (scheme, host and port).
- Whether a later catch-all rule can shadow this hostname.
- DNS record type/target and proxy state for the hostname.
- Whether the route is a local process, Docker/Compose service or remote service.

Do not continue until the hostname route and origin target are unambiguous.

### Branch A — local non-Docker origin

Choose A only when the Dashboard route explicitly targets `localhost` or
`127.0.0.1` on a known port and the corresponding service is identified.

1. Check the exact target port, listener PID, executable, parent process, service
   command and recent service/cloudflared logs.
2. Match the PID and command to the Cloud service manifest/script. Do not treat
   Vite, Electron, a mock server or an unrelated development port as production
   origin.
3. If the identified service is stopped and can be started with its documented
   local Node/pnpm command, Windows service or scheduled task (no Docker), start
   only that service. Record the exact command and process/PID.
4. Probe the exact origin locally: `GET /health` and
   `GET /v1/client-config`. Validate response status, content type and schema;
   `/v1/workspace/records` without authentication must remain protected (401).
5. Run `node cloud/tools/web-public-monitor.mjs https://webui.omni-mcp.xyz`,
   `node --test test/web-public-origin.test.mjs` and
   `node --test test/web-entrypoints.test.mjs` from `cloud/`. Record every URL
   and suite result. Stop if the origin returns 5xx or its identity is uncertain.

### Branch B — Docker/Compose origin

Choose B only when the Dashboard Service target is explicitly mapped to a
Docker/Compose service or container.

1. Read the compose file and resolve the exact service, internal port, published
   host port, healthcheck and environment/secret references.
2. Check Docker Engine and the exact container/service status. Do not start
   Docker, pull an image, build, recreate, remove a container or touch a volume
   without explicit owner approval.
3. If Docker Engine is unavailable, stop and record the exact Docker error as a
   wait point. Do not substitute a local Node/Vite process.
4. If Engine is available and the owner approves a local-only recovery, inspect
   only the identified service's logs and health. Never run a production deploy.
5. Verify the container-local health and `/v1/client-config`, then repeat the
   seven public WebUI URL checks and the two Web origin/entrypoint suites.

### Branch C — remote origin, ingress mismatch or upstream 5xx

Choose C when the Dashboard target is a remote service (for example Cloud Run),
or when the target does not match the service expected by the deployment files.

1. Compare the Dashboard ingress row with the approved origin manifest and the
   service's actual region/name/port. Read-only Cloud Run inspection requires the
   exact approved project and region; do not guess a project from source fixtures.
2. If ingress is mismatched, report the exact current row and a proposed
   old-target → expected-target change. Stop for explicit approval. Do not edit
   tunnel, DNS or ingress in this checklist.
3. If ingress matches but the upstream returns 5xx, capture the service's recent
   sanitized logs, exception/stack and health response. Only fix a Cloud code
   defect when the cause is evidenced and a unit test covers the fix.
4. Any production deployment, Cloud resource mutation, Billing or credential
   change is a separate approval gate. A code commit or green unit suite does not
   authorize deployment.
5. After an approved change, repeat local/remote health checks, all seven WebUI
   URLs, the public monitor, Web origin and entrypoint suites. Compare before and
   after HTTP status for each URL.

### Required WebUI evidence table

| Evidence | Expected |
|---|---|
| `/`, `/app`, `/chat`, `/login` | HTTP 200 and valid app shell |
| `/v1/client-config` | HTTP 200 with valid public JSON config, or JSON 401 if authentication is required; never HTML |
| `/health` | HTTP 200 with the service's documented health schema |
| `/v1/workspace/records` unauthenticated | HTTP 401; never public data |
| `web-public-monitor` | All seven WebUI URL checks pass; report public-site redirects separately |
| `web-public-origin.test.mjs` | All tests pass |
| `web-entrypoints.test.mjs` | All tests pass |

## OAuth application registration and DPAPI

The provider registration, redirect URI, minimum scopes, DPAPI entry aliases,
Cloud secret boundary and real acceptance steps are documented in
`cloud/tools/OAUTH-APP-REGISTRATION-CHECKLIST.md`. This is preparation only:
no app registrations, provider secrets, DPAPI entries or Cloud secrets are
created by this checklist. Outlook, Dropbox and Notion use the pinned D-067
callback; Discord and Trello use the current Cloud origin callback; Telegram is
BotFather token authentication and has no OAuth redirect.

## TEST THẬT — deferred to final comprehensive acceptance

This development round is limited to code and unit tests. Do not run Docker,
Compose, Cloud API, public URL probes, PostgreSQL integration tests or live
migration/rollback. Mocked-upstream routing and static configuration checks
are unit evidence only and do not complete the live acceptance gates.

| Button | TEST THẬT work reserved for the final comprehensive pass | Required evidence |
|---|---|---|
| 230 | Recheck the local WebUI health/login smoke and measure all seven public WebUI URLs | GET `http://127.0.0.1:25809/health` and `/login`; public status and Content-Type for `/`, `/app`, `/chat`, `/login`, `/v1/client-config`, `/health`, and unauthenticated `/v1/workspace/records` |
| 231 | Docker Engine, image/build, Compose Cloud API and origin integration | Engine state; image build result; approved local Compose config; Cloud API GET `/health` returns JSON; WebUI proxy reaches the real Cloud API; no production deployment |
| 232 | Disposable PostgreSQL database, fishing and rollback rehearsal | `database.test.mjs`, `fishing.test.mjs`, and `migration-rollback-postgres.test.mjs`; apply 020→021→022, test Android guard, rollback 022→021→020, compare the pre-020 catalog, and clean up only the disposable test container/schema |

The current WebUI process is a development origin. The last local smoke recorded
`GET /login` = 200 HTML and `GET /health` = 503 JSON `CLOUD_API_UNAVAILABLE`.
That confirms safe proxy failure when Cloud API is absent; it is not a healthy
Cloud API acceptance. No public measurement or Docker/PostgreSQL execution is
performed in this code/unit round.

