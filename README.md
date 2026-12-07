# TomniHubOS (Tomny)

![Tomny](resources/tomny_readme_header_0807.png)

**English** · [Tiếng Việt](README.vi.md)

[![License: Apache-2.0](https://img.shields.io/badge/License-Apache--2.0-0b7285.svg)](LICENSE)
[![Status: pre-MVP](https://img.shields.io/badge/status-pre--MVP-f59f00.svg)](#project-status)

Tomny is a desktop-first Agent OS: a governed workspace for connecting AI models, coding agents, tools and installable applications, then executing user goals with visible permissions, evidence and recovery. It runs on top of the host operating system; it is not an OS kernel or a provider-specific chat client.

## Product

Two core responsibilities and one parallel platform track:

| Area | Responsibility |
| --- | --- |
| Hub Agent OS | Resolve capabilities, select an execution target, plan, execute, verify and recover. |
| Trust & User Intelligence | Control identity, permissions, secrets, outbound data, private context and user preferences. Learned context never grants authorization. |
| Store & Packages | Discover, install, update and remove optional applications and capabilities through declared contracts. |

[Product vision](docs/product/vision.md) · [Current architecture](docs/architecture/current.md) · [Target architecture](docs/architecture/target.md)

![Agent workspace](docs/assets/readme/tomnihubos-agent-workspace.gif)

## How it works

```mermaid
flowchart TD
    U[User or external AI client] --> H[Hub / Omni Gateway]
    H --> T[Trust and capability policy]
    T --> R[Agent runtime]
    R --> W[Workflow / tool execution]
    R --> P[Cloud API / local model / coding CLI / remote agent]
    W --> M[MTUI and IDE Understanding]
    W --> C[Authorized MCP and package capabilities]
    L[Laya local decision engine] -. semantic evidence .-> T
    L -. bounded decisions .-> W
    W --> E[Results and evidence]
    P --> E
```

This is a logical overview, not a claim that every path has converged on one production runtime. Electron Main owns native operations and secrets; renderer access is mediated by explicit preload/IPC contracts.

## Core capabilities

| Component | Role |
| --- | --- |
| Agent runtime | Provider-neutral adapters for cloud APIs, local OpenAI-compatible engines, coding CLIs and remote agents. |
| Laya | Local decision engine for bounded security, intent and semantic classification; final authorization stays with the host. Generative orchestration uses an API LLM in the target architecture. |
| MTUI + IDE Understanding | Bounded repository reads, search, deterministic compaction, safe edits and semantic navigation when the graph is fresh. |
| Workflow | Execute predictable authorized tool steps in one request, with parallelism, dependencies, conditions and bounded result delivery. |
| Omni Gateway | Session-scoped external MCP access to allowed tools, including the IDE Workflow path. |
| Store + RepoToPackage | Package discovery, verification, install lifecycle and repository-to-package conversion; optional app extraction is ongoing. |

### Workflow and repository intelligence

Use no tool for a direct answer, one direct tool for a single action, and `workflow_run` for two or more predictable, authorized actions. Dependencies and conditions handle ordered work; independent steps may run in parallel. For large results use bounded delivery and retrieve only needed references through `workflow_result_get`. Each child remains subject to host permissions. The external gateway's read-only workflow path is distinct from authorized MTUI edits. Laya decisions may abstain and require agent intervention; they cannot grant permissions.

MTUI direct operations do not need AI summaries. Semantic navigation uses IDE Understanding fingerprints and cached summaries; stale or missing summaries require refresh or direct reads.

[Tool contract and workflow routing](docs/core/tool-vocabulary.md) · [AI runtime](docs/core/ai-runtime.md) · [MTUI benchmark](packages/mtui/benchmarks/token-efficiency/README.md)

![Repository context demo](docs/assets/readme/tomnihubos-mtui-context.gif)

## Project status

**Pre-MVP.** CURRENT means a reachable path or named test demonstrates behavior; PARTIAL means incomplete integration, coverage or release proof; TARGET means intended design; BLOCKED means a named dependency prevents progress.

| Area | Status |
| --- | --- |
| Electron desktop and repository tools | CURRENT on demonstrated paths |
| Provider adapters, governed run lifecycle, Trust and User Intelligence | PARTIAL |
| Workflow and external MCP | Implemented paths and focused tests; packaged and cross-provider acceptance remains separate |
| Store, optional packages and RepoToPackage | PARTIAL |
| Managed AI/cloud | TARGET / independently gated |

See [current evidence](docs/architecture/current.md), [feature status](docs/FEATURE_STATUS.md) and the [release plan](docs/execution/mvp-plan.md). Benchmarks are specific to their corpus, revision and method; fewer tool calls do not prove equal token or time savings. The [fix-bug harness](benchmarks/fix-bug) supports paired evaluation; no universal performance advantage is claimed.

## Quick start

Requirements: Node.js >=22 <25, [Bun](https://bun.sh/), Git and OS-specific Electron native build prerequisites.

```sh
git clone https://github.com/VNDT1625/tomni-hub-agent-os.git
cd tomni-hub-agent-os
bun install
bun run start
```

Development: `bun run start:fast` after successful preparation; `bun run start:multi` for a separate instance; `bun run dev:services` and `bun run dev:web` for supporting services and web development.

Configure providers through app settings. Use an explicit loopback endpoint for user-owned local inference. Keep credentials out of renderer code and Git. MCP discovery and model recommendations are not authorization. Review package provenance, permissions and runtime class before activation.

## Development and verification

```sh
bun run lint
bun run format:check
bunx tsc --noEmit
bun run test
```

Run relevant contract, integration and E2E suites as well. For real local inference use `bun run test:release:local` with `TOMNI_LOCAL_OPENAI_URL` and `TOMNI_LOCAL_OPENAI_MODEL` configured to the installed engine/model. Mock tests do not prove signed packages, real models or clean-machine releases. See [testing and release](docs/engineering/testing-and-release.md).

| Path | Responsibility |
| --- | --- |
| `packages/desktop` | Electron Main, preload and React renderer |
| `packages/mtui` | Rust repository tooling |
| `packages/package-apps` | Installable capability sources |
| `packages/store-api`, `packages/cloud-relay`, `packages/web-host`, `packages/web-cli` | Platform and remote services |
| `tests`, `benchmarks`, `scripts` | Validation, evaluation and engineering tools |
| `docs` | Canonical product, architecture and engineering documentation |

Stack: Electron, React 19, TypeScript, Rust, tree-sitter, SQLite, Express, WebSocket, MCP/ACP, Vitest and Playwright.

## Documentation and contributing

Start with the [documentation index](docs/README.md), then [AGENTS.md](AGENTS.md) and [CONTRIBUTING.md](CONTRIBUTING.md). Architecture and status details belong in canonical documents, not duplicated in READMEs. Report security vulnerabilities privately to the repository owner.

## Attribution and license

TomniHubOS incorporates earlier work from AionUi. Public Git history begins at the Tomni/Omni foundation on 2026-06-15; upstream history before that point was intentionally omitted while attribution and applicable third-party notices were retained. IDE Understanding adapts ideas from [Understand Anything](https://github.com/Lum1104/Understand-Anything) under MIT. Third-party components retain their applicable licenses.

[Apache License 2.0](LICENSE).
