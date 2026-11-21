# Tomni Unified Presentation Upgrade — implementation audit (2026-10-30)

This document records the actual implementation status, not a promise that all proposed product capabilities exist.

## Implemented in repository

### A. Adaptive Presentation (previously started, continued)

- `AdaptivePresentation` projects validated `cards`, `table`, and `feature-list` data into switchable Table/Cards/Read views with tile-local ResizeObserver-based Auto mode.
- `AdaptiveMarkdownTable` enables the same options for simple GFM Markdown tables in Chat and QuickView. Rich/merged cells retain original Markdown semantics rather than losing links and formatting.
- Rich UI V1 component registry, fallback text, palette and Shadow DOM styling remain in use.

### B. Native Motion Engine (expanded implementation)

- `motion` V1 remains compatible with old token-slot frames.
- `motion-scene` adds bounded normalized-2D Scene Graph with node/token/card/character placeholders, connections, emphasis per frame, per-frame position/scale/visibility and optional character action.
- Timeline controls: previous/next/first/last, play/pause, seek, 0.5–2× speed, reverse, description toggle, expand mode; pauses when the document is hidden.
- Templates are accepted as `text,token,object,flow,graph,algorithm,code,state,data,ai,network,math,physics,spatial,media,interactive,character`. **These are classification labels using the same 2D scene renderer, NOT 17 independent scientific/simulation implementations.**
- All agent-supplied scene positions/data are validated. Scene graph supports at most 16 objects, 12 frames and 24 connections, with stable IDs and normalized coordinates.
- Objects accept an optional **allowlisted** `icon` (16 glyphs such as `server`, `database`, `robot`, `cloud`, `lock`); unknown values are dropped, never rendered as markup. Active connections show a host-owned packet animation on a larger stage.
- Frames accept optional bounded `narration` (700 chars). The renderer offers an opt-in local `speechSynthesis` playback with start/replay controls, natural/neural voice preference, locale matching and a visible speaking state. Audio never auto-starts, never leaves the device, and is unavailable when the platform has no speech engine. Cloud TTS and the fail-closed `makevideo` voice path are not connected.
- Accessibility: focusable controls, screen-reader text summary, reduced-motion CSS, human-readable fallback.
### C. Practice block

- `practice`: bounded `choice`, `type`, `speak` and `order` modes with local checking only. `choice` answers must be one of 2–6 options; `type`/`speak` use a single target; `order` requires a full unique permutation. `speak` reuses the existing speech-input transcription path and scores a clearly labeled estimate (70% word recall + 30% character similarity); it is not phoneme scoring. No answer, transcript or score is sent to the model or network.

### D. Character Provider boundary

- `characterCatalog.ts`: `tomi-robot`, `mia-guide`, `alex-dev`, with known allowlisted actions.
- Model sees only catalog identities and semantic actions, no arbitrary script, animation source or external model URL.
- `CHARACTER_PROVIDERS` declares planned `rive/live2d/lottie` adapters as **unavailable**.
- Renderer uses host-owned illustrative emoji placeholders. **There is no Rive runtime dependency, licensed .riv asset, real rig, inverse-kinematics, lipsync or third-party character playback yet.** Do not sell this as real Rive integration.
- To finish: approve/license actual provider character assets, provide the trusted artboard/state-machine/action mapping, install audited SDK locally and implement adapter lifecycle/load/state/update/dispose; ensure offline/error fallback. Never let agent dynamically load a remote script.

### E. Knowledge Experience

