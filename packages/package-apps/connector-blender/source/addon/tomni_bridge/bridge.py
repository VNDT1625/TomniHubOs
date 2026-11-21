"""Authenticated loopback socket for Tomny Blender Support (not the old blender_mcp add-on).

Network I/O runs on a thread; every bpy call happens on Blender's main thread in _tick().
The admin role owns roots.set/revoke and never exposes the master secret to the agent.
"""
import hashlib
import hmac
import json
import os
import queue
import secrets
import socket
import struct
import threading
import time
from .operations import Engine, ToolError, TOOL_NAMES

HOST = "127.0.0.1"
PORT = 9877
PROTOCOL = 1
MAX_INBOUND = 4 * 1024 * 1024
MAX_OUTBOUND = 8 * 1024 * 1024
MAX_BEFORE_AUTH = 4096
MAX_QUEUE = 64


def transcript(label, role, client_nonce, server_nonce):
    return "\n".join(("tomni-blender-bridge", label, "1", role, client_nonce, server_nonce)).encode("utf-8")


def mac(key, label, role, client_nonce, server_nonce):
    return hmac.new(key, transcript(label, role, client_nonce, server_nonce), hashlib.sha256).hexdigest()


def derived_key(master, role):
    return master if role == "admin" else hmac.new(master, b"agent", hashlib.sha256).digest()


def _exact(sock, number):
    buffer = bytearray()
    while len(buffer) < number:
        received = sock.recv(number - len(buffer))
        if not received:
            raise ConnectionError("closed")
        buffer.extend(received)
    return bytes(buffer)


def recv_frame(sock, limit=MAX_INBOUND):
    size = struct.unpack(">I", _exact(sock, 4))[0]
    if size < 2 or size > limit:
        raise ValueError("FRAME_TOO_LARGE")
    value = json.loads(_exact(sock, size).decode("utf-8"))
    if not isinstance(value, dict):
        raise ValueError("BAD_REQUEST")
    return value


def send_frame(sock, value):
    content = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    if len(content) > MAX_OUTBOUND:
        raise ValueError("FRAME_TOO_LARGE")
    sock.sendall(struct.pack(">I", len(content)) + content)


