# Local Key Vault design (second-password vault)

**Status:** TARGET. Design only, no code. Reviewed against repository state at `main` revision `d5b3c5308` on 2026-10-16.
**Scope:** the owner's own keys and secrets (publisher signing keys, API keys, tokens) stored in a local encrypted database, opened only inside the app with a second password (mật khẩu cấp 2), with recovery and an email-code reset.
**Related canonical docs:** [Trust and user understanding](../core/trust-and-understanding.md) (Secret boundary; Secret vault section), [Store commerce](store-commerce.md) (account session, finding F1), [Packages](packages.md) (signing trust anchors and revocation), [Testing and release](../engineering/testing-and-release.md).

## 0. Decisions

1. **Local only.** Vault contents, ciphertext, keys, recovery codes and passwords never leave the device. The cloud stores only hashed one-time codes and hashed single-use reset grants. It never holds vault data.
2. **Second password (mật khẩu cấp 2)** derives a key-encryption key with scrypt. A random data-encryption key (DEK) wraps every item.
3. **Email code cannot decrypt anything.** It authorizes one action: wipe the vault and create a new one. Viewing old secrets after a forgotten password requires the **recovery code**, shown once at setup. If the password and the recovery code are both lost, the data is unrecoverable by design. The UI must say so at setup.
4. **Platform Store signing keys (`tomni-store-*`) never enter the vault, the app, or the repository** (section 12).
5. **Electron safeStorage is a device layer, not a substitute for the second password.** It is fail-closed: with no OS protection, the vault refuses to create or open.

## 1. Current-state evidence

| Area | Evidence (path) | Decision for this design |
| --- | --- | --- |
| Agent-usable secret vault | `packages/desktop/src/process/agentRuntime/secretVault.ts`: AES-256-GCM through a codec, atomic 0600 file repository, serialized mutations, scope-checked `resolve` | Reuse the atomic-write and mutation-queue pattern. Do not reuse the storage: its values are resolvable by agent capabilities by design. The key vault stays separate and owner-only. |
| Secret IPC | `process/resources/sessionSecrets/sessionSecretsBridge.ts`: strict zod schemas, `verifySender`, native confirm for remove and reveal, content-free audit, stable error codes | Reuse as the IPC template (section 10). |
| Account-session vault | `process/services/security/accountSession/accountSessionVault.ts`: safeStorage only, no base64 fallback, fails closed | Reuse as the device-layer template (section 4.1). |
| Local key store | `process/integrations/connections/wiring/localKeys.ts`: keychain-or-plain-file fallback | Do not reuse for the vault. A plain-file fallback is not acceptable here. |
| Redaction | `process/agentRuntime/agentMesh/security/secretFirewall.ts` (`redactSecretText`, `redactSensitiveText`) | Vault values must never reach logs or model text. Redaction is a second line, not the control. |
| Renderer session | `renderer/services/supabaseAuth.ts` stores access and refresh tokens in `localStorage` (`tomni_supabase_session`). Main already holds the account session (`process/services/security/accountSession/`; `supabaseSessionAdmission.ts` validates the token in Main). | **Conflict** with store-commerce section 1 (finding F1, not started). The email-code path uses only the Main-held session, so F1 does not block it, and the renderer never supplies a token (section 5). |
| Auth model | `supabaseAuth.ts`: Supabase password sign-in, `/auth/v1/recover`, `/auth/v1/verify` | **Doc conflict:** `store-commerce.md` section 1 specifies OIDC Authorization Code + PKCE. This design does not resolve it. Report to the owner. |
| Backend | `packages/store-api`: Node `http` service on Cloud Run with `pg`, migrations `001` to `024` in order, `bun test`. Authenticates `Bearer` tokens with `verifySupabaseJwt` (`src/auth.ts`, used in `src/index.ts`). It has no mail sender and no general rate limiter. A second migration folder, `database/migrations/`, has one file whose target database is unconfirmed. | The email-code routes are new routes in `store-api` plus migration `025`. They need a mail sender (Q2) and a rate-limit table (section 5). The backend location is Q1, with a default. |
| First-party signing | `scripts/package-apps/signing.ts`: production key read from `TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH`; dev key under `%LOCALAPPDATA%\Tomni\StoreSigning\development`. `packages/desktop/src/common/packages/catalog.ts`: public anchors only (`tomni-store-2026-01`, `tomni-store-2026-02`) | Matches the custody rule in section 12. Keep. |
| Repository key scan | Three PEM marker hits, none production key material: `packages/shared-scripts/src/release-provenance.js` (marker check), `tests/unit/agentRuntime/secretFirewall.test.ts` (redaction fixture), `tests/unit/billing/managedUsageAuthority.test.ts` (Ed25519 test key; matches no first-party anchor, checked by fingerprint) | Allowlist these in the guard (T11). |
| Legacy weak pattern | `packages/package-apps/ide/src/process/data/db/dbWiring.ts` falls back to base64 when safeStorage is unavailable | Forbidden by `trust-and-understanding.md` ("Reversible Base64 is not encryption"). Do not copy. Separate finding (Q16). |
| Dependencies | Root `package.json`: `better-sqlite3` ^12.4.1, `zod` ^3.25.76, `electron` ^37.10.3. No argon2 or libsodium package. | Use `node:crypto` (scrypt, AES-256-GCM, HKDF) and existing better-sqlite3. No new dependency for v1. |

