# Cloud API contract: reminders, cancellation, live updates and downloads (020/021)

No deployment or production migration is authorized here.

## Mobile / Web recurring reminder creation

POST /v1/schedules accepts message, intervalMinutes, nextAt and optional requestId.
New clients MUST create one UUID per user-confirmed creation, persist the complete
payload before submitting, and retry the identical requestId and payload if the
response is lost. Do not generate a new ID on network retry or double-click.
201 means created; 200 means the same owner-scoped schedule already exists;
409 means conflicting payload, deleted schedule, or limit. Do not retry a 409
with a fresh ID automatically. Older clients without requestId still work but
cannot deduplicate a retried creation. A deleted keyed schedule cannot be restored
by a late retry. Deleted reminders retain only a scrubbed tombstone; at most 20
non-deleted schedules and 1000 total schedule records per owner.

The worker uses a deterministic per-schedule/due-time job request identity,
a unique owner/request constraint, and one transaction for notification and
advancing the schedule. Missed intervals coalesce; duplicate delivery does not
send another notice. Expo push delivery retains its existing notification/device
deduplication. This does not enable recurring jobs or push in the zero-idle
headless-only pilot; those still require the separately configured worker.

## Web / Desktop running Cloud jobs

POST /v1/cloud-jobs/{jobId}/cancel:
- queued: 200, {ok:true,state:"cancelled"}; never starts provider work.
- running: 202, {ok:true,state:"cancel_requested"}; durable intent, repeatable.
- already cancelled: 200, same result.
- completed / failed / uncertain: 409; other owner / unknown: 404.

GET job/list returns state "cancel_requested" while the DB job is still running
with a cancellation intent, plus cancelRequested boolean. Treat this as active
for refresh and quota, disable duplicate stop buttons. Only the final server
state is authoritative. Do not immediately remove the task from history.

The worker checks intent during active execution only and aborts its transport;
the Runtime already observes response closure. Finalization serializes with
cancel and discards the user-facing result when cancel wins. A measured
completion still settles elapsed usage; an interrupted/unknown provider outcome
charges the existing reserved hold conservatively. No automatic paid replay.
Watchdog recovery may report uncertain, not a false guarantee of provider stop.
Cancellation cannot guarantee external provider stopped processing or refund
provider usage. Live serverless disconnect behavior remains an acceptance gate.

## Web live job snapshots (SSE v1)

GET /v1/headless/jobs/{conversationId}/events with Authorization: Bearer and
Accept: text/event-stream. Optional Last-Event-ID is a decimal cursor (up to
15 digits). Each event has a numeric id, event: job, and JSON data containing
conversationId, jobId, state and optional partialResult (cumulative text, not
a delta). Runtime forwards actual assistant content during generation using
an authenticated internal NDJSON stream; reasoning/tool fields are not forwarded.
Worker persists cumulative text at most four times per second; SSE may coalesce
multiple tokens between reads, and final receipt is authoritative. New snapshots receive
a durable sequence in the DB; duplicate or older snapshots are skipped.
Intermediate states may coalesce; GET job history is authoritative.
No account or access token in URLs. Each query scopes owner and conversation.
Only one open stream per owner and two per instance; 25-second connections,
1.5-second active-client-only DB checks and heartbeats at roughly 7.5 seconds.
Web reconnects with the last received ID; normal polling remains a fallback.
No idle watcher or always-on service. After deployment verify disconnect,
reauthentication, proxy flush and real DB commit ordering.

## Mobile download resume

GET /v1/workspace/objects/{id} or /v1/workspace/files/{id} with Authorization.
Use Range: bytes=<saved-length>- and If-Range: "<metadata SHA-256>".
206 contains Content-Range and exact Content-Length; append only if offset,
total size and ETag match metadata. 200 means replace partial bytes; 416
contains Content-Range: bytes */<size>. Multiple/malformed ranges are rejected.
Verify full final SHA-256 and size before export; keep partial bytes private.
Server verifies the complete stored object before slicing (16 MiB object cap);
this saves client transfer bandwidth, not object-store upstream reads.
Neither endpoint permits another owner's file access.

## Web Local Agent permission history

GET /v1/local-agent/permission-history returns {items:[{id,device_id,name,
created_at,expires_at,revoked_at,device_revoked_at}]}, maximum 100 channel
lifecycles, including revoked devices. Client derives grant/revoke/expiry
events from actual timestamps; no credentials, session ID or audit payload.
503 means feature disabled, not empty history; 401 means sign in again.

## Mobile push (Android and iOS)

Enroll a device using POST /v1/agent-connect/devices with platform android or
ios. POST /v1/push/devices/{deviceId} requires the owned active mobile device,
confirm:true, token, and optional provider (expo default, fcm Android, apns iOS).
Expo Android uses channel tomny-cloud. Identical registration is idempotent.
Notifications contain only generic title/body; no job or account payload.
Delivery is claimed once per notification/device before contacting a provider;
uncertain deliveries are not automatically repeated. "submitted" is not a
device delivery receipt.

Default disabled. Set TOMNY_PUSH_ENABLED=true and, for event-only job notices,
TOMNY_EVENT_PUSH_ENABLED=true on API and worker. Enable Expo on the API with
TOMNY_EXPO_PUSH_ENABLED=true; supply TOMNY_EXPO_PUSH_ACCESS_TOKEN only to the
sending worker. FCM: TOMNY_FCM_ENABLED=true, TOMNY_FCM_PROJECT from approved
environment; worker uses scoped Google ADC with FCM send permission. APNs:
TOMNY_APNS_ENABLED=true; worker receives TOMNY_APNS_TEAM_ID, TOMNY_APNS_KEY_ID,
TOMNY_APNS_TOPIC, TOMNY_APNS_ENVIRONMENT (sandbox/production),
TOMNY_APNS_PRIVATE_KEY from secret storage. Never commit values. The API
registration-only config does not need the APNs signing key or Expo token.
Do not add credentials or optional provider grants to the default pilot deploy
manifest. Separate approval, least-privilege provider access and actual device
delivery acceptance are required. Event worker dispatches up to ten opted-in
devices for that job only; no permanent notification worker is introduced.

## Release sequence

Apply migration 020 to the dedicated target schema using the migration owner
before starting new API/worker. For an existing pilot, call the exported
installCancellationPolicy from pilot-role-policy.mjs in that same reviewed
transaction with the approved schema and distinct API/worker role identifiers
loaded outside Git; do not rerun the whole role provisioning script.
API receives SELECT and INSERT(job_id,owner_id) on the intent table only;
worker receives SELECT only. Existing job-state and quota privileges are not
expanded. Pilot owner scope and running headless event job eligibility apply.
Then apply 021 and installJobStreamPolicy in the same reviewed transaction; grant only sequence USAGE and trigger EXECUTE to the existing distinct roles. Do not expose direct stream sequence updates. Apply 022 and installPartialStreamPolicy in the same reviewed transaction. Optional installMobilePushPolicy is separate and requires approval; it is never part of default pilot provisioning. Migrations have not been applied to production in this development turn.
