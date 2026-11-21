"""Real bpy release smoke — run in a fresh isolated Blender process.

Examples:
  blender --background --factory-startup --python packages/package-apps/connector-blender/source/contract/run_blender_live_smoke.py

Requires Blender >= 3.6. This script never downloads assets, changes user preferences,
or writes outside its own temporary data root. A failure exits Blender nonzero with
--python-exit-code 8. The mock Python contract suite is NOT a substitute for this test.
"""
import json
import os
import pathlib
import sys
import tempfile
import traceback

import bpy

SOURCE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "addon"))
from tomni_bridge.operations import Engine, TOOL_NAMES, ToolError

FAILURES = []
RESULTS = []


def check(name, action):
    try:
        result = action()
        RESULTS.append({"tool": name, "result": "ok", "receipt": str(result)[:250]})
        return result
    except Exception as problem:
        FAILURES.append({"tool": name, "error": getattr(problem, "code", type(problem).__name__)})
        return None


def must(condition, message):
    if not condition:
        raise RuntimeError(message)


def run():
    must(bpy.app.version >= (3, 6, 0), "Blender 3.6+ required")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.mesh.primitive_cube_add(size=2)
    cube = bpy.context.active_object
    cube.name = "TomnyCube"
    bpy.ops.object.camera_add(location=(0, -7, 5))
    cam = bpy.context.active_object
    cam.name = "TomnyCamera"
    cam.rotation_euler = (1.0, 0, 0)
    bpy.context.scene.camera = cam
    with tempfile.TemporaryDirectory(prefix="tomni-live-blender-smoke-") as folder:
        policy = (SOURCE / "addon/tomni_bridge/ops-policy.json").read_bytes()
        engine = Engine(bpy, policy, roots=[{"kind": "data", "path": folder}])
        must(len(TOOL_NAMES) == 30, "Tool catalog mismatch")
        must(set(TOOL_NAMES) == set(json.loads((SOURCE.parent / "adapter/adapter.json").read_text())["connections"][1]["toolClasses"]), "Adapter catalog mismatch")

        check("ui_state", lambda: engine.execute("ui_state", {}))
        check("scene_summary", lambda: engine.execute("scene_summary", {"max_objects": 10}))
        check("ops_search", lambda: engine.execute("ops_search", {"queries": ["primitive_cube"], "limit": 5}))
        check("op_describe", lambda: engine.execute("op_describe", {"ids": ["mesh.primitive_cube_add"]}))
        check("rna_describe", lambda: engine.execute("rna_describe", {"type": "Object"}))
        check("rna_get", lambda: engine.execute("rna_get", {"path": 'objects["TomnyCube"].location'}))
        check("data_query", lambda: engine.execute("data_query", {"collection": "objects", "limit": 20}))
        check("mesh_stats", lambda: engine.execute("mesh_stats", {"objects": ["TomnyCube"]}))

        check("prop_set", lambda: engine.execute("prop_set", {"sets": [
            {"path": 'objects["TomnyCube"].location', "value": [1, 2, 3]}
        ]}))
        check("modifier", lambda: engine.execute("modifier", {"action": "add",
            "object": "TomnyCube", "type": "BEVEL", "name": "TomnyBevel",
            "props": {"width": 0.025}}))
        check("rna_get:modifier", lambda: engine.execute("rna_get", {
            "path": 'objects["TomnyCube"].modifiers["TomnyBevel"].width'
        }))
        check("material_edit", lambda: engine.execute("material_edit", {
            "action": "create", "material": "TomnyMaterial"
        }))
        check("node_graph", lambda: engine.execute("node_graph", {
            "action": "apply_spec", "graph": "shader", "owner": "TomnyMaterial",
            "spec": {"nodes": [
                {"id": "TomnyNoise", "type": "ShaderNodeTexNoise"},
                {"id": "TomnyMath", "type": "ShaderNodeMath"}],
                "links": [["TomnyNoise", 0, "TomnyMath", 0]]}
        }))
        check("material_edit:assign", lambda: engine.execute("material_edit", {
            "action": "assign", "material": "TomnyMaterial", "object": "TomnyCube"
        }))
        check("anim_edit", lambda: engine.execute("anim_edit", {
            "action": "keyframe", "object": "TomnyCube", "path": "location", "frame": 1
        }))
        check("uv_edit", lambda: engine.execute("uv_edit", {"action": "get", "object": "TomnyCube"}))
        check("physics_bake:status", lambda: engine.execute("physics_bake", {
            "action": "status", "object": "TomnyCube", "domain": "cloth"
        }))
        # Files are always created beneath this run's temporary data root.
        obj_file = os.path.join(folder, "tomni-live-asset.obj")
        check("file_export", lambda: engine.execute("file_export", {
            "format": "obj", "path": obj_file
        }))
        if os.path.isfile(obj_file):
            check("file_import", lambda: engine.execute("file_import", {
                "format": "obj", "path": obj_file
            }))
        else:
            FAILURES.append({"tool": "file_import", "error": "NO_EXPORTED_TEST_FILE"})
        check("render_settings", lambda: engine.execute("render_settings", {
            "action": "set", "width": 64, "height": 64
        }))
        check("collection_edit", lambda: engine.execute("collection_edit", {
            "action": "create", "collection": "TomnyLiveCollection"
        }))
        check("batch", lambda: engine.execute("batch", {"steps": [
            {"name": "ui_state", "arguments": {}},
            {"name": "scene_summary", "arguments": {"max_objects": 10}}
        ]}))
        check("op_call", lambda: engine.execute("op_call", {
            "operator": "mesh.primitive_uv_sphere_add",
            "props": {"segments": 8, "ring_count": 4, "radius": 1}
        }))
        check("mesh_edit", lambda: engine.execute("mesh_edit", {
            "object": "TomnyCube", "action": "from_arrays",
            "spec": {"vertices": [[0, 0, 0], [1, 0, 0], [0, 1, 0]], "faces": [[0, 1, 2]]}
        }))
        check("context_set", lambda: engine.execute("context_set", {
            "frame": 2, "active": "TomnyCube", "selected": ["TomnyCube"]
        }))
        check("checkpoint_create", lambda: engine.execute("checkpoint_create", {"label": "Live test"}))
        check("undo_mark", lambda: engine.execute("undo_mark", {"label": "Live undo mark"}))
        check("render_preview", lambda: engine.execute("render_preview", {
            "camera": "TomnyCamera", "resolution": 64, "samples": 1
        }))
        # A headless Blender run must refuse these GUI-only operations correctly.
        for name, args, expected in [
            ("viewport_capture", {"views": ["camera"]}, "NO_VIEW3D_AREA"),
            ("view_set", {"projection": "ORTHO"}, "NO_VIEW3D_AREA"),
        ]:
            try:
                engine.execute(name, args)
                FAILURES.append({"tool": name, "error": "NOT_BLOCKED_IN_BACKGROUND"})
            except ToolError as error:
                if error.code != expected:
                    FAILURES.append({"tool": name, "error": error.code})
                else:
                    RESULTS.append({"tool": name, "result": "expected_background_refusal"})

        # File import/export, full physics bake/free, undo-to and checkpoint-restore
        # require separate destructive / UI-lifecycle scenarios, never run by default.
        checked = {row["tool"].split(":")[0] for row in RESULTS}
        checked.update(row["tool"].split(":")[0] for row in FAILURES)
        not_in_headless = sorted(set(TOOL_NAMES) - checked)
        print("TOMNY_BLENDER_LIVE_RESULT " + json.dumps({
            "version": list(bpy.app.version), "checks": len(RESULTS),
            "coverage": {"tool_names": len(TOOL_NAMES), "exercised_in_headless": len(checked),
                         "not_exercised_in_headless": not_in_headless},
            "failures": FAILURES, "passed": not FAILURES
        }))
        if FAILURES:
            raise RuntimeError("TOMNY_LIVE_SMOKE_FAILED")


if __name__ == "__main__":
    run()