Existing rules that carry over: secret values stay in Main; reveal needs native approval and hides after 30 seconds (`trust-and-understanding.md`, "Secret vault" section); strict IPC with sender validation (AGENTS.md section 4 and 6).

## 2. Goals and non-goals

**Goals:** owner-only storage of keys and tokens on this device; a second-password gate on every read; recovery without cloud escrow; a server-side, rate-limited email code; lockout and auto-lock; no values in logs, audit or model context; clipboard exposure bounded in time.

**Non-goals (v1):** cloud or multi-device sync; any path by which agents, packages or the renderer's general state read vault values; protection against malware running as the same OS user while the vault is unlocked; browser autofill or web-login password management; replacing account login.

## 3. Threat model

| Threat | Mitigation | Residual risk |
| --- | --- | --- |
| Copy of the vault file (disk backup, sync folder) | Password-wrapped DEK is additionally sealed by the OS (DPAPI, Keychain, libsecret); scrypt cost; 128-bit recovery code | Copy of the file plus the user's OS profile, then offline guessing of a weak password. Mitigated by the minimum password length. |
| Other OS user on the same PC | Per-user safeStorage; file mode 0600 where POSIX | None beyond the OS boundary |
| Same-user malware while locked | No DEK in memory while locked; password still required | A keylogger captures the password at entry |
| Same-user malware while unlocked | Short auto-lock; per-reveal password for signing keys; no copy of signing private material | Accepted. Malware with memory access during an unlock window can read values. |
| Account session hijacked (Supabase login) | Email code is sent to the account's email address, which the client cannot choose | An attacker with session and inbox can wipe the vault (denial of service) but cannot read it. Mitigated by a 15-minute cooling-off period and notification emails (section 5). |
| Compromised backend database | Stores only HMAC of codes and hashed grants; no vault material; pepper kept in a server secret store | Pepper compromise would allow forging codes. Rotate the pepper on suspicion. |
| OTP brute force | 6 digits; 5 attempts per code; 10-minute expiry; 60-second cooldown; hourly and daily caps | Per code, at most 5 guesses: success probability 5 in 1,000,000 |
| Online password guessing | Lockout ladder (section 6) | UX brake only; see section 6 |
| Phishing for the email code | Email contains the code only, no link; codes are entered in native app UI | A user may still type a code into a fake page |
| Renderer compromise, malicious package, agent | Vault channels accept only the application main frame of the signed-in account; no agent tool or package bridge references vault channels (guarded by test) | None known |
| Clipboard snooping | Auto-clear after 30 seconds, only if the clipboard still holds the copied value; no copy of signing private material | Windows Clipboard History and cloud clipboard may retain the value (Q15) |
| Logs, crash dumps, telemetry | Audit writer accepts only enums and ids; errors are codes; static guard against logging vault values | Third-party crash reporters must be checked for vault payloads (task T12) |
| Restoring an old vault file | Old password works again; a wiped vault cannot be rolled back by a single-use grant that is already consumed | Documented: a restored old file restores old secrets |

## 4. Cryptography

### 4.1 Keys and wraps

- **Password KDF:** scrypt from `node:crypto`. Parameters N = 2^17, r = 8, p = 1, keyLen = 32, `maxmem` = 256 MiB (the N=2^17 r=8 cost is about 128 MiB, above the default limit). Salt: 16 random bytes, generated at password setup. At setup, calibrate N so that one derivation takes 300–1000 ms on the machine (ceiling 2^18). Store the parameters in `vault_meta`, so they can be raised later; raise them on the next successful unlock.
- **Argon2id alternative (Q4):** OWASP-style parameters m = 19 MiB, t = 2, p = 1, using a pure-WASM package if the owner approves a dependency. Node 22 (bundled with Electron 37) has no built-in argon2; verify before deciding.
- **Password policy:** 10 to 256 characters, Unicode NFKC normalization, no composition rules, rejected if in a common-password list or equal to the account email.
- **DEK:** 32 random bytes, created once, never stored in plaintext.
- **Password wrap:** `wrapped_dek_pw = AES-256-GCM(KEK_pw, DEK, AAD = "kv1|wrap|pw|" + vault_id)`, where `KEK_pw = scrypt(password)`. The stored blob is then sealed with `safeStorage.encryptString` (device layer).
- **Recovery wrap:** the recovery code R is 128 random bits, encoded in Crockford Base32 (26 characters, shown in groups of 4). `KEK_rec = HKDF-SHA256(R, salt = rec_salt, info = "kv1|rec")`, `wrapped_dek_rec = AES-256-GCM(KEK_rec, DEK, AAD = "kv1|wrap|rec|" + vault_id)`. **The recovery wrap is not device-sealed**, so the vault can move to a new machine with the code.
- **Item encryption:** each item is `AES-256-GCM(DEK, JSON, nonce = 96 random bits, AAD = "kv1|item|" + id + "|" + kind + "|" + item_version)`. Moving ciphertext between rows fails authentication.
- **Device layer and fail-closed rule:** setup and unlock refuse to run when `safeStorage.isEncryptionAvailable()` is false. On Linux, `safeStorage.getSelectedStorageBackend()` returning `basic_text` or `unknown` also counts as unavailable. There is no plaintext or base64 fallback.
- **Errors:** an authentication-tag failure is reported as `WRONG_PASSWORD`. The response never says which layer failed.
- **Memory:** the DEK lives in a Buffer only while unlocked and is zeroed on lock. JavaScript strings holding passwords cannot be wiped. Convert to Buffer immediately, keep the lifetime short, and document this as best effort.

