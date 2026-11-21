# Pipeline Editor Page: Design

**Status:** TARGET. No code written. Written 2026-10-17 for an implementing agent; the owner reviews first.

**Related:** [Chat pipeline](chat-pipeline.md), [Laya accuracy plan](laya/accuracy-plan.md), [Laya benchmark and training handoff](laya/benchmark-and-training-handoff.md). Reference mockup (interactive, not production code): `mockup/pipeline-editor.html` (copy of the owner-approved design, placed by the implementing agent, see T1).

## 1. Goal and non-goals

**Goal.** Replace the pop-up pipeline editor with a full page in the Hub center. The page is a free workspace (pan, zoom, drag) where the user sees every chat-pipeline stage as a node, inserts or removes stages, reorders them, and connects stages to the shared decision model (Laya). A side panel shows the selected stage's details.

**Non-goals.**

- No new stage implementations and no new Laya heads. Heads that do not exist yet (`leakSpan`, `resourcePick`, `modelPick`) appear only as links marked "new" and stay inert until a checkpoint ships them (`SHIPPED_LAYA_HEADS` in `chatPipeline/decisionTasks.ts`).
- No change to security behavior. A guard stage cannot be removed or have its Laya link cut from this page.
- No sidebar entry. The page is reached from the Hub center (section 3).

## 2. What exists today (CURRENT, read from source)

| Area | Fact | File |
| --- | --- | --- |
| Editor | Modal, 340 px stage list plus an inspector. Hook loads `getPipelineAvailableStages`, `getPipelineDefinition({ conversation_id })`, `getPipelineLastRun`; saves with `updatePipelineDefinition({ conversation_id, definition })`; dry-runs with `simulatePipeline` (250 ms debounce) | `renderer/pages/conversation/components/pipeline/ChatPipelineModal.tsx`, `usePipelineEditor.ts` |
| Inspector | Model and tasks, settings (security mode rewrite/block, tool-schema apply), source (last run / dry run), model-call trace | `PipelineStageInspector.tsx`, `PipelineModelCall.tsx` |
| Launchers | `ChatPipelineButton` in the conversation header (two places in `ChatConversation.tsx`); a Settings page that opens the same modal | `ChatPipelineButton.tsx`, `ChatConversation.tsx`, `pages/settings/PipelineChatSettings.tsx` |
| Data | `ChatPipelineDefinition { schemaVersion: 1, id, name, stages[], limits?, enabled }`; stage ref `{ id, stageRegistryId, phase, enabled, config? }`; phases `pre_query`, `retrieve`, `pre_model`, `post_model`; roles `guard` or `standard`; decision tasks `security`, `understand`, `toolSchema` | `common/types/pipeline.ts` |
| Executor | Supports `direction: 'input' \| 'output'` (output runs only `post_model` stages). Stage timeout 5 s (guards up to 10 s), run timeout 30 s, at most 32 stages, guards fail closed. One decision session per run answers every planned task in a single model request | `process/services/chatPipeline/pipelineExecutor.ts` |
| Stages | directAction, rtkKnowledge, understand, toolSchema, capabilitySelect, modelRouting, userHooks, Laya security, outputSecurity | `process/services/chatPipeline/stages/` |

The input/output split in the owner's design maps directly to `phase`: **Input tab** = `pre_query`, `retrieve`, `pre_model`; **Output tab** = `post_model`.

## 3. Entry point and scope

- The Hub center gets a **Pipeline chat** button placed immediately to the left of the Auto | Custom control. Pressing it navigates the Hub center to a new route (proposed `/pipeline`), with a Back control.
- The exact component that renders "Auto | Custom" in the Hub center was **not located** while writing this document. Candidates found: `useCapabilityAutoSelect` (`renderer/hooks/ui/useCapabilityAutoSelect.ts`, `capabilityMode` auto or manual) used by `GuidPage.tsx`, and the `AutoSelectRow` inside `components/media/FileAttachButton.tsx` and `attachMenu/ToolsSelectMenu.tsx`. See open question Q1.
- **Scope rule (owner decision).** With a chat/agent session selected, the page edits that session only (`conversation_id` set). With nothing selected, it edits the shared default used by chats created later. The API already takes an optional `conversation_id`.
- A badge at the top always shows the scope: **Shared default** or **Session: <name>**. A session that was edited shows **Back to shared default**. From a session, **Apply to shared default** promotes the edited pipeline.
- Inheritance (proposed, owner may change): a session with no override follows the shared default live; a session with an override keeps its own; a new chat copies nothing and follows the default until edited.

