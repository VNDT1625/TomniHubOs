"""Tomny Blender Bridge add-on, delivered only with the Tomny Blender Support package.

No updater, telemetry, arbitrary Python execution, remote downloads, or third-party services.
"""
bl_info = {
    "name": "Tomny Blender Bridge",
    "author": "Tomny",
    "version": (0, 1, 0),
    "blender": (3, 6, 0),
    "location": "Preferences > Add-ons",
    "description": "Local authenticated bridge for Tomny Blender Support",
    "category": "Development",
}

import json
import os
import pathlib
from .bridge import Server

_server = None


def _secret_from_user_config(bpy):
    folder = bpy.utils.user_resource("CONFIG", path="tomni_bridge", create=False)
    path = os.path.join(folder, "pairing.json")
    try:
        if os.path.islink(path) or os.path.getsize(path) > 1024:
            return None
        # The pairing file is created by Main during the approved Connect transaction.
        with open(path, "r", encoding="utf-8") as stream:
            config = json.load(stream)
        if not isinstance(config, dict) or set(config) != {"secret"}:
            return None
        value = config["secret"]
        if not isinstance(value, str) or len(value) != 64:
            return None
        return bytes.fromhex(value)
    except (OSError, ValueError, TypeError):
        return None


def register():
    global _server
    import bpy
    if tuple(bpy.app.version[:2]) < (3, 6):
        raise RuntimeError("BLENDER_TOO_OLD")
    if _server is not None:
        return
    master = _secret_from_user_config(bpy)
    if master is None:
        # A package install alone must not create an open or unauthenticated socket.
        return
    policy_file = pathlib.Path(__file__).with_name("ops-policy.json")
    if policy_file.is_symlink():
        raise RuntimeError("POLICY_BLOCKED")
    data = policy_file.read_bytes()
    if len(data) > 1024 * 1024:
        raise RuntimeError("POLICY_BLOCKED")
    server = Server(bpy, master, data)
    server.start()
    _server = server


def unregister():
    global _server
    if _server is not None:
        _server.stop()
        _server = None