### 4.2 Operations

| Operation | Requires | Effect |
| --- | --- | --- |
| Setup | Password, safeStorage available | Create DEK, both wraps, salt; show recovery code once |
| Unlock (password) | Password | Derive KEK, unwrap DEK, start unlock lease |
| Unlock (recovery code) | Code | Unwrap via recovery wrap, then require a new password; rewrap the password wrap |
| Change password | Current password | Rewrap the password wrap only. Items untouched. |
| Regenerate recovery code | Password and native confirm | New R, new recovery wrap. The old code stops working. |
| Reset with grant | Valid single-use server grant past its not-before time | Delete all items and meta, `VACUUM`, create a new vault with a new DEK and recovery code |

## 5. Email code (server-side)

**Architecture:** Main process calls three new `packages/store-api` routes: `POST /v1/key-vault/recovery/request`, `/verify` and `/claim`. The account is identified by `verifySupabaseJwt` on the `Bearer` token, as in the existing routes (`src/index.ts`). Tables come from migration `025_key_vault_recovery.sql` and follow the existing role model (`REVOKE ALL FROM PUBLIC`; grants to `tomni_runtime` only, as in migrations 001 and 024). The email is sent through a transactional sender that the repository does not have yet (Q2).

**Who may request:** a request must carry a valid account session that the backend verifies itself. The user id comes from the verified token, not from the request body. The recipient is the account email stored on the server.

**Request**
- Cooldown 60 seconds; at most 5 requests per hour and 10 per day per user.
- Code: 6 digits from `crypto.getRandomValues` with rejection sampling (uniform over 000000 to 999999). Never `Math.random`, never modulo bias.
- Store only `HMAC-SHA256(pepper, user_id | "vault-reset" | code)`. Expiry 10 minutes. A new request invalidates earlier unconsumed codes.
- Email body: the code, the expiry time, and "If this was not you, change your account password now." **No link.**
- Response: generic acknowledgement and `retryAfterSeconds`.

**Verify**
- At most 5 attempts per code; after that the code is burned. At most 10 verify calls per user per hour.
- Compare in constant time. On success: mark the code consumed and create a `reset grant` (256 random bits; only the hash is stored) with `not_before = now + 15 min`, `expires_at = not_before + 60 min`, single use, bound to the user id.
- Send a second email at verify time: "A reset of your Key Vault was confirmed. It can be completed in the app after 15 minutes. If this was not you, change your account password."

**Claim:** Main calls `claim` with the grant token when the user completes the reset. The server checks `not_before`, `expires_at` and single use, marks the grant used, and returns OK. Main then performs the local wipe (section 4.2). If the local wipe fails after a successful claim, the user must restart the email flow. This is recorded in the audit log.

**Secrecy rule:** no vault material, password, recovery code or item identifier is ever sent to the server.

## 6. Lockout and auto-lock

| Control | Rule |
| --- | --- |
| Password failures | Failures 1 to 4: no delay. From failure 5: delay = min(30 s × 2^(n−5), 30 min). Counter and `*_locked_until` persist in `vault_meta`. Reset on success. |
| After 10 consecutive password failures | UI offers the recovery code and the email path. No automatic wipe (default; Q8). |
| Recovery-code failures | 5 failures, then a 15-minute lock |
| Email code | Section 5 |
| Auto-lock | Default 5 minutes idle (options 1, 5, 15, 30, 60). Absolute lease cap 30 minutes after unlock. |
| Lock triggers | Idle timeout, absolute cap, manual lock, `powerMonitor` `lock-screen` and `suspend`, account sign-out, app quit, and loss of the vault window's visibility after the idle timeout |
| Lock actions | Zero DEK, clear reveal timers, drop renderer state, emit `keyVault:locked { reason }` |
| Activity | Renderer activity pings (throttled to 30 s) and vault IPC calls reset idle |

Counters in `vault_meta` are a UX brake. An attacker with a copy of the file is limited by the KDF and the device layer, not by these counters.

## 7. Clipboard

- Copy is main-side. The renderer sends `keyVault:copy { id, field }`, Main writes the value with `clipboard.writeText`, and the renderer never receives the copied value.
- Main keeps a SHA-256 digest of the copied text (not the text) and clears the clipboard after 30 seconds, but only if the current clipboard digest matches.
- Private signing-key material is **never copyable**. It can be revealed only, with per-reveal password re-entry.
- Revealed values are returned to the renderer once, hidden after 30 seconds, and hidden on lock or navigation.
- Residual risk: Windows Clipboard History and cloud clipboard. Native exclusion is evaluated later (Q15).

## 8. Audit log (no secrets)

Table `vault_audit` (local): `id`, `at` (epoch ms), `action`, `result` (`ok` | `fail`), `code`, `item_id` (opaque UUID or null).

