# Pinned add-on file

`blender_mcp.py` is the unmodified `addon.py` of MCP for Blender (MIT, `LICENSE` beside it), taken from
https://github.com/ahujasid/blender-mcp at commit `7a0373ec9199183cb460068c4f96aed9c579fb4f` (the commit that
builds PyPI `mcp-for-blender` 2.1.9, which bundles the same file; add-on `bl_info` version 1.8, protocol 13).
Its SHA-256 `eb0facf69781a30e69792532087d8d41c6a14fcd323353250abe7988ee297fa5` is written into
`adapter/adapter.json` (`connector.addon`), is covered by the approval, and is checked before every install.

Do not edit the file by hand and do not replace it from an unreviewed download. To update: review the new upstream
file, move the `mcp-for-blender` pin and this file together (server and add-on speak a numbered protocol), update the
hash and `docs/platform/connectors-design.md` section 10, and sign a new package version.

Known behavior of this file that Tomny works around instead of editing it: it checks GitHub `main` for a newer
version 5 seconds after Blender loads it (Tomny starts Blender with `BLENDERMCP_NO_UPDATE_CHECK=1`; the
"Update addon" button inside Blender would overwrite the pinned file and must not be used), and it starts its local
server on `localhost:9876` by itself when it is enabled.
