# Store lifecycle / Blender — 07/12/2026 (+07)

Checklist handoff: D-075, D-077, connector Blender. Main checklist held by Muse for Profile updates at time of attempted edit; merge this evidence when lease is released.

## Live evidence reported by Muse
- Store shows nine packages. Browser 1.0.1 showed "Cần tải lại"; Muse clicked download again and opened Google inside Browser.
- Blender Support absent from running catalog. Settings previously suggested a development restart command. Other live UI openings not independently verified.

## Changes
- StoreProductDetail explains needs-download: recorded version folder missing, disabled for safety; download again verifies the signed package before enabling. No automatic download or enable without request.
- Blender connector settings: Retry refreshes the actual Store catalog, Connect stays disabled until listing exists; Vietnamese and English no longer instruct a separate dev command.
- Production release preparation/preflight: shared exact target list requires Blender 0.1.0, nine 1.0.1 apps and legacy Calculator 1.0.0; excludes retired Studio, checks ID/version/review, verifies ZIP even if auto-reviewed. Does not waive signing or publication approval.
- Production signing configuration was absent (boolean-only check of TOMNI_PACKAGE_SIGNING_PRIVATE_KEY_PATH). No production Blender ZIP, signed public catalog publication or installation of Blender in running app claimed.

## Tests
- 33/33 unit PASS (StoreProductDetail, connectorsSettings, firstPartyReleaseTargets).
- 12/12 integration PASS: ten actual signed production archives via authorized test loopback transport, list coverage, one actual dev-signed Blender archive. On isolated temporary roots: install, read entrypoint or Blender adapter, restart service (apps), disable, enable, uninstall, verify payload removal. No real user profile changes.
- Production archive set: Browser, IDE, Automation Studio, Company, Knowledge, Pet, Document Studio, Design Studio, Runtime Pilot (1.0.1), Calculator (1.0.0).
- Initial nine production cases failed PACKAGE_CATALOG_AUTHORITY_REQUIRED because test used a remote URL without signed catalog binding; corrected fixture transport, did not alter production admission. React ref/THREE warnings remain.
- Not equivalent to live public download or rendering all ten Electron interfaces. Browser live opening reported by Muse only. Blender pairing/runtime not executed.