- **Actions (enum):** `setup`, `unlock_ok`, `unlock_fail`, `unlock_recovery`, `lock_manual`, `lock_auto`, `password_changed`, `recovery_regenerated`, `item_created`, `item_updated`, `item_deleted`, `item_revealed`, `item_copied`, `otp_requested`, `otp_verified`, `otp_failed`, `reset_completed`, `reset_failed`.
- **Forbidden in any audit row or server log:** labels, values, field names, passwords, codes, recovery material, IP addresses, cryptographic library error text.
- **Enforcement:** a typed writer accepts only enum values and ids. A runtime test asserts that no row contains a planted canary value.
- **Retention:** 90 days or 5,000 rows, whichever comes first. Local only, never synced.
- **Server log** (`otp_requested`, `otp_verified`, `grant_claimed`): user id, action and time only. No code, no IP in plaintext (hashed if kept).

## 9. Data model

**Local database:** `<userData>/key-vault/vault.v1.sqlite`, opened with `better-sqlite3`. Pragmas: `journal_mode = WAL`, `foreign_keys = ON`, `secure_delete = ON`. File mode 0600 on POSIX. Plaintext columns hold only ids, enums, timestamps and non-secret fingerprints.

```text
vault_meta            (single row, CHECK id = 1)
  id INTEGER PK CHECK (id = 1)
  vault_id TEXT NOT NULL
  schema_version INTEGER NOT NULL            -- 1
  kdf TEXT NOT NULL                          -- 'scrypt'
  kdf_params TEXT NOT NULL                   -- JSON {N, r, p, keyLen}
  pw_salt BLOB NOT NULL
  rec_salt BLOB NOT NULL
  wrapped_dek_pw BLOB NOT NULL               -- sealed by safeStorage
  wrapped_dek_rec BLOB NOT NULL              -- not device-sealed
  pw_failures INTEGER NOT NULL DEFAULT 0
  pw_locked_until INTEGER
  rec_failures INTEGER NOT NULL DEFAULT 0
  rec_locked_until INTEGER
  created_at INTEGER NOT NULL
  updated_at INTEGER NOT NULL

key_vault_items
  id TEXT PRIMARY KEY                        -- UUID v4
  kind TEXT NOT NULL CHECK (kind IN ('signing-key','api-key','token','other'))
  public_fingerprint TEXT                    -- non-secret (e.g. signing public-key fingerprint)
  nonce BLOB NOT NULL
  ciphertext BLOB NOT NULL                   -- AES-GCM(DEK, {title, note, fields})
  item_version INTEGER NOT NULL DEFAULT 1
  created_at INTEGER NOT NULL
  updated_at INTEGER NOT NULL
  last_revealed_at INTEGER

vault_audit           (section 8)
```

**Why field-level encryption instead of a whole-file encrypted database:** SQLCipher is not in the dependency set. Adding it needs owner approval and a native rebuild, and the field-level design already covers every sensitive column.

**Server (migration `packages/store-api/migrations/025_key_vault_recovery.sql`):**

```text
key_vault_otps     id uuid PK, user_id uuid, purpose text, code_hmac bytea,
                   attempts int, expires_at timestamptz, consumed_at timestamptz,
                   created_at timestamptz
key_vault_grants   id uuid PK, user_id uuid, token_hash bytea,
                   not_before timestamptz, expires_at timestamptz,
                   used_at timestamptz, created_at timestamptz
key_vault_limits   user_id uuid, action text, window_start timestamptz, count int
-- Access: REVOKE ALL FROM PUBLIC; grants to tomni_runtime only, as in migrations 001 and 024.
```

## 10. IPC surface

Exposed through preload as `keyVault.*` (Integrator registers channels and preload, per AGENTS.md section 8). Every channel uses a strict zod schema, the same sender check as `foundationTrustedOrigin` / `verifyCoreSessionSender` in `process/bridge/index.ts`, a re-check after every `await` (as `sessionSecretsBridge.ts` does), and returns `{ ok, data }` or `{ ok: false, error: CODE }`.

| Channel | Request | Success data | Native confirm | Notes |
| --- | --- | --- | --- | --- |
| `keyVault:status` | none | `state` (`not-set-up` / `locked` / `unlocked`), `leaseExpiresAt?`, `autoLockMinutes`, `deviceProtection` | no | |
| `keyVault:setup` | `password`, `passwordConfirm` | `recoveryCode` (once) | no | `ALREADY_SET_UP`, `KEYCHAIN_UNAVAILABLE` |
| `keyVault:unlock` | `password` | `leaseExpiresAt` | no | Lockout ladder |
| `keyVault:unlockWithRecovery` | `code` | `state: 'needs-new-password'` | no | Recovery lockout |
| `keyVault:setPasswordAfterRecovery` | `password` | `{}` | no | Rewraps the password wrap |
| `keyVault:lock` | none | `{}` | no | |
| `keyVault:touch` | none | `leaseExpiresAt` | no | Throttled |
| `keyVault:list` | none | item metadata (title only when unlocked) | no | `LOCKED` when locked |
| `keyVault:save` | `id?`, `kind`, `title`, `note?`, `fields[] {name, value}` | metadata | no | Value ≤ 8 KB, ≤ 50 fields, title ≤ 120 chars |
| `keyVault:reveal` | `id`, `field` | `value` (once) | yes; plus password for `signing-key` | Hides after 30 s |
| `keyVault:copy` | `id`, `field` | `{}` | no | Main writes clipboard; 30 s clear |
| `keyVault:delete` | `id` | `{}` | yes | |
| `keyVault:changePassword` | `current`, `next` | `{}` | no | |
| `keyVault:regenerateRecoveryCode` | `password` | `recoveryCode` | yes | |
| `keyVault:otpRequest` | none | `retryAfterSeconds` | no | Needs Main-held account session (section 5) |
| `keyVault:otpVerify` | `code` | `notBeforeAt`, `expiresAt` | no | |
| `keyVault:resetWithCode` | `newPassword`, `confirmWipe: true` | `recoveryCode` | yes | Needs a claimed grant past `not_before` |

