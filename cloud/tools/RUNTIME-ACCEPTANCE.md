# Cloud Runtime acceptance gates — offline and deployment day

No Billing, card entry, provider calls, registry publication, or real deployment
is authorized by this runbook. Do not use another Supabase project. Keep the
real configuration and evidence outside Git. Use aliases in shared reports.

## Before Billing

1. Run the manifest checker and the IAM/WIF/cost checker with synthetic fixtures.
2. Run the Cloud unit suite without any production database URL. To include the
   two PostgreSQL integration cases, use a disposable local PostgreSQL instance
   and an explicitly set test-only connection URL; never reuse a production URI.
3. Run the Windows Core/CLI smoke with its built-in loopback mock model. Confirm
   Core healthy, real CLI turn, one model call, zero denied tools. This is not a
   real cloud-provider test.
4. Inspect the current Desktop lifecycle using the existing local
   desktop-off-lifecycle Inspect action with the sole Gateway listener PID.
   If the current dev process lacks a fresh test opt-in receipt, stop here.
   Use the supported app-control path to Quit and relaunch with the test flag
   enabled when available. Do not create a separate Gateway, fake receipts,
   force-kill, or bypass app consent. Do not shut down Desktop while another
   development agent is using it without coordination.
5. Once preflight and exclusive test window are confirmed, run the independent
   desktop-off-console harness in Auto mode. The existing local harness uses
   isolated synthetic accounts/schema and a mock model/queue; review its target
   and cleanup safeguards privately before use. This is not a substitute for
   live Cloud Run acceptance. Preserve the final END line, exit code and log
   outside the repo. Failure to reconnect MCP is a separate failed gate.

## Deployment day (only after explicit approval)

A. Verify the dedicated Runtime project, trial eligibility, billing approval,
approved budget/currency and effective IAM. Verify Singapore DB region,
migration/grants, permitted pilot owner/plan, actual model availability and
approved public API access boundary. Confirm four secret refs and versions
privately. If WIF is selected, verify its pool contains only the reviewed
provider, numeric repo/owner claims, exact branch/workflow/manual event,
audience, publisher identity, pinned actions and repository-level writer.
The publishing workflow is a separate review gate; do not assume it exists.

B. Recover the exact reviewed green CI artifact, verify archive checksum and
image provenance, and publish to the approved Singapore registry only after
approval. Resolve its immutable registry digest. Review resource inventory and
cleanup policy in dry-run mode before deleting anything. Keep current/rollback
revisions protected. Confirm queue limits and no scheduler, NAT, polling worker,
warm instance or broad secret grants.

C. Deploy sequentially: Runtime, Worker, API. Review manifest and effective IAM
before each service. Runtime and Worker remain private. Use the actual Runtime
origin for Worker and actual Worker origin for API. All services must have min=0,
max=1, request CPU and no startup CPU boost. Run final offline manifest check
against the actual three reviewed manifests. Then verify health, approved caller
and anonymous denial, and check effective policies after deployment. Public
app API exposure requires separate explicit approval and JWT verification.

## Real Desktop-off / Cloud job acceptance

Use a dedicated approved account and one short, harmless text-only prompt,
no personal data or tools. Record UTC timestamps and opaque evidence aliases;
do not record access tokens, project IDs, account UUIDs or prompt content.

| Gate | Required observation |
|---|---|
| Acknowledgement | Desktop submits Cloud (not Local) once, gets HTTP 202, stores the request identity. Duplicate submit with same identity resolves to same job. |
| Shutdown | Independent runner survives normal Quit; original app process and embedded Gateway listener absent. No standalone Gateway. |
| Execution | Actual Cloud Tasks delivery and actual Runtime/Worker logs show work started/completed while Desktop is absent. A 202 alone or job completion after reopen is not sufficient. |
| Off interval | Keep app and Gateway absent for at least 600 seconds; check independently during interval. Abort if app relaunches early. |
| Idempotency | Exactly one Runtime/provider execution; redelivery/duplicate request cannot increase model usage or quota charge. Verify one durable receipt and one settlement using restricted observations. |
| Reopen | Relaunch through supported app mechanism; verify new Desktop process, Gateway and authenticated MCP reconnect. Retrieve the same completed result in the actual Desktop UI, no extra charge. |
| Isolation | Other authorized test account cannot read pilot result; unauthenticated API/worker/runtime requests denied according to policy. |
| Recovery | Test separate bounded queued cancellation and uncertain-outcome handling only within approved call budget; never repeat an uncertain paid model call automatically. |
| Idle | After approved work, observe services scale to zero without periodic pings; no unexpected persistent resources. |

If the real provider or Cloud Run fails, record failed gate and stop. Do not
label mock or offline tests as real acceptance. Clean up only test data by its
explicit scope; do not modify other users or migrated data.

## Cost evidence

Record the observed number of API requests and queue attempts (including expiry
event), runtime/worker billed duration, CPU/RAM allocations, reported input and
output tokens, registry storage, logging, secrets, data transfer and the
provider's usage/invoice evidence when available. Missing usage is unknown, not
zero; require operator review before further paid execution. Compare measured
cost with the approved rate-card scenario and budget alerts (50/90/100 percent).
Use the billing account's actual currency and approved exchange rate if needed.
Budget alerts and min-0 are not hard spending caps. Provider reporting may lag;
mark final billed cost pending until reconciled. Do not claim a final cost from
mock timing, token estimates or promotional credit.

## Final report

For each gate record PASS / FAIL / NOT RUN, evidence source, test mode
(local fixture vs live), timestamp and failure reason. Record commit/artifact
provenance, cleanup and final exit status. Do not put private evidence files in Git.
