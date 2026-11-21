/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Main-owned installer, NOT model/package-supplied Python code. It receives only paths
 * to a rehashed, staged addon and a private pairing file created by PairingService.
 * The secret itself is never an argument, response, event or log.
 */
export const BRIDGE_INSTALL_SCRIPT = `import sys
sys.dont_write_bytecode = True
import addon_utils
import hashlib
import json
import os
import shutil
import sys
import tempfile

result = {"installed": False, "enabled": False, "already": False}
try:
    import bpy
    if bpy.app.version[:2] < (3, 6):
        raise RuntimeError("BLENDER_TOO_OLD")
    args = sys.argv[sys.argv.index("--") + 1:]
    if len(args) != 4:
        raise RuntimeError("BAD_REQUEST")
    source, expected_entry, expected_policy, provision_path = args
    if not os.path.isdir(source) or os.path.islink(source):
        raise RuntimeError("POLICY_BLOCKED")
    def digest(filename):
        with open(filename, "rb") as f:
            return hashlib.sha256(f.read()).hexdigest()
    entry = os.path.join(source, "__init__.py")
    policy = os.path.join(source, "ops-policy.json")
    if digest(entry) != expected_entry or digest(policy) != expected_policy:
        raise RuntimeError("POLICY_BLOCKED")
    with open(provision_path, "r", encoding="ascii") as f:
        secret = f.read(70).strip()
    if len(secret) != 64 or any(ch not in "0123456789abcdef" for ch in secret):
        raise RuntimeError("AUTH_FAILED")
    folder = bpy.utils.user_resource("SCRIPTS", path="addons", create=True)
    target = os.path.join(folder, "tomni_bridge")
    if os.path.islink(target):
        raise RuntimeError("POLICY_BLOCKED")
    backup = target + ".tomni.bak"
    if os.path.isdir(target):
        if os.path.isdir(backup):
            raise RuntimeError("INSTALL_BACKUP_EXISTS")
        os.rename(target, backup)
    shutil.copytree(source, target, symlinks=False)
    if digest(os.path.join(target, "__init__.py")) != expected_entry or digest(
        os.path.join(target, "ops-policy.json")
    ) != expected_policy:
        raise RuntimeError("POLICY_BLOCKED")
    result["installed"] = True
    config_dir = bpy.utils.user_resource("CONFIG", path="tomni_bridge", create=True)
    if not os.path.isdir(config_dir):
        raise RuntimeError("STORE_FAILED")
    fd, tmp = tempfile.mkstemp(prefix="pairing-", dir=config_dir)
    try:
        os.chmod(tmp, 0o600)
        with os.fdopen(fd, "w", encoding="ascii") as f:
            json.dump({"secret": secret}, f)
        os.replace(tmp, os.path.join(config_dir, "pairing.json"))
    finally:
        if os.path.exists(tmp):
            os.remove(tmp)
    addon_utils.modules(refresh=True)
    if "blender_mcp" in bpy.context.preferences.addons:
        addon_utils.disable("blender_mcp", default_set=True)
    if "tomni_bridge" in bpy.context.preferences.addons:
        result["already"] = True
        result["enabled"] = True
    else:
        loaded = addon_utils.enable("tomni_bridge", default_set=True, persistent=True)
        result["enabled"] = loaded is not None
    if not result["enabled"]:
        raise RuntimeError("ADDON_NOT_ENABLED")
    bpy.ops.wm.save_userpref()
except Exception as problem:
    # Stable code only: never print a key, path, exception traceback, or input.
    result["code"] = "BLENDER_TOO_OLD" if str(problem) == "BLENDER_TOO_OLD" else "INSTALL_FAILED"
print("TOMNI_CONNECT_RESULT " + json.dumps(result))
`;