**Stable error codes:** `DENIED`, `INVALID_REQUEST`, `NOT_FOUND`, `LOCKED`, `WRONG_PASSWORD` (with `retryAfterMs`), `RECOVERY_REQUIRED`, `NOT_SET_UP`, `ALREADY_SET_UP`, `KEYCHAIN_UNAVAILABLE`, `OTP_COOLDOWN`, `OTP_INVALID`, `OTP_EXPIRED`, `OTP_LOCKED`, `GRANT_NOT_READY`, `NETWORK_UNAVAILABLE`, `CANCELLED`, `IO_ERROR`, `POLICY_REJECTED`.

**Events (Main to renderer):** `keyVault:locked { reason }`, `keyVault:leaseUpdated { leaseExpiresAt }`.

**Access boundary:** no agent tool (`tomny_secret_*`, MCP) and no package bridge may reference vault channels. A static test enforces this.

## 11. UI flows

**Location:** Settings > Privacy and security (`renderer/pages/settings/PrivacySecuritySettings.tsx`, entry point only) opens a dedicated panel. It is not in the Hub rail, which is for conversation-scoped secret sets.

| Flow | Steps |
| --- | --- |
| F1 Setup | Intro, then password (strength meter, 10 characters minimum), then recovery-code screen (shown once; copy allowed with 30-second clear; "Tôi đã lưu mã khôi phục" checkbox required before continuing), then unlocked |
| F2 Unlock | Password field; error and countdown; after 10 failures show "Quên mật khẩu cấp 2?" |
| F3 Forgot, has code | Enter recovery code, then new password, then done. The code stays valid unless regenerated. |
| F4 Forgot, no code | "Gửi mã qua email", enter 6 digits, then warning screen with the word XÓA, then 15-minute waiting screen with countdown, then "Hoàn tất đặt lại", then new password, then new recovery code |
| F5 Items | List (kind, title, updated, fingerprint for signing keys); add and edit; per-field copy and reveal; delete with native confirm |
| F6 Lock | Manual lock; auto-lock notice when idle |
| F7 Maintenance | Change password; regenerate recovery code (password plus native confirm) |
| F8 Audit | Read-only list of the last 90 days, no values |

**Vietnamese copy (vi-VN) and key list.** Keys live under `settings.keyVault.*` in each locale's `settings.json` (confirm namespace, Q18). Run `bun run i18n:types` and `node scripts/check-i18n.js`. No literal strings in TSX.