- `knowledge` Rich UI block: inline `[[Concept term]]` links only for registered concept definitions; optional explanatory body and source link.
- A compact video list for strictly validated YouTube (11-char) or Vimeo (numeric) IDs; video iframe only instantiated after user clicks. Responsive modal with Escape and close button. A normal watch link always exists.
- Source details list with validated HTTPS URLs, title and a note of what each source purportedly supports. The UI **does not independently verify claims**.
- Suggested next questions use existing `sendbox.fill` emitter: fills the Chat compose box but never silently submits.
- Public research MCP now advertises `web_search`, `image_search`, `video_search` and `article_read` as read-only tools. `video_search` extracts normalized IDs from actual search results but returns **indexed metadata only**, not watched/transcribed content. `article_read` reads bounded plaintext from fixed Wikipedia API origins only and rejects arbitrary agent-provided URLs.
- Source links are user-initiated, never auto-fetched from the display schema; model HTML or JavaScript is not executed.

## Sample native motion-scene fence

```tomni-ui
{
  "version": 1,
  "title": "Request and response",
  "fallbackText": "Client sends a request to a server. The server returns the result.",
  "blocks": [{
    "type": "motion-scene",
    "template": "network",
    "objects": [
      {"id": "client", "label": "Client", "kind": "node"},
      {"id": "server", "label": "Server", "kind": "node"},
      {"id": "packet", "label": "request", "kind": "token"}
    ],
    "connections": [{"from":"client","to":"server","activeIn":[1]}],
    "frames": [
      {"title":"Compose request","objects":[{"id":"client","x":18,"y":50},{"id":"server","x":82,"y":50},{"id":"packet","x":30,"y":65}]},
      {"title":"Send request","description":"Data crosses the network","objects":[{"id":"client","x":18,"y":50},{"id":"server","x":82,"y":50,"highlight":true},{"id":"packet","x":70,"y":65}]}
    ]
  }]
}
```

## Sample knowledge fence

```tomni-ui
{
  "version": 1,
  "title": "Learn about tokens",
  "fallbackText": "A token is a unit of model text. See supporting sources and further questions.",
  "blocks": [{
    "type": "knowledge",
    "intro": "Models operate on [[tokens]].",
    "concepts": [{"term":"tokens","definition":"Units used to encode model text.","body":"Depending on the tokenizer, a token may represent a complete word, part of a word, whitespace or punctuation."}],
    "videos": [],
    "sources": [],
    "followUps": ["How does tokenization differ from embedding?"]
  }]
}
```

The empty video/source fields above are intentional. For actual retrieval, ask the agent to call `video_search`, `web_search` and/or `article_read`; it must use returned URLs/IDs instead of inventing evidence.

## Verification

- `tests/unit/chat/unifiedMotionKnowledge.dom.test.tsx`: 2D Scene, character ID validation, timeline controls, popup-on-click, Escape, inline links, sources and follow-up input.
- `tests/unit/agentRuntime/publicSearchMcp.test.ts`: MCP tool discovery, read-only visibility, indexed video normalization, fixed Wikipedia API and bounded response.
- Existing Adaptive Presentation, Motion V1, Rich UI, QuickView/Markdown and slash-mode tests must stay green.
- Run `bunx vitest run ...`, `bun run lint -- <edited files>`, `git diff --check`, `bunx tsc --noEmit`. Full TypeScript check can report unrelated concurrent-agent errors; identify by file.
- **Not yet run:** Electron app screenshot/real YouTube embed acceptance across WebView/CSP, interactive character provider quality review, real screen-reader audits, high-density multi-agent performance benchmarks.

## Unfinished product requirements (do not mark complete)

1. A fully autonomous Presentation Planner across arbitrary Markdown, chart, image, Motion and sources, with measured decisions and a visual benchmark.
2. Real sourced Character Provider (licensed Rive assets, SDK bindings, character action mapping, animation state machine, consistent style).
3. Production-quality dedicated algorithm, physics, neural-network, graph traversal and interactive simulation engines; current scene is generic 2D playback, not numerical verification.
4. Source-to-claim provenance verified by the host, arbitrary public website extraction with URL/DNS/robots guardrails and transcript-backed video verification.
5. Persistent rich artifact editing/versioning, video docked side-by-side viewing and full cross-surface visual screenshot regression.

This work is an integrated, tested foundation of the four requested workstreams. It does **not** represent full completion of every envisioned capability.