## 4. Screen

```
Hub center page (route /pipeline)                         | Side panel (right, collapsible)
Header: Back | scope badge | health | Input / Output tabs | Tabs: Detail | Dry run | History
Workspace: pan/zoom canvas, grid background               |
  LAYA node on top, arcs down to stages that use it       | Detail: same content as today's
  [start] -(+)- [stage] -(+)- [stage] ... -(+)- [end]     | PipelineStageInspector
  toolbar: -, zoom %, +, Fit, Auto-arrange                |
Footer: Reset to default | Cancel | Save
```

Behavior (matches the approved mockup):

- Drag the background to pan, mouse wheel or buttons to zoom (25% to 200%), **Fit** frames all nodes, **Auto-arrange** lays nodes out in a snake of four per row.
- Drag a node to move it. Position is **display only**; execution order is the order of the solid connectors. Reorder with **Before/After** in Detail.
- The **+** circle on a connector opens a menu of stages not yet in the pipeline and inserts the chosen one at that point.
- **x** removes a stage. Guard stages have no **x**.
- The dot on top of a node toggles its link to LAYA. The arc is drawn from LAYA to that dot. Links to heads not shipped carry a "new" tag.
- Selecting a node opens its Detail in the side panel. Switching tabs keeps each tab's own view (pan/zoom) in memory.

## 5. Data model

Extend `ChatPipelineDefinition` (bump `schemaVersion` to 2, keep reading 1):

```ts
type StageLayout = Readonly<{ x: number; y: number }>;

type ChatPipelineStageRef = Readonly<{
  // existing fields unchanged
  layout?: StageLayout;                 // canvas position, display only
  layaLink?: Readonly<{ enabled: boolean; questions?: readonly string[] }>;
}>;

type ChatPipelineDefinition = Readonly<{
  schemaVersion: 1 | 2;
  // existing fields unchanged
  layaLayout?: Readonly<{ input?: StageLayout; output?: StageLayout }>;
}>;
```

Rules:

1. Migration is read-time and additive: a v1 definition loads with no layout (auto-arranged) and `layaLink` derived from `ChatStageMetadata.decisionTasks`. Writing saves v2. No stored v1 data is rewritten until the user saves.
2. `layaLink.enabled = false` on a non-guard stage means "use the stage's deterministic fallback"; the executor must then leave that stage's tasks out of the shared decision session plan. Guard stages ignore a disabled link (locked on); the page must not offer to cut it (open question Q3).
3. `layaLink.questions` selects question keys within the stage's tasks. A key not in `SHIPPED_LAYA_HEADS` must be stored but treated as absent at run time.
4. Validation happens in Main (limits already exist: 32 stages, run timeout). Add: `layout` finite numbers within a bounded range, `questions` at most 16 keys of at most 64 characters, reject unknown stage registry ids as today.

## 6. IPC and bridge

- Reuse `getPipelineAvailableStages`, `getPipelineDefinition`, `updatePipelineDefinition`, `getPipelineLastRun`, `simulatePipeline`. Their payload schemas and Main-side sender validation must accept the new optional fields; no new channel is required for the editor itself.
- Add one query for "does this conversation have an override" so the badge can offer **Back to shared default**, and one command to clear an override (a session deletes its definition). Add one command to promote a session definition to the shared default. Each needs an explicit schema, sender validation and bounded payload (AGENTS.md section 4).
- Where the shared default and per-conversation definitions are stored was not read for this document; T2 must locate the store and state the answer here.

## 7. Removing the pop-up

Delete `ChatPipelineModal.tsx`, `ChatPipelineModal.module.css` (also check against the rule that styling lives only in `renderer/styles/tomni-ui.css`; move needed styles there), and the pop-up launcher behavior of `ChatPipelineButton.tsx`. Rewire:

- `ChatConversation.tsx` (header button, two places): navigate to the page with the session scope.
- `PipelineChatSettings.tsx`: keep a link card that navigates to the page (shared default scope); remove its modal.

Reuse: `usePipelineEditor.ts` (extend with scope, layout and Laya links), `pipelineUtils.ts`, the body of `PipelineStageInspector.tsx` (becomes the Detail tab), `PipelineModelCall.tsx`, `StageIcon`. Clean up tests and i18n keys that only served the modal (`conversation.pipeline.*` keys still used by the page stay).

## 8. Security constraints