| Key | vi-VN copy |
| --- | --- |
| `keyVault.title` | Kho khóa bí mật |
| `keyVault.subtitle` | Lưu khóa ký, API key và token trên máy này, mở bằng mật khẩu cấp 2. |
| `keyVault.setup.title` | Tạo mật khẩu cấp 2 |
| `keyVault.setup.body` | Mật khẩu này mở kho trên máy này. Chúng tôi không lưu mật khẩu và không thể đọc lại nếu bạn quên. |
| `keyVault.setup.minLength` | Mật khẩu cấp 2 cần ít nhất 10 ký tự. |
| `keyVault.setup.common` | Mật khẩu này quá phổ biến. Hãy chọn mật khẩu khác. |
| `keyVault.setup.mismatch` | Hai mật khẩu chưa khớp. |
| `keyVault.recovery.title` | Mã khôi phục (chỉ hiện một lần) |
| `keyVault.recovery.body` | Lưu mã này ngoài máy tính. Ai có mã này có thể đặt lại mật khẩu cấp 2. Mã không thể hiển thị lại. |
| `keyVault.recovery.saved` | Tôi đã lưu mã khôi phục |
| `keyVault.unlock.title` | Nhập mật khẩu cấp 2 |
| `keyVault.unlock.wrong` | Mật khẩu cấp 2 không đúng. |
| `keyVault.unlock.retryIn` | Thử lại sau {{seconds}} giây. |
| `keyVault.unlock.forgot` | Quên mật khẩu cấp 2? |
| `keyVault.unlock.autoLocked` | Kho đã tự khóa do không hoạt động. |
| `keyVault.recoveryUse.title` | Dùng mã khôi phục |
| `keyVault.newPassword.title` | Đặt mật khẩu cấp 2 mới |
| `keyVault.otp.sent` | Đã gửi mã 6 số tới email tài khoản của bạn. Mã hết hạn sau 10 phút. |
| `keyVault.otp.input` | Mã 6 số |
| `keyVault.otp.cooldown` | Gửi lại mã sau {{seconds}} giây. |
| `keyVault.otp.invalid` | Mã không đúng. Còn {{left}} lần thử. |
| `keyVault.otp.expired` | Mã đã hết hạn. Hãy yêu cầu mã mới. |
| `keyVault.otp.burned` | Mã đã bị khóa do nhập sai nhiều lần. Hãy yêu cầu mã mới. |
| `keyVault.reset.warning` | Đặt lại sẽ XÓA TOÀN BỘ bí mật đã lưu trên máy này. Không thể khôi phục. |
| `keyVault.reset.typeWord` | Gõ XÓA để xác nhận |
| `keyVault.reset.waiting` | Yêu cầu đã được xác nhận. Bạn có thể hoàn tất sau {{minutes}} phút. Chúng tôi đã gửi email thông báo. |
| `keyVault.reset.ready` | Hoàn tất đặt lại |
| `keyVault.item.add` | Thêm mục |
| `keyVault.item.kind.signingKey` | Khóa ký nhà phát hành |
| `keyVault.item.kind.apiKey` | API key |
| `keyVault.item.kind.token` | Token |
| `keyVault.item.kind.other` | Khác |
| `keyVault.item.copy` | Sao chép |
| `keyVault.item.reveal` | Xem |
| `keyVault.item.hide` | Ẩn |
| `keyVault.item.revealHint` | Giá trị sẽ tự ẩn sau 30 giây. |
| `keyVault.item.copied` | Đã sao chép. Clipboard sẽ được xóa sau 30 giây. |
| `keyVault.item.copyBlocked` | Khóa riêng không thể sao chép. Hãy xem trực tiếp khi cần. |
| `keyVault.item.reauth` | Nhập lại mật khẩu cấp 2 để xem khóa ký. |
| `keyVault.item.deleteConfirm` | Xóa mục này? Không thể hoàn tác. |
| `keyVault.item.storeKeyWarning` | Không lưu khóa ký của cửa hàng (tomni-store-*) tại đây. |
| `keyVault.error.locked` | Kho đang khóa. Hãy mở khóa trước. |
| `keyVault.error.keychain` | Máy này không có kho bảo vệ của hệ điều hành nên không thể tạo kho. |
| `keyVault.error.network` | Không kết nối được máy chủ xác thực. Thử lại sau. |
| `keyVault.error.generic` | Không thể thực hiện thao tác. Thử lại. |
| `keyVault.autolock.label` | Tự khóa sau |
| `keyVault.autolock.minutes` | {{count}} phút |
| `keyVault.regenerate.warning` | Mã khôi phục cũ sẽ không còn dùng được. |
| `keyVault.changePassword.done` | Đã đổi mật khẩu cấp 2. |
| `keyVault.audit.title` | Nhật ký hoạt động (không chứa giá trị bí mật) |

English (`en-US`) uses the same keys. Other locales follow the existing i18n fallback policy (Q18).

## 12. Store signing key custody and rotation

### 12.1 Rule (normative)

- Platform signing private keys (`tomni-store-*`, current or future) **must not** be stored in: the Key Vault, `userData`, the app bundle or asar, `store-artifacts/`, the repository or its history, CI logs, or any package or user app.
- The owner keeps the production key outside the repository, as an encrypted offline backup in two physically separate places. It is used only by `scripts/package-apps/signing.ts`, through `TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH` pointing outside the repository. Set it in the owner's shell or in a CI secret only.
- Only public keys ship in the app (`catalog.ts`). The development key under `%LOCALAPPDATA%\Tomni\StoreSigning\development` never signs production packages.
- Guard: T11 fails on any `BEGIN PRIVATE KEY` in tracked files outside the three reviewed fixtures.

### 12.2 Rotating the lost key `tomni-store-2026-02`

Treat the key as **compromised until proven otherwise** (Q13).

1. **Contain.** Freeze first-party publishing. List all artifacts signed with `tomni-store-2026-02` (currently five `catalog.ts` entries; one entry uses `tomni-store-2026-01` and rotates later). Search for any remaining copy: old machines, backups, CI secrets. If a copy may exist, assume compromise.
2. **Generate.** Create an Ed25519 key pair offline on the owner's machine. Key id `tomni-store-2026-10` (year and month of creation). Record only the public key and its SHA-256 fingerprint in `packages.md`.
3. **Ship the anchor first (app release N).** Add the new public key to `FIRST_PARTY_PACKAGE_TRUSTED_KEYS` and `FIRST_PARTY_PACKAGE_SIGNING_POLICIES` in `catalog.ts`. Set the production key id in `signing.ts` to the new id. Add `tomni-store-2026-02` to a first-party revoked-key list (new; current revocation covers only local keys, engineering gap T-R1). Clients verify only with anchors compiled into them, so the anchor must reach users before any package is re-signed.
4. **Re-sign.** After release N has reached users, run `scripts/package-apps/publish.ts` with the new key. Update the five `keyId` values, `store-artifacts/first-party-package-metadata.json`, and upload to release `tomni-store-v1`. Verify with `scripts/verify-release-assets.sh`. Gate catalog entries by minimum app version (Q12).
5. **Revoke.** Once the revocation release is widely adopted, packages signed with `tomni-store-2026-02` are refused under the existing revocation semantics in `packages.md` (block activation, quarantine, show "update required").
6. **Prove.** Run a clean-machine check (install old version, update, uninstall) as AGENTS.md section 7 requires. Record evidence in `testing-and-release.md`.
7. **Retire.** Keep `tomni-store-2026-02` only in the revoked list. Never trust it again. Rotate `tomni-store-2026-01` by the same procedure on its own schedule.

## 13. Tests

