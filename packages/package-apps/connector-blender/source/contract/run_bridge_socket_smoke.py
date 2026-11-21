"""Local authenticated-bridge smoke test without a Blender installation.

Exercises the real add-on socket and Main-equivalent HMAC messages, both roles, tool
dispatch, approved roots, and malformed/unauthorized request refusal. Run with:
  python -B packages/package-apps/connector-blender/source/contract/run_bridge_socket_smoke.py
"""
import pathlib
import subprocess
import os
import socket
import struct
import json
import hmac
import hashlib
import tempfile
import threading
import time
import sys

ROOT = pathlib.Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "addon"))
from tomni_bridge import bridge
from tomni_bridge.bridge import Server, derived_key, mac


class FakeScene:
    name = "Smoke scene"
    frame_current = 12
    objects = []


class FakeContext:
    active_object = None
    selected_objects = []
    scene = FakeScene()
    workspace = None
    mode = "OBJECT"


class FakeData:
    node_groups = []


class FakeApp:
    version = (4, 2, 1)
    background = True

    class timers:
        @staticmethod
        def register(fn, **_kwargs):
            def loop():
                while True:
                    if fn() is None:
                        return
                    time.sleep(0.01)
            threading.Thread(target=loop, daemon=True).start()


class FakeProperty:
    identifier = "size"
    type = "FLOAT"
    subtype = "NONE"


class FakeOp:
    def get_rna_type(self):
        return type("FakeRNA", (), {"properties": [FakeProperty()]})()

    def poll(self):
        return True

    def __call__(self, *_args, **_kwargs):
        return {"FINISHED"}


class FakeWmOps:
    def save_as_mainfile(self, *_args, **kwargs):
        assert kwargs.get("copy") is True
        pathlib.Path(kwargs["filepath"]).write_bytes(b"BLENDER" + b"SOCKET_SMOKE_CHECKPOINT")
        return {"FINISHED"}

    def open_mainfile(self, *_args, **kwargs):
        assert kwargs.get("use_scripts") is False and kwargs.get("load_ui") is False
        return {"FINISHED"}


class FakeOps:
    mesh = type("FakeMeshOps", (), {"primitive_cube_add": FakeOp()})()
    wm = FakeWmOps()


class FakeUtils:
    pairing_dir = None

    @staticmethod
    def user_resource(_section, path, create=False):
        assert path == "tomni_bridge" and not create
        return FakeUtils.pairing_dir


class FakeBpy:
    app = FakeApp()
    data = FakeData()
    context = FakeContext()
    ops = FakeOps()
    utils = FakeUtils()


def send(sock, value):
    raw = json.dumps(value).encode("utf-8")
    sock.sendall(struct.pack(">I", len(raw)) + raw)


def take(sock):
    size = struct.unpack(">I", exact(sock, 4))[0]
    assert 0 < size < 4 * 1024 * 1024
    return json.loads(exact(sock, size))


def exact(sock, n):
    data = bytearray()
    while len(data) < n:
        block = sock.recv(n - len(data))
        if not block:
            raise ConnectionError("bridge closed unexpectedly")
        data.extend(block)
    return bytes(data)


def connect(port, secret, role):
    client = socket.create_connection(("127.0.0.1", port), timeout=4)
    client.settimeout(4)
    nonce = "a" * 64 if role == "agent" else "c" * 64
    send(client, {"type": "hello", "protocol": 1, "role": role, "client_nonce": nonce})
    challenge = take(client)
    assert challenge["type"] == "challenge"
    key = derived_key(secret, role)
    expected = mac(key, "server", role, nonce, challenge["server_nonce"])
    assert hmac.compare_digest(expected, challenge["mac"]), "server HMAC mismatch"
    send(client, {"type": "proof",
                  "mac": mac(key, "client", role, nonce, challenge["server_nonce"])})
    ready = take(client)
    assert ready["type"] == "ready" and ready["blender"] == [4, 2, 1]
    assert ready["protocol"] == 1
    return client


def request(client, ident, action, params):
    send(client, {"id": ident, "type": action, "params": params, "deadline_ms": 3000})
    return take(client)


def run():
    policy = (ROOT / "addon" / "tomni_bridge" / "ops-policy.json").read_bytes()
    secret = bytes([37] * 32)
    previous = bridge.PORT
    bridge.PORT = 0  # ask OS for a loopback-only ephemeral port
    server = Server(FakeBpy(), secret, policy)
    try:
        server.start()
        port = server.socket.getsockname()[1]
        with tempfile.TemporaryDirectory(prefix="tomni-blender-contract-") as data_root:
            admin = connect(port, secret, "admin")
            try:
                sent = request(admin, "adm-1", "roots.set", {"roots": [{"kind": "data", "path": data_root}]})
                assert sent["ok"] is True and sent["result"]["roots"] == 1, sent
                identity = request(admin, "adm-2", "get_info", {})
                assert identity["ok"] and identity["result"]["protocol"] == 1
            finally:
                admin.close()

            agent = connect(port, secret, "agent")
            try:
                state = request(agent, "agt-1", "ui_state", {})
                assert state["ok"] and state["result"]["frame"] == 12, state
                summary = request(agent, "agt-2", "scene_summary", {"max_objects": 4})
                assert summary["ok"] and summary["result"]["scene"] == "Smoke scene", summary
                # A model cannot issue admin roots.set, even with a valid agent key.
                send(agent, {"id": "agt-3", "type": "roots.set", "params": {"roots": []}, "deadline_ms": 3000})
                agent.settimeout(2)
                assert agent.recv(1) == b"", "agent was allowed to issue admin action"
            finally:
                agent.close()

            # Wrong proof is rejected, not granted a ready frame.
            attacker = socket.create_connection(("127.0.0.1", port), timeout=4)
            attacker.settimeout(4)
            try:
                send(attacker, {"type": "hello", "protocol": 1, "role": "admin", "client_nonce": "f" * 64})
                assert take(attacker)["type"] == "challenge"
                send(attacker, {"type": "proof", "mac": "0" * 64})
                assert attacker.recv(1) == b""
            finally:
                attacker.close()

            # Exercise the actual Node MCP client's HMAC and framed request against the Python bridge.
            child = subprocess.run(
                ["node", str(ROOT / "contract" / "run_node_bridge_smoke.mjs")],
                env={**os.environ, "TOMNY_BRIDGE_SMOKE_AGENT_KEY": derived_key(secret, "agent").hex(),
                     "TOMNY_BRIDGE_SMOKE_PORT": str(port)},
                timeout=10, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
                check=False,
            )
            assert child.returncode == 0, "Node MCP bridge request failed: " + child.stderr[:400]
            assert "TOMNY_NODE_BRIDGE_OK" in child.stdout, child.stdout[:400]

            # Revoking Main's admin role must delete the persisted addon key and close its port.
            pairing_file = pathlib.Path(data_root, "pairing.json")
            pairing_file.write_text(json.dumps({"secret": secret.hex()}), encoding="utf-8")
            FakeUtils.pairing_dir = data_root
            admin = connect(port, secret, "admin")
            try:
                revoked = request(admin, "adm-revoke", "revoke", {})
                assert revoked["ok"] and revoked["result"]["revoked"], revoked
            finally:
                admin.close()
            assert not pairing_file.exists(), "revoke left active pairing credentials on disk"
            assert server.stop_event.is_set(), "revoke did not stop bridge"
        print("TOMNY_BRIDGE_SOCKET_OK roles=2 hmac=verified reads=3 roots=approved escalation=blocked cross_language=node")
    finally:
        server.stop()
        bridge.PORT = previous


if __name__ == "__main__":
    run()
