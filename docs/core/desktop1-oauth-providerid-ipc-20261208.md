# Desktop-1 OAuth Client ID IPC — checkpoint 08/12

## Contract

- Save input uses `providerId`, never `kind`.
- Clear input uses `providerId`, never `kind`.
- `providerId` is validated against the OAuth provider catalog in Main, then translated to the vault's internal `kind` field. The vault schema remains internal and OS-encrypted.
- Configuration responses expose `providerId`, `source` (`missing` / `saved` / `default`) and masked Client ID only. Raw Client ID and Client Secret are never returned.
- Legacy `kind` IPC payloads are rejected.
- Renderer save/clear calls send `providerId`.

## Provider support

- Grok CLI (`grok-cli`) supports user-supplied Client ID saved through the encrypted provider OAuth vault. Existing approved environment registration remains supported.
- GLM (`glm`) intentionally remains on its project-token registration path. The current GLM integration does not define a standard OAuth Client ID registration; do not expose it as a generic OAuth Client ID form unless the provider adds a supported standard OAuth client flow. This is an explicit exception, not an unimplemented generic Client ID field.

## Verification

- `providerOAuthVault.test.ts`
- `providerOAuthBootstrap.test.ts`
- `providerOAuthBridge.test.ts`
- IPC contract test asserts `providerId` save/clear accepted and legacy `kind` rejected.
- Latest run: 3 files passed, 31 tests passed.
- Full root TypeScript check was attempted with `bunx tsc --noEmit -p tsconfig.json` but Node ran out of heap at approximately 4 GB (exit 134). It is not a typecheck pass.

## Handoff

Desktop-3 can connect the OAuth Client ID modal to the Main IPC contract using `providerId`. Keep the modal's UI status on the safe `source` / `maskedClientId` fields; never hydrate secret values back into renderer state.