| Level | What | Required by |
| --- | --- | --- |
| Unit | scrypt parameter validation; calibration logic (injected timer); envelope tamper and AAD-swap failure; recovery-code parse and normalize; lockout ladder with fake clock; auto-lock and absolute cap; clipboard digest guard; audit writer rejects non-enum input; reset wipes all rows | AGENTS.md section 7 |
| Integration (contract) | IPC handlers with fake `ipcMain` and a temporary real `better-sqlite3` file: sender denial, schema rejection, error codes never contain values, reveal requires native confirm, `LOCKED` when locked; device layer fail-closed with safeStorage unavailable and Linux `basic_text`; corrupted file; old-file restore; static guard that no agent or package bridge references vault channels | AGENTS.md section 7 (IPC, database) |
| Server | `store-api` tests (`bun test`) for the three routes: cooldown, hourly and daily caps, 5-attempt burn, expiry, uniform code generation (statistical sanity check), grant single use, `not_before` enforcement; migration test that `PUBLIC` has no table privileges | Security change |
| Static security | Logger-call guard: no vault value, label, or code passed to log functions; canary-value test in audit | Security change |
| Manual, clean machine | Windows 11: setup, lock, auto-lock, OTP reset with a real mailbox; Linux without keyring: setup refused | AGENTS.md section 7 |
| Gates | `bun run lint`, `bun run format:check`, `bunx tsc --noEmit`, `bun run test`, `bun run i18n:types`, `node scripts/check-i18n.js` | AGENTS.md section 7 |

## 14. Implementation tasks

**Shared rules for every subagent**

- Model: `claude-haiku-5-5`. Effort: high for T1, T3, T7, T8, T9; medium for the rest.
- Starting revision: `main` at `d5b3c5308`. The worktree is dirty. Do not touch any path listed in `git status` outside your allowlist.
- Every file create or edit goes through `mtui` (AGENTS.md section 3). No shell redirection.
- No commits. The Integrator owns commit ownership.
- Hand off with: changed files, command names and exit codes, risks, rollback (delete your new files), and conflicts.
- Layout: the new module lives in `packages/desktop/src/process/services/security/keyVault/` (sits beside `accountSession/` and `providerExecution/`). Before creating it, the Integrator confirms the parent's direct-child count (Q19). Inside it, at most ten direct children: `crypto/`, `store/`, and eight files at the root.

| ID | Task | Allowlist (create or edit) | Forbidden | Depends on | Acceptance |
| --- | --- | --- | --- | --- | --- |
| T1 | Crypto core: scrypt wrapper with parameter validation; envelope seal and open with AAD; recovery-code generate, format and parse; HKDF | `keyVault/crypto/kdf.ts`, `envelope.ts`, `recoveryCode.ts`; `tests/unit/keyVault/crypto*.test.ts` | Everything else | none | Round-trip; tamper and AAD-swap fail; code format and normalize; parameter bounds enforced |
| T2 | Store: schema and migrations; pragmas (WAL, foreign keys, secure_delete); item repository | `keyVault/store/schema.ts`, `vaultDb.ts`, `itemRepository.ts`; `tests/unit/keyVault/store*.test.ts` | Crypto logic (call T1 only) | T1 interfaces | Temp-DB CRUD; pragmas verified; file mode 0600 on POSIX |
| T3 | Vault service: setup, unlock, lock, recovery unlock, rewrap, reset; lockout ladder; lease timers | `keyVault/vaultService.ts`, `keyVault/lockout.ts`; `tests/unit/keyVault/vaultService*.test.ts` | Bridge, UI, server | T1, T2, T4, T5 | Every operation in section 4.2; ladder per section 6 with fake clock; reset wipes rows |
| T4 | Device layer: seal and unseal the password wrap with safeStorage; fail-closed on unavailable and Linux `basic_text` | `keyVault/deviceWrap.ts`; `tests/unit/keyVault/deviceWrap*.test.ts` | Any base64 fallback | T2 | Fake codec tests; refuses setup and unlock when unavailable |
| T5 | Audit: enum-typed writer; retention (90 days or 5,000 rows) | `keyVault/audit.ts`; `tests/unit/keyVault/audit*.test.ts` | Logging elsewhere | T2 | Canary value never persisted; retention enforced |
| T6 | Clipboard guard and lock events: digest-compare clear; `powerMonitor` wiring through an injected interface | `keyVault/clipboardGuard.ts`, `keyVault/lockEvents.ts`; `tests/unit/keyVault/clipboard*.test.ts` | Real clipboard in tests | none | Clear only on digest match; lock-screen and suspend trigger lock |
| T7 | Email-code client in Main: `request`, `verify`, `claim` through the Main-held account session (`accountSessionService`); mapped error codes; timeouts; never logs codes | `keyVault/recoveryOtpClient.ts`; `tests/unit/keyVault/otpClient*.test.ts` | Server files, bridge, renderer token paths | T3 (grant shape); T8 (route contract, mocked here) | Mocked-fetch tests; error mapping; no renderer token used |
| T8 | Server: migration `025_key_vault_recovery.sql`; three routes; rate-limit table; mail sender behind an interface; every limit in section 5 | `packages/store-api/migrations/025_key_vault_recovery.sql`, `packages/store-api/src/keyVaultRecovery*.ts`, `packages/store-api/src/mailSender*.ts`, `packages/store-api/test/keyVaultRecovery*.test.ts` | `packages/store-api/src/index.ts` route registration (Integrator); client code | Q2 (mail sender choice) | `bun test` for all section 5 rules; migration test that `PUBLIC` has no privileges. **BLOCKED** on Q2 only. |
| T9 | IPC bridge: channels in section 10; zod schemas; sender checks; re-check after `await` | `process/bridge/keyVaultBridge.ts`, `keyVault/ipcSchemas.ts`; `tests/integration/keyVault/bridge*.test.ts` | `process/bridge/index.ts` and preload (Integrator registers) | T3, T5, T6, T7 | Every channel tested for denial, invalid input, stable codes; static guard |
| T10 | Renderer UI: flows F1 to F8; strings only through i18n; one new block in `tomni-ui.css` | `renderer/pages/settings/keyVault/*.tsx`; `PrivacySecuritySettings.tsx` (entry only); `renderer/styles/tomni-ui.css` (append `keyVault` block only); `renderer/services/i18n/locales/*/settings.json` (keyVault keys only) | Any `process/` file | T9 (mocked contract) | Flows work at 375 px width with no horizontal scroll; design tokens per `docs/product/tomni-design-system.md`; `i18n:types` and `check-i18n` pass |
| T11 | Custody guard: `scripts/check-no-private-keys.mjs` with allowlist of the three fixtures | `scripts/check-no-private-keys.mjs`; its test | `catalog.ts`, `signing.ts` (rotation is a separate change) | none | Fails on a planted PEM; passes on the allowlisted set. Integrator wires the script into the gate. |
| T12 | Integration and evidence: end-to-end with stub OTP: setup, lock, auto-lock, recovery unlock, reset | `tests/integration/keyVault/e2e*.test.ts` | Production code | T1 to T10 | All gates in section 13 exit 0; evidence rows added by Integrator in `testing-and-release.md` |