class Server:
    def __init__(self, bpy, secret, policy_bytes):
        if not isinstance(secret, bytes) or len(secret) != 32:
            raise ValueError("Pairing secret must have 32 bytes")
        self.bpy = bpy
        self.secret = secret
        self.policy_bytes = policy_bytes
        self.engine = Engine(bpy, policy_bytes)
        if self.engine.policy is None:
            raise ValueError("operator policy invalid")
        self.socket = None
        self.worker = None
        self.jobs = queue.Queue(MAX_QUEUE)
        self.stop_event = threading.Event()
        self.failures = 0
        self.locked_until = 0
        self.agent_lock = threading.Lock()
        self.admin_lock = threading.Lock()

    def start(self):
        listen = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
        if hasattr(socket, "SO_EXCLUSIVEADDRUSE"):
            listen.setsockopt(socket.SOL_SOCKET, socket.SO_EXCLUSIVEADDRUSE, 1)
        listen.bind((HOST, PORT))
        listen.listen(4)
        listen.settimeout(1.0)
        self.socket = listen
        self.worker = threading.Thread(target=self._accept, name="tomni-blender-bridge", daemon=True)
        self.worker.start()
        self.bpy.app.timers.register(self._tick, first_interval=0.05, persistent=True)

    def stop(self):
        self.stop_event.set()
        if self.socket:
            self.socket.close()
            self.socket = None
        while True:
            try:
                event, slot, _, _ = self.jobs.get_nowait()
                slot["error"] = "BRIDGE_DISCONNECTED"
                event.set()
            except queue.Empty:
                break

    def _accept(self):
        while not self.stop_event.is_set():
            try:
                conn, address = self.socket.accept()
            except socket.timeout:
                continue
            except OSError:
                break
            if address[0] != HOST:
                conn.close()
                continue
            threading.Thread(target=self._client, args=(conn,), daemon=True).start()

    def _authenticate(self, sock):
        if time.monotonic() < self.locked_until:
            raise ValueError("AUTH_FAILED")
        hello = recv_frame(sock, MAX_BEFORE_AUTH)
        role = hello.get("role")
        client_nonce = hello.get("client_nonce")
        if hello.get("type") != "hello" or hello.get("protocol") != PROTOCOL or role not in ("agent", "admin") or \
                not isinstance(client_nonce, str) or len(client_nonce) != 64 or \
                any(c not in "0123456789abcdef" for c in client_nonce):
            raise ValueError("AUTH_FAILED")
        key = derived_key(self.secret, role)
        server_nonce = secrets.token_hex(32)
        send_frame(sock, {"type": "challenge", "protocol": PROTOCOL, "server_nonce": server_nonce,
                          "mac": mac(key, "server", role, client_nonce, server_nonce)})
        proof = recv_frame(sock, MAX_BEFORE_AUTH)
        expected = mac(key, "client", role, client_nonce, server_nonce)
        if proof.get("type") != "proof" or not hmac.compare_digest(str(proof.get("mac", "")), expected):
            self.failures += 1
            if self.failures >= 3:
                self.locked_until = time.monotonic() + 30
                self.failures = 0
            raise ValueError("AUTH_FAILED")
        self.failures = 0
        return role

    def _ready(self):
        version = tuple(self.bpy.app.version[:3])
        if version[0] < 3 or version[0] == 3 and version[1] < 6:
            raise ValueError("BLENDER_TOO_OLD")
        return {"type": "ready", "protocol": PROTOCOL, "bridge_version": "0.1.0",
                "blender": list(version), "python": list(__import__("sys").version_info[:3]),
                "has_ui": not self.bpy.app.background,
                "caps": {"geometry_nodes": hasattr(self.bpy.data, "node_groups"),
                         "gpu_offscreen": not self.bpy.app.background},
                "ops_hash": hashlib.sha256(self.policy_bytes).hexdigest()}

    def _client(self, conn):
        active_lock = None
        try:
            conn.settimeout(3)
            role = self._authenticate(conn)
            active_lock = self.agent_lock if role == "agent" else self.admin_lock
            if not active_lock.acquire(blocking=False):
                raise ValueError("ALREADY_PAIRED")
            send_frame(conn, self._ready())
            conn.settimeout(15)
            while not self.stop_event.is_set():
                frame = recv_frame(conn)
                rid = frame.get("id")
                action = frame.get("type")
                params = frame.get("params")
                deadline = frame.get("deadline_ms", 10000)
                if not isinstance(rid, str) or len(rid) > 64 or not isinstance(params, dict) or \
                        not isinstance(deadline, int) or not (1 <= deadline <= 900000):
                    raise ValueError("BAD_REQUEST")
                if role == "admin":
                    if action not in ("roots.set", "grant.once", "revoke", "get_info"):
                        raise ValueError("POLICY_BLOCKED")
                elif action not in TOOL_NAMES and action != "get_info":
                    raise ValueError("UNKNOWN_TOOL")
                if action == "get_info":
                    send_frame(conn, {"id": rid, "ok": True, "result": self._ready()})
                    continue
                event = threading.Event()
                slot = {}
                try:
                    self.jobs.put_nowait((event, slot, (role, action, params), time.monotonic() + deadline / 1000))
                except queue.Full:
                    send_frame(conn, {"id": rid, "ok": False, "error": {"code": "QUEUE_FULL", "message": "Busy"}})
                    continue
                if not event.wait(min(deadline / 1000, 900)):
                    send_frame(conn, {"id": rid, "ok": False,
                                      "error": {"code": "TIMEOUT_RUNNING", "message": "Blender did not finish"}})
                    continue
                if "error" in slot:
                    send_frame(conn, {"id": rid, "ok": False, "error": {"code": slot["error"], "message": slot["error"]}})
                else:
                    send_frame(conn, {"id": rid, "ok": True, "result": slot.get("result")})
        except (OSError, ValueError, ConnectionError, json.JSONDecodeError, UnicodeError):
            pass
        finally:
            if active_lock is not None:
                try:
                    active_lock.release()
                except RuntimeError:
                    pass
            conn.close()

    def _tick(self):
        if self.stop_event.is_set():
            return None
        for _ in range(8):
            try:
                event, slot, job, deadline = self.jobs.get_nowait()
            except queue.Empty:
                break
            try:
                if time.monotonic() > deadline:
                    raise ToolError("TIMEOUT_QUEUED")
                role, action, params = job
                if role == "admin":
                    if action == "roots.set":
                        if set(params) != {"roots"}:
                            raise ToolError("BAD_REQUEST")
                        self.engine.set_roots(params["roots"])
                        slot["result"] = {"roots": len(self.engine.roots)}
                    elif action == "grant.once":
                        # Outside-root exceptions must use a separate per-job trusted
                        # admin grant implementation. Never silently treat them as global.
                        raise ToolError("PATH_DENIED")
                    elif action == "revoke":
                        # Revocation must survive Blender restart, not merely stop this listener.
                        # A stale pairing file would reopen the same admin/agent credentials.
                        config_dir = self.bpy.utils.user_resource(
                            "CONFIG", path="tomni_bridge", create=False)
                        if not isinstance(config_dir, str) or not os.path.isabs(config_dir):
                            raise ToolError("STORE_FAILED")
                        pairing_file = os.path.join(config_dir, "pairing.json")
                        if os.path.islink(config_dir) or os.path.islink(pairing_file):
                            raise ToolError("POLICY_BLOCKED")
                        if os.path.exists(pairing_file):
                            if not os.path.isfile(pairing_file):
                                raise ToolError("STORE_FAILED")
                            try:
                                os.unlink(pairing_file)
                            except OSError:
                                raise ToolError("STORE_FAILED")
                        self.secret = bytes(32)
                        slot["result"] = {"revoked": True}
                        self.stop()
                    else:
                        raise ToolError("POLICY_BLOCKED")
                else:
                    slot["result"] = self.engine.execute(action, params)
            except ToolError as exc:
                slot["error"] = exc.code
            except (ValueError, AttributeError, TypeError, RuntimeError):
                slot["error"] = "OP_ERROR"
            except Exception:
                slot["error"] = "INTERNAL"
            finally:
                event.set()
        return 0.05