- A guard stage cannot be removed, disabled by the page without an explicit "disabled" confirmation that already exists today (verify), or have its Laya link cut.
- Positions and links are untrusted input at the Main boundary (section 5, rule 4).
- The page must never show a raw secret. The model-call trace stays masked and clipped in Main as today (`PipelineModelCallTrace.input`).
- Laya recommendations never grant capability (`accuracy-plan.md`); the model-pick head, when shipped, is a proposal that the existing `selectedModel` rule in Main may accept or ignore.
- If Laya is not ready (`cold`, `warming`, `failed`), stages use their deterministic fallbacks exactly as the executor does today; the page shows a "Laya starting" indicator and does not block editing.

## 9. i18n and styling

All user-visible text goes through i18n in the 9 locales with `i18n-keys.d.ts` edited by hand in sorted order; never run `bun run i18n:types`. All styling goes in `renderer/styles/tomni-ui.css`; the page markup carries no CSS. Colors follow the Arco tokens used by the current inspector so the Detail panel looks the same.

## 10. Test plan

- Unit: definition migration v1 to v2; validation limits; inheritance rule; scope badge logic; guard-lock rules.
- Component/DOM: pan, zoom and drag math (pure functions extracted so they test without a browser); insert at connector; remove; Laya link toggle; tab switching.
- Contract: IPC schemas accept the new fields and reject oversize or non-finite values.
- Integration: a session override changes only that session's run; clearing it falls back to the default; the executor omits tasks of a stage whose link is disabled; guard stage still runs with Laya off.
- Real-app check (reported with evidence by the implementer): open page from Hub center, edit default, edit a session, run a chat, confirm the last-run trace matches the saved order.

## 11. Risks

- A canvas library is not needed; use plain pointer events and an SVG layer. Adding a library would need approval.
- Large definitions (up to 32 stages) on small screens: Fit and Auto-arrange must stay usable; cap the minimum zoom.
- Link semantics can mislead: a disabled Laya link changes behavior only for non-guard stages; label it clearly.
- The directory limit (ten children) applies to any new source directory; place the page under a new `renderer/pages/pipeline/` folder and keep it below ten direct children.

## 12. Open questions (each with a recommendation)

1. **Q1. Which component is "Auto | Custom"?** It was not found. Recommend the owner supplies a screenshot or the component name; if it is `capabilityMode`, the Pipeline button sits beside the Hub composer control that owns it.
2. **Q2. Route name.** Recommend `/pipeline`.
3. **Q3. Cut the Laya link of a guard?** Recommend locked on.
4. **Q4. Inheritance.** Recommend the rule in section 3.
5. **Q5. Side panel tabs beyond Detail.** Recommend Detail now; Dry run and History after the first release.
6. **Q6. Keep the old popup for viewing a run?** Owner decided: remove it; point everything to the page.

## 13. Work list for sub-agents

| ID | Task | Files / area | Depends | Effort |
| --- | --- | --- | --- | --- |
| T1 | Copy the approved mockup into `mockup/pipeline-editor.html` and update `docs/product/tomni-design-system.md` per AGENTS.md section 5 | `mockup/`, design system doc | none | low |
| T2 | Locate the stores for shared default and per-session definitions; write the answer into section 6 | `process/` pipeline definition store and bridge | none | high |
| T3 | Types v2, read-time migration, Main validation, tests | `common/types/pipeline.ts`, store, bridge schemas | T2 | high |
| T4 | IPC: override query, clear override, promote to default; preload and sender validation | bridge, preload | T3 | high |
| T5 | Executor honors `layaLink.enabled` for non-guard stages; guard lock; tests | `chatPipeline/` | T3 | high |
| T6 | Pure canvas math module (pan, zoom, fit, arrange, anchors) with tests | `renderer/pages/pipeline/` | none | medium |
| T7 | Page: canvas, nodes, connectors, insert menu, LAYA arcs, scope badge, footer | `renderer/pages/pipeline/`, route | T3, T6 | medium |
| T8 | Side panel and Detail tab from the inspector | same | T7 | medium |
| T9 | Hub center button beside the Auto | Custom control; route registration | Q1, T7 | medium |
| T10 | Remove the pop-up; rewire `ChatConversation.tsx` and `PipelineChatSettings.tsx` | conversation and settings | T7 | medium |
| T11 | i18n keys in 9 locales plus `i18n-keys.d.ts`; styles in `tomni-ui.css` | renderer i18n and styles | T7 | low |
| T12 | Integration tests, `bunx tsc --noEmit`, lint, real-app check with evidence | repo | all | high |

Integrator-owned files (shared contracts, preload, bridge registration, routing) belong to one owner per AGENTS.md section 8; T3, T4 and T9 touch them.