**Dependency order:** T1 then T2; T2 unlocks T3, T4, T5 (parallel). T6 is independent. T3, T5, T6, T7 then T9, then T10. T8 is independent of client code and blocked only on Q2. T11 is independent. T12 last.

**Lanes (three subagent slots):** A: T1, T2, T4, T5. B: T3, T6, T9. C: T11, T10, then T7 and T8 when unblocked. The Integrator owns `bridge/index.ts`, preload, shared schemas, and the final gate run.

## 15. Open questions (recommended defaults)

| # | Question | Recommended default |
| --- | --- | --- |
| Q1 | Where do the recovery routes and tables live? `database/migrations/` also exists with an unconfirmed target. | `packages/store-api` (the existing account-verified Cloud Run service; migrations 001 to 024 are there). Confirm which database `database/migrations/` targets, so there is one source of truth for schema. |
| Q2 | Email sender (none exists in the repository) | Owner decides. Default: a transactional email provider on a dedicated sender domain, behind an interface in `store-api`. Supabase SMTP is an option only if Supabase keeps account email. Do not rely on the default provider's limits for vault codes (`supabaseAuth.ts` shows that provider's rate-limit errors). |
| Q3 | Cooling-off before reset | 15 minutes, with notification emails at verify time. |
| Q4 | KDF | scrypt (no new dependency). Argon2id via a pure-WASM package only with owner approval. |
| Q5 | Recovery code at setup | Required. Cannot be skipped. Regenerable with the password. |
| Q6 | Multi-device | Each device has its own vault; no sync in v1. An encrypted export file protected by its own password is a v1.1 item. |
| Q7 | Relation to agent secrets | Separate. Agent-usable sets are created by an explicit owner copy, never automatically. |
| Q8 | Wipe after N failed passwords | Off. |
| Q9 | Per-reveal password for signing keys | On. Other kinds use the unlock lease. |
| Q10 | Auto-lock defaults | 5 minutes idle, 30 minutes absolute. |
| Q11 | Account password change | Independent of the vault password. Changing the account password does not change the vault password. |
| Q12 | Gate first-party catalog entries by minimum app version during rotation | Yes. |
| Q13 | Treat `tomni-store-2026-02` as compromised | Yes. Revoke and rotate; do not assume loss only. |
| Q14 | F1 (renderer localStorage session) | Not a dependency: the email-code path uses only the Main-held session. Fix F1 separately before the Store release (owner decision). |
| Q15 | Windows Clipboard History exclusion | Best effort in v1. Native exclusion evaluated later. |
| Q16 | Base64 fallback in `package-apps/ide/.../dbWiring.ts` | Remove in a separate task. Out of scope here. |
| Q17 | Auth model conflict (OIDC PKCE in `store-commerce.md` vs Supabase password in code) | Report to the owner. Not resolved here. |
| Q18 | i18n namespace and fallback for locales other than vi-VN and en-US | Confirm with the i18n owner; `settings.keyVault.*`. |
| Q19 | Parent directory for the new module and its child-count rule | Integrator confirms the parent's direct-child count before creating the folder (AGENTS.md section 5). |

## 16. Acceptance and status

- This document stays **TARGET** until T1 to T12 land and the section 13 gates pass on the current revision. Then the relevant rows move to CURRENT with evidence.
- When accepted, the Integrator adds a link to this document from the "Secret vault" section of `trust-and-understanding.md`. No other canonical document is changed by this design.
- Not in scope: agent access to vault values, package access, and any cloud copy of vault contents.
