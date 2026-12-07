# Tomny Cloud — Muse handoff, historical draft

> Superseded for the Cloud chat pilot by `EVENT-PILOT.md`. Do not deploy the polling worker or fixed VPS from this historical design. Billing remains deferred.

No provider resources are created by this document or the build-only workflow.
Review the repository diff before any push. The repository is public: never include .env, credentials, local logs, release keys, account data or private source. The manual Linux build workflow has no Google credentials, no deploy and no registry publication.

## Architecture
Desktop native account bridge -> independent HTTPS Tomny Cloud API (Supabase session verified) -> PostgreSQL hub_cloud_jobs -> independent always-running queue worker -> private authenticated Cloud Run HTTP service -> one text-only CLI turn -> worker persists result in PostgreSQL.
Desktop can close after a queued receipt; it is not the worker. No actual VPS, database or worker deployment is inferred from configuration. Worker hosting and DB must be established before end-to-end testing.
The runtime gets no DB credentials or local files. Only one allowlisted user and explicitly submitted text. Tool use, persistent files, full Harness execution and Credit billing are disabled. No retry on uncertain provider outcomes.

## Project and authority
Prefer a dedicated Runtime project, separate from the OAuth Connector project. Project ID must be confirmed by Muse/user; do not select or create it automatically. Region asia-southeast1. Request-based billing, min 0, max 1 instance per revision, concurrency 1, 2 vCPU/2 GiB, 180s HTTP timeout. No VPC connector, no NAT. Verify service-level max instances and budget. Budget alerts are not a spending cap.
Enable run.googleapis.com, artifactregistry.googleapis.com, secretmanager.googleapis.com; cloudbuild.googleapis.com only if using Cloud Build (not needed for this GitHub Actions build). For later GitHub OIDC/WIF publishing: iam.googleapis.com, iamcredentials.googleapis.com, sts.googleapis.com as required. Bind numeric repository/owner identity and approved branch/workflow, never a broad GitHub principal.
Separate identities: runtime service account (Secret Accessor on only two secrets); worker invoker (Run Invoker on the exact service); optional registry publisher (Artifact Registry Writer on exact repository); deployment operator (narrow Run deploy permissions and actAs on runtime SA). No public invoker, no downloadable service-account key. External worker needs independently verified ambient identity or WIF; GitHub's identity is only for CI, not the running worker. Do not assume ADC on a VPS supports ID token generation. Test before enabling.

## Build only
After user review/approval of exact changes, commit/push an approved ref. Dispatch cloud-runtime-linux.yml on that ref. The workflow builds pinned Core/CLI on Linux, runs actual binary smoke against local mock, stages manifests and builds an image, tests the same container with network disabled and 2 GiB memory, tests the authenticated health endpoint and invalid request. Exports a short-retention image artifact and SHA256SUMS. No registry credentials required. CI not executed merely by creating this file.

## Reviewed deploy commands (not executed)
Run only after project/Billing, API, repository, budget, IAM, secret versions and specific deployment are approved. Verify the Actions run belongs to the approved commit; verify downloaded SHA256SUMS. On a trusted Linux builder with Docker, not the disk-constrained Desktop:
```sh
sha256sum -c SHA256SUMS
docker load -i tomny-headless-linux-amd64.tar.gz
# PROJECT_ID, REGION, REPOSITORY and IMAGE_TAG must be explicitly approved.
gcloud auth configure-docker "${REGION}-docker.pkg.dev"
docker tag tomny-headless:ci "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/headless:${IMAGE_TAG}"
docker push "${REGION}-docker.pkg.dev/${PROJECT_ID}/${REPOSITORY}/headless:${IMAGE_TAG}"
# Resolve and verify the exact registry digest. Use @sha256:... for TOMNY_RUNTIME_IMAGE.
node cloud/runtime/cloud-run-config.mjs > runtime-manifest.json
gcloud run services replace runtime-manifest.json --project="$PROJECT_ID" --region="$REGION"
```
Do not run these commands with unset variables. Do not use a mutable tag in the deployment manifest. No secret values in the manifest or chat.
Runtime service config: TOMNY_RUNTIME_SERVICE_NAME, TOMNY_RUNTIME_IMAGE, TOMNY_RUNTIME_IDENTITY, TOMNY_RUNTIME_AUTH_SECRET, TOMNY_RUNTIME_AUTH_SECRET_VERSION, TOMNY_RUNTIME_MODEL_SECRET, TOMNY_RUNTIME_MODEL_SECRET_VERSION, TOMNY_TEXT_API_ORIGIN, TOMNY_TEXT_MODEL.
Injected runtime environment: PORT (8090 by manifest), TOMNY_HEADLESS_BINARY_DIR (image), TOMNY_RUNTIME_SERVICE_ENABLED, TOMNY_HEADLESS_SERVICE_KEY (secret), TOMNY_TEXT_API_KEY (secret), TOMNY_TEXT_API_ORIGIN, TOMNY_TEXT_MODEL.
Worker/API: TOMNY_HUB_DATABASE_URL, TOMNY_SUPABASE_URL, TOMNY_SUPABASE_ANON_KEY, TOMNY_CLOUD_ORIGIN, TOMNY_CLOUD_WORKER_ENABLED, TOMNY_TEXT_PILOT_ENABLED, TOMNY_TEXT_PILOT_ACCOUNTS, TOMNY_TEXT_DAILY_CALLS, TOMNY_TEXT_API_ORIGIN, TOMNY_TEXT_API_KEY, TOMNY_TEXT_MODEL, TOMNY_HEADLESS_PILOT_ENABLED, TOMNY_HEADLESS_PILOT_ACCOUNT, TOMNY_HEADLESS_AUTH_MODE=cloud-run, TOMNY_HEADLESS_SERVICE_ORIGIN, TOMNY_HEADLESS_SERVICE_KEY. GOOGLE_APPLICATION_CREDENTIALS only for approved ambient federation configuration, never a service-account key.
Desktop build: TOMNY_CLOUD_SERVICE_ORIGIN. Official HTTPS origin only.
Keep pilot flags disabled until actual private service health, invoker authorization, worker health, DB migration/role, exact account consent and model budget are verified. Authenticated GET /health, POST /v1/run. Worker sends separate IAM ID token and application service key. Validate anonymous rejection, real single-account text job, Desktop closed during processing, reopen and read result, cleanup, and billing. Never enable Fargate or public general-agent execution in this pilot.
