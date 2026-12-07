# Desktop-4 — Pre-Fix scope and implementation plan

Date: 2026-12-07
Status: planning/report only. No Fix code, device connection, deployment, billing, or secret changes are included in this workstream.

## 1. Product definition

**Fix** is a Hub Cloud agent workflow that helps a user diagnose and repair their own phone through backend and operating-system capabilities that the device explicitly permits. Hub Cloud orchestrates the plan; it does not gain root, passcode, activation-lock, or unrestricted system access.

Initial product focus should be Android, where supported device-management and debugging paths offer a wider, still permission-bound action set. iOS should begin as a constrained diagnostic and guided-repair experience because of Apple's sandbox and operating-system restrictions.

## 2. Scope by platform

### Android — staged support

1. **Read-only diagnosis:** device model/OS version, storage, battery and connectivity status where APIs permit, app versions, user-selected logs, and the reported symptom.
2. **Safe repair:** guide or execute allowlisted, reversible actions through an authenticated companion/approved OS API. Examples: restart an app-owned service, clear an app cache (never app data by default), refresh an app session, or re-check network connectivity.
3. **Advanced repair:** only through an explicitly authorized device session and supported OEM/ADB/enterprise interfaces. Firmware update, data reset, recovery, or other destructive actions require a fresh user confirmation and a verified backup plan.
4. **Recovery guidance:** provide official OEM recovery steps when the requested operation is not exposed to the agent.

### iOS — constrained support

- Read-only diagnostics and guided instructions using app-owned state and public/approved APIs.
- No arbitrary system-setting changes, process control, filesystem access, firmware flashing, or remote OS repair outside Apple's supported interfaces.
- MDM/enterprise actions are only in scope when the organization has legitimately enrolled the device and the relevant Apple management API explicitly permits the action.
- Do not promise Android-equivalent repair capability on iOS.

## 3. Proposed architecture

1. **Hub Cloud planner:** converts the user's symptom into a bounded diagnostic/repair plan and explains each proposed action.
2. **Authenticated device session:** binds the task to the enrolled device and the signed-in user. Device-registration credentials remain separate from repair-execution credentials.
3. **Mobile companion / approved OS bridge:** performs only the operations exposed by the platform and the user's current grants.
4. **Capability and consent gate:** allowlists each operation, checks device/session identity, permission, expiry, and request ID before execution.
5. **Action ledger:** records requested action, consent, result, timestamps, and rollback/compensation information. Idempotency prevents a retried request from executing twice.

The Cloud agent must not infer consent from device registration. Sensitive or destructive operations require explicit per-action approval. Revocation must stop queued work and prevent further device actions.

## 4. Security and safety boundaries

Out of scope:
- Bypassing Android FRP, iCloud Activation Lock, Find My, passcodes, screen locks, MDM controls, carrier locks, or account authentication.
- Rooting, jailbreaking, exploiting vulnerabilities, disabling security controls, or extracting credentials.
- Accessing another person's device/data without authorization.
- Remote wipe, factory reset, firmware flashing, or deletion of user data without explicit confirmation and a backup/recovery check.

Required safeguards:
- Least-privilege capabilities and short-lived task credentials.
- Separate device enrollment from action authorization.
- Request-ID deduplication, expiry checks, revocation, and an auditable action history.
- Preflight checks before each action; clear user-visible explanation of impact.
- Confirmation and backup checks for destructive actions.
- Fail closed when the OS, device bridge, or permission state cannot be verified.

## 5. Delivery plan

| Stage | Deliverable | Acceptance evidence |
|---|---|---|
| P0 — capability inventory | Android/iOS API and OEM capability matrix | Each action mapped to OS permission, API, reversibility, and supported versions |
| P1 — read-only Android | Device enrollment, diagnostics, logs selected by user | Authorized-device tests; no mutation calls |
| P2 — safe Android repair | Small allowlisted reversible actions | Consent, revocation, timeout, retry/idempotency and audit tests |
| P3 — advanced Android | OEM/ADB/enterprise integrations, only where supported | Explicit authorization, backup preflight, rollback/recovery evidence |
| P4 — iOS guided mode | Diagnostics and official guided steps | Tests prove no unsupported system-level action is attempted |

## 6. Open decisions before implementation

- Which Android device families and OS versions are supported first?
- Which companion/device bridge is approved for the first release?
- Which actions are safe, reversible, and exposed through public/OEM APIs?
- What is the enrollment and revocation UX?
- Which enterprise/MDM capabilities, if any, are in the initial scope?

This document records scope and a proposed plan only. It does not claim that Fix has been implemented or that a phone has been repaired.
