# Optional Local AI Engine — architecture checkpoint

User decision (2026-12-07): Local AI is optional. API/Cloud-only users must not download models, native engines, GPU dependencies or start extra background workers. The standard desktop installer contains only lightweight control/UI code; engine/model payloads are separate packages.

## Boundaries
- Models (weights and metadata) and engines (runtime binaries) are independently versioned. Optimizers are optional engine-compatible extensions, not arbitrary executable repositories.
- Existing Ollama setup, Qwen core/Laya sidecar and package/provider brokers stay intact. General-purpose Local AI is a separate opt-in host; do not disable required existing core behavior through its toggle.
- The new OptionalLocalEngineHost is disabled by default. Registering installed adapters and listing compatible engines do not instantiate them. Explicit use starts one compatible adapter and stops it in finally; cleanup failures block further runs. Disabling rejects new work; an existing execution finishes and releases resources. No installer, networking, or provider calls are implemented in this host.
- Future adapters are registered by a trusted main-process package authority, not arbitrary renderer or model input. The authority must verify signed manifests, immutable revisions/digests, licenses, compatibility and permissions. Never execute unreviewed repo scripts or HF remote model code by default.
- Explicit install consent must show actual download bytes, free disk requirement, RAM/VRAM estimate, license, version and network source. Download only required engine/backend and chosen model after confirmation. A catalog search or enabling the feature is not install consent.
- Model store outside app bundle; resumable verified download, rollback, uninstall, shared-artifact references, offline execution, no silent Cloud fallback or prompt egress.
- First managed adapter target: llama.cpp/GGUF on Windows. Ollama adapter reuse where user already has daemon. New runtimes via versioned adapter protocol after review and hardware benchmark; no promise arbitrary repos are plug-and-play.
- Future optimization: hardware detection, compatibility, measured speed and memory, explicit selection; optimizer packages declare exact engine/model compatibility. Idle timeout and user resource budgets should be configurable. Initial host deliberately stops after each run rather than retaining resources.

## Delivery
1. Foundation host and mocked unit tests (this checkpoint).
2. Real package authority and installer with signed engine packages; HF repository revision and artifact digest verification.
3. Managed engine lifecycle and model catalog/UI, then Provider Execution Broker and Agent Runtime integration using the existing permission model.
4. Benchmark, dynamic hardware-aware selection, optional optimizer packages, update/rollback and cleanup.

## TEST THẬT — deferred per current code/unit-test-only rule
On clean Windows install, verify no model/native engine download, process or memory allocation when disabled, and no payload in default installer. Enable without downloading; explicitly install approved engine/model with visible storage requirements. Run local chat with network disconnected; measure RSS/VRAM, stop/generate cancellation and uninstall; verify API/Cloud unaffected. Install a second approved adapter and switch without changes to host. Verify corrupted payload rejection and no Cloud fallback without consent.
