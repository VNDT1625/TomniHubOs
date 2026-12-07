# TomniHubOS documentation

[Project overview (EN)](../README.md) · [Tổng quan (VI)](../README.vi.md)

This directory owns product, architecture and engineering detail. The root READMEs are synchronized entry points, not independent specifications. Do not create parallel plans, subsystem READMEs or competing rule sets.

## Start here

| What you need | Read |
| --- | --- |
| What Tomny is and why it exists | [Product vision](product/vision.md) |
| What is implemented and what is missing | [Current architecture](architecture/current.md), [Feature status](FEATURE_STATUS.md) |
| How the platform should work | [Target architecture](architecture/target.md), [Application and page flows](architecture/application-workflow-and-page-flows.md) |
| How agents and tools execute work | [Chat execution flow](core/chat-execution-flow.md), [Tool vocabulary and Workflow](core/tool-vocabulary.md) |
| What must be delivered next | [C0–C6 master plan](execution/mvp-plan.md) |
| How to contribute and verify | [AGENTS.md](../AGENTS.md), [CONTRIBUTING.md](../CONTRIBUTING.md), [Testing and release](engineering/testing-and-release.md) |

## Document ownership

### 1. Product and experience

| Topic | Canonical document |
| --- | --- |
| Purpose, differentiation, MVP outcomes and UX | [Product vision](product/vision.md) |
| Free-core economics and operating stages | [Product economics](product/economics.md) |
| Visual design | [Design system](product/tomni-design-system.md) |
| Hub home workflow | [Hub home workflow](product/tomni-hub-home-workflow.md) |
| 3D explanation studio | [Scene explainer](product/tomni-scene-explainer.md) |
| Desktop fishing game (Pet) | [Fishing Pet gameplay and balance](product/tomny-fishing-pet.md) |

### 2. Architecture and core

| Topic | Canonical document |
| --- | --- |
| Implemented behavior and evidence | [Current architecture](architecture/current.md), [Feature status](FEATURE_STATUS.md) |
| Trusted base and platform boundaries | [Target architecture](architecture/target.md), [Application and page flows](architecture/application-workflow-and-page-flows.md) |
| Security, private context and user control | [Trust and user understanding](core/trust-and-understanding.md) |
| Provider APIs, CLIs, local models and routing | [AI runtime](core/ai-runtime.md) |
| Laya decision engine | [Requirements](core/laya/requirements.md), [Design](core/laya/design.md), [Tasks](core/laya/tasks.md), [Minimum expectations](core/laya/minimum-expectations.md), [Accuracy plan](core/laya/accuracy-plan.md), [Benchmark and training handoff](core/laya/benchmark-and-training-handoff.md) |
| Chat stages and package workflow hooks | [Chat pipeline](core/chat-pipeline.md), [Pipeline editor](core/pipeline-editor-design.md) |
| Tool names, MTUI, permissions, Workflow and external MCP | [Tool vocabulary](core/tool-vocabulary.md) |
| Tool map, batch search and session cache | [Tool map and batch search](core/tool-map-and-batch-search-design.md) |
| Chat execution and tool dispatch | [Chat execution flow](core/chat-execution-flow.md) |
| Customize navigation | [Customize navigation design](core/customize-navigation-design.md) |

The model topology is owned by AI runtime and the Laya annex: Laya is the local semantic decision engine; generative orchestration uses an API LLM in the target architecture. Historical Qwen experiments are not the current topology. Model readiness, accuracy and release proof are separate from the existence of runtime code.

### 3. Packages, Store and platform

| Topic | Canonical document |
| --- | --- |
| Package ABI, sandbox, lifecycle and extraction | [Packages](platform/packages.md) |
| Manifest schema and migration | [Package manifest standard](platform/package-manifest-standard.md) |
| Package kinds and permissions | [Package taxonomy](platform/package-taxonomy.md) |
| Adapter shell and source layout | [Package shell layout](platform/package-shell-layout.md) |
| Extension model and contribution points | [Extension model](platform/extension-model.md) |
| RepoToPackage | [Handoff brief](platform/repotopackage-brief.md), [Design](platform/repotopackage-design.md) |
| Connectors | [Connectors design](platform/connectors-design.md), [Blender full control](platform/blender-full-control-design.md) |
| Account-linked install suggestions and sync | [Store app sync design](platform/store-app-sync-design.md) |
| Store fees, payouts and developer programs | [Store commerce](platform/store-commerce.md) |
| Local secret and signing-key custody | [Local key vault](platform/local-key-vault-design.md) |
| Credits, rate cards, settlement and refunds | [Credits and billing](platform/credits-and-billing.md) |
| Managed compute, queue and isolation | [Cloud execution](platform/cloud-execution.md) |
| Optional domain applications | Social Hub: [requirements](plan/social/yeu-cau.md), [design](plan/social/ky-thuat.md), [tasks](plan/social/tasks.md); [Realtime Hub](platform/realtime-hub-design.md) |

The Social Hub and AI Challenge Game draft specifications under `superpowers/specs/` are local ignored files, not published canonical documents. Do not link to them from public READMEs until they are tracked and assigned a canonical owner.

### 4. Engineering, execution and evidence

| Topic | Canonical document |
| --- | --- |
| Source conventions, UI, i18n | [Engineering conventions](engineering/conventions.md) |
| Test levels, acceptance evidence and release gates | [Testing and release](engineering/testing-and-release.md) |
| Integrator and subagent responsibilities, C0–C6 dependencies | [Master plan](execution/mvp-plan.md) |
| Contributor rules and workflow | [AGENTS.md](../AGENTS.md), [CONTRIBUTING.md](../CONTRIBUTING.md) |
| MTUI direct-tooling benchmark | [Benchmark guide](../packages/mtui/benchmarks/token-efficiency/README.md) |

Generated action and benchmark history stays in generated output (for example, `out/laya/action-history.md`), not in canonical specifications. Report the Core plus Store candidate separately from the Full managed-usage MVP.

### 5. Proposals (not current product claims)

- [Architectural breakthrough ideas](future/5-y-tuong-kien-truc-dot-pha.md)
- [Laya engine proposal](future/kien-truc-laya-decision-engine.md)
- [Chat artifacts and Mermaid](future/thiet-ke-chat-ui-artifacts-va-mermaid.md)
- [Laya Omni Notification Hub and UI audit](future/laya-omni-notification-hub-and-ui-audit.md)
- [Package SDK and composable apps](future/kien-truc-package-sdk-va-composable-apps.md)
- [Telegram Remote and Voice Agent Control](future/kien-truc-telegram-remote-va-voice-agent-control.md)

## Status language

- **CURRENT:** reachable code or a named passing test demonstrates the behavior on a stated path.
- **PARTIAL:** implementation exists, but integration, coverage or release proof is incomplete.
- **TARGET:** intended design only.
- **BLOCKED:** a named dependency or decision prevents progress.

Separate implemented behavior from target architecture. A dated checkpoint is evidence for its recorded revision, not proof of current release readiness.

## Updating documentation

1. Find the owner above before changing a public contract, architecture, trust boundary or feature.
2. Update that canonical document alongside the implementation. Cite source paths, test results and revision/date for CURRENT claims; record remaining gaps.
3. Keep execution progress in the master plan and release evidence in testing/release documentation. Do not duplicate historical logs in root READMEs.
4. Update both root README languages together if the product overview, core capabilities or setup changes.
5. Keep proposals explicitly labeled, and preserve unrelated work in a dirty worktree.
