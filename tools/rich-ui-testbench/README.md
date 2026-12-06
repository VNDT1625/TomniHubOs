# Rich UI testbench (Dev only)

Use the existing renderer web server (normally `bun run dev:web`, port 5174):
http://127.0.0.1:5174/#/test/rich-ui

Use your normal authenticated Dev session, not production. The route imports the actual RichUiBlock, parser, Scene3D and app theme; no substitute renderer. If the renderer server is not running, coordinate with Muse before starting it. Do not restart Electron for testbench use.

Muse: save synthetic non-sensitive JSON cases in `tools/rich-ui-testbench/fixtures/*.json`, or use Open JSON / paste. Select Repo fixture, then wide / 640 / 360 px preview. Vite may need refresh after adding files. Include malformed/incomplete files as raw JSON text. Report filename, viewport, expected/actual behavior, console error and screenshot. Do not put OAuth data, private data or credentials into fixtures.

Status reports surviving validated blocks. Invalid data uses text fallback; a renderer exception in one block is isolated. This is a dev test tool, not a certification of GPU rendering or scene asset availability. Test export only with synthetic files; do not invoke privileged tools.
 
