# Tomny — Unified CSS source

## Single source of truth
Edit `packages/desktop/src/renderer/styles/tomny.master.css`. It contains the desktop renderer's global CSS, local component/page CSS, CSS Modules and built-in theme presets, as named sections with their original paths. The old CSS files are generated compatibility outputs, not independent editable sources. Do not import the entire master stylesheet into the app: it contains mutually exclusive presets and module-local class names. Preserve section markers.

## Workflow
1. Find the section by its original path. Global UI: `styles/tomni-ui.css`, `styles/arco-override.css`, `styles/layout.css`. Settings: `pages/settings/components/settings.css`. Other sections retain their original paths.
2. Edit only the corresponding CSS section. Use the shared `--tomny-ui-*` variables where applicable. Keep CSS Modules scoped; do not introduce global selectors into a module.
3. Run `node scripts/ui-css.mjs --sync` from repository root.
4. Run `node scripts/ui-css.mjs --check`. Build checks this automatically.
5. Test the affected screens in light/dark modes, several window sizes and a non-default preset.

The exporter preserves original paths, bytes, module boundaries, relative asset URLs and import order. The hash in each section records the last synchronized content. If a generated file was edited independently, sync refuses to overwrite it. Review and reconcile the competing edits before syncing; never overwrite another agent's work. Add new CSS through the master with a unique path and a valid hash (SHA-256 of the initial CSS); do not create independent files. `--capture` is an initial migration operation only, not a regular update command.

## Scope and limits
This migration covers authored standalone CSS files in the desktop renderer. Inline styles, UnoCSS utilities, runtime-generated theme/compatibility CSS, separately distributed package apps and third-party libraries remain separate. Built-in presets are stored in independent sections and only the selected preset is applied. Existing /theme proposals remain runtime user themes, not source-code edits. End-user editing of the entire master from an installed app is not implemented by this migration. Developers and authorized coding agents can edit the master in the workspace.
