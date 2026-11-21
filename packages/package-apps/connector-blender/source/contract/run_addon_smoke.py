"""Headless source test of Tomny Blender Bridge (does not need bpy / network)."""
import pathlib
import sys
import json
import hashlib
import hmac

SOURCE = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SOURCE / "addon"))

import tomni_bridge
from tomni_bridge.bridge import derived_key, mac, transcript
from tomni_bridge.operations import Engine, TOOL_NAMES, ToolError

assert tomni_bridge.bl_info["blender"] == (3, 6, 0)
assert len(TOOL_NAMES) == 30
assert "execute_blender_code" not in TOOL_NAMES
policy_bytes = (SOURCE / "addon/tomni_bridge/ops-policy.json").read_bytes()
assert policy_bytes == (SOURCE / "policy/ops-policy.json").read_bytes()
assert len(policy_bytes) <= 1024 * 1024

class App:
    version = (4, 2, 0)
class Utils:
    @staticmethod
    def user_resource(*_args, **_kwargs):
        return str(SOURCE / "nonexistent-test-config")
class Fake:
    app = App()
    utils = Utils()

sys.modules["bpy"] = Fake()
tomni_bridge.register()
assert tomni_bridge._server is None  # No pairing means no unauthenticated listener.

engine = Engine(Fake(), policy_bytes)
assert engine.policy is not None
for action in (lambda: engine.execute("run_python", {}),
               lambda: engine.path("outside.blend", "read")):
    try:
        action()
        raise AssertionError("unexpected approval")
    except ToolError as error:
        assert error.code in ("UNKNOWN_TOOL", "PATH_DENIED")

key = bytes.fromhex("12" * 32)
agent = derived_key(key, "agent")
cn = "a" * 64
sn = "b" * 64
expected = hmac.new(agent, transcript("server", "agent", cn, sn), hashlib.sha256).hexdigest()
assert mac(agent, "server", "agent", cn, sn) == expected
print("TOMNY_ADDON_SMOKE_OK tools=30 unpaired=blocked policy=loaded hmac=verified")
