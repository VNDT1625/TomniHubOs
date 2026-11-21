"""Checkpoint/undo contract test without Blender's process-reloading bpy operator.

Tests only the exact approved path, hash and flags contract. Blender real-process
reconnect/reload remains a mandatory integration test before production signing.
"""
import os
import pathlib
import sys
import tempfile
from types import SimpleNamespace

SOURCE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "addon"))
from tomni_bridge.operations import Engine, ToolError
from tomni_bridge import actions


class FileOps:
    def __init__(self):
        self.restores = []
        self.saves = []

    def save_as_mainfile(self, *_args, **kwargs):
        assert kwargs["copy"] is True
        assert kwargs["compress"] is True
        assert kwargs["check_existing"] is False
        assert kwargs["filepath"].endswith(".blend")
        self.saves.append(kwargs)
        pathlib.Path(kwargs["filepath"]).write_bytes(b"BLENDER" + b"FAKE_SCENE_DATA")
        return {"FINISHED"}

    def open_mainfile(self, *_args, **kwargs):
        assert kwargs["use_scripts"] is False
        assert kwargs["load_ui"] is False
        assert kwargs["display_file_selector"] is False
        assert kwargs["filepath"].endswith(".blend")
        self.restores.append(kwargs)
        return {"FINISHED"}


class Bpy:
    def __init__(self):
        self.ops = SimpleNamespace(wm=FileOps())


def rejected(action, code):
    try:
        action()
        raise AssertionError("Expected " + code)
    except ToolError as error:
        assert error.code == code, (error.code, code)


def run():
    policy = (SOURCE / "addon/tomni_bridge/ops-policy.json").read_bytes()
    with tempfile.TemporaryDirectory(prefix="tomni-checkpoint-smoke-") as data_root:
        bpy = Bpy()
        engine = Engine(bpy, policy, roots=[{"kind": "data", "path": data_root}])
        snapshot = actions.checkpoint_create(engine, {"label": "Before bevel"})
        assert len(snapshot["checkpoint_id"]) == 32 and snapshot["size_bytes"] > 0
        assert len(bpy.ops.wm.saves) == 1
        first_path = bpy.ops.wm.saves[-1]["filepath"]
        assert os.path.commonpath([data_root, first_path]) == data_root
        assert os.path.isfile(first_path)

        # An attacker cannot modify a stored checkpoint and still have it restored.
        pathlib.Path(first_path).write_bytes(b"BLENDER" + b"UNTRUSTED_MODIFIED")
        rejected(lambda: actions.checkpoint_restore(engine, {"checkpoint_id": snapshot["checkpoint_id"]}),
                 "CHECKPOINT_CHANGED")
        assert bpy.ops.wm.restores == []

        # New snapshots are immutable within one pairing session.
        second = actions.checkpoint_create(engine, {})
        restored = actions.checkpoint_restore(engine, {"checkpoint_id": second["checkpoint_id"]})
        assert restored["restored"] and restored["requires_scene_revalidation"]
        assert len(bpy.ops.wm.restores) == 1

        mark = actions.undo_mark(engine, {"label": "Before mesh operation"})
        assert len(mark["mark_id"]) == 32
        outcome = actions.undo_to(engine, {"mark_id": mark["mark_id"]})
        assert outcome["restored"] and len(bpy.ops.wm.restores) == 2
        rejected(lambda: actions.undo_to(engine, {"mark_id": mark["mark_id"]}), "OP_NOT_FOUND")
        rejected(lambda: actions.checkpoint_restore(engine, {"checkpoint_id": "../../out.blend"}), "BAD_REQUEST")

        unpaired = Engine(bpy, policy)
        rejected(lambda: actions.checkpoint_create(unpaired, {}), "PATH_DENIED")
        print("TOMNY_CHECKPOINT_SMOKE_OK copy=immutable hash=verified undo=tracked restores=no-scripts")


if __name__ == "__main__":
    run()
