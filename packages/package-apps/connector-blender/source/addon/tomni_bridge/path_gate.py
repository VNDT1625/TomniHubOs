"""Python mirror of the Tomni Blender path gate.

Mirrors packages/desktop/src/process/connectors/blender/policy/pathSyntax.ts, pathResolver.ts and pathGate.ts
(design docs/platform/blender-full-control-design.md section 3.9, task T6). The add-on vendors this file (task T4) and
enforces the same rules a second time inside Blender. Both copies must give every answer in path-gate-vectors.json;
run_path_gate_vectors.py checks this one, and the TypeScript tests check the other against the same file.

Standard library only, Python 3.10 compatible (the version Blender 3.6 ships), no bpy, no network.
Lengths count UTF-16 code units, like the TypeScript side, so both agree on astral characters.
"""

import os
import re

MAX_PATH_INPUT_CHARS = 4096
MAX_PATH_SEGMENT_CHARS = 255

SCRIPT_EXTENSIONS = frozenset(
    "py pyc pyo pyw pyd bat cmd ps1 psm1 vbs wsf sh exe dll so dylib msi scr com lnk jar".split()
)
_WINDOWS_DEVICE_NAMES = frozenset(["CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$"])
_WINDOWS_NUMBERED_DEVICE = re.compile("(?:COM|LPT)[1-9¹²³]")


def _units(text):
    """Length in UTF-16 code units."""
    return len(text.encode("utf-16-le")) // 2


def _deny(reason):
    return {"ok": False, "reason": reason}


def _has_control_character(value):
    for char in value:
        code = ord(char)
        if code < 0x20 or code == 0x7F:
            return True
    return False


def _is_windows_device_name(segment):
    stem = segment.split(".")[0].rstrip(" ").upper()
    return stem in _WINDOWS_DEVICE_NAMES or _WINDOWS_NUMBERED_DEVICE.fullmatch(stem) is not None


def _parse_windows(raw, base):
    slashed = raw.replace("/", "\\")
    if re.match(r"\\\\[?.](?:\\|\Z)", slashed) or slashed.startswith("\\??\\"):
        return _deny("device-namespace")
    if slashed.startswith("\\\\"):
        return _deny("unc")
    drive = re.match(r"([A-Za-z]):", slashed)
    if drive is None:
        if slashed.startswith("\\"):
            return _deny("drive-relative")
        if base is None:
            return _deny("relative-no-base")
        return _parse_windows(base + "\\" + raw, None)
    if len(slashed) < 3 or slashed[2] != "\\":
        return _deny("drive-relative")
    rest = slashed[3:]
    if ":" in rest:
        return _deny("stream")
    if re.search(r'[<>"|?*]', rest):
        return _deny("illegal-char")
    segments = []
    for segment in rest.split("\\"):
        if segment == "" or segment == ".":
            continue
        if segment == "..":
            return _deny("traversal")
        if _units(segment) > MAX_PATH_SEGMENT_CHARS:
            return _deny("invalid")
        if re.search(r"[. ]\Z", segment):
            return _deny("trailing-dot-space")
        if _is_windows_device_name(segment):
            return _deny("device-name")
        segments.append(segment)
    return {"ok": True, "path": drive.group(1).upper() + ":\\" + "\\".join(segments)}


def _parse_posix(raw, base):
    if raw.startswith("//"):
        return _deny("blender-relative")
    if not raw.startswith("/"):
        if base is None:
            return _deny("relative-no-base")
        return _parse_posix(base.rstrip("/") + "/" + raw, None)
    segments = []
    for segment in raw.split("/"):
        if segment == "" or segment == ".":
            continue
        if segment == "..":
            return _deny("traversal")
        if _units(segment) > MAX_PATH_SEGMENT_CHARS:
            return _deny("invalid")
        segments.append(segment)
    return {"ok": True, "path": "/" + "/".join(segments)}


def parse_path_syntax(raw, platform, base=None):
    """Normalises one path to an absolute spelling or refuses it. Returns {"ok": True, "path"} or {"ok": False, "reason"}."""
    if not isinstance(raw, str) or raw == "" or _units(raw) > MAX_PATH_INPUT_CHARS:
        return _deny("invalid")
    if _has_control_character(raw):
        return _deny("invalid")
    return _parse_windows(raw, base) if platform == "win32" else _parse_posix(raw, base)


def fold_path(value, platform):
    return value.upper().lower() if platform == "win32" else value


def separator_of(platform):
    return "\\" if platform == "win32" else "/"


def is_inside_path(child, root, platform):
    c = fold_path(child, platform)
    r = fold_path(root, platform)
    if c == r:
        return True
    sep = separator_of(platform)
    return c.startswith(r if r.endswith(sep) else r + sep)


def extension_of(normalized, platform):
    sep = separator_of(platform)
    name = normalized[normalized.rfind(sep) + 1 :]
    dot = name.rfind(".")
    return "" if dot <= 0 else name[dot + 1 :].lower()


def has_script_extension(normalized, platform):
    return extension_of(normalized, platform) in SCRIPT_EXTENSIONS


def strip_extended_prefix(value):
    return value[4:] if re.match(r"\\\\\?\\[A-Za-z]:\\", value) else value


def check_resolved_syntax(resolved, platform):
    return parse_path_syntax(strip_extended_prefix(resolved) if platform == "win32" else resolved, platform)


def _split_parent(value, platform):
    sep = separator_of(platform)
    trimmed = value[:-1] if len(value) > 1 and value.endswith(sep) else value
    cut = trimmed.rfind(sep)
    if cut < 0:
        return None
    name = trimmed[cut + 1 :]
    if name == "":
        return None
    parent = sep if cut == 0 else trimmed[:cut]
    if platform == "win32" and re.fullmatch(r"[A-Za-z]:", parent):
        parent = parent + sep
    return parent, name


def create_fs_resolver(platform):
    """Resolver backed by the real disk: resolves the deepest existing ancestor, appends the missing tail.

    A dangling link is refused (writing through it would create its target wherever it points). Returns
    {"canonical", "exists": file|dir|other|none} or None for "cannot be resolved safely".
    """
    sep = separator_of(platform)

    def resolve(normalized):
        current = normalized
        tail = []
        for _ in range(65):
            try:
                real = os.path.realpath(current, strict=True)
            except FileNotFoundError:
                if os.path.lexists(current):
                    return None
                split = _split_parent(current, platform)
                if split is None:
                    return None
                tail.insert(0, split[1])
                current = split[0]
                continue
            except (OSError, RuntimeError, ValueError):
                return None
            if platform == "win32":
                real = strip_extended_prefix(real)
                if re.match(r"[a-z]:", real):
                    real = real[0].upper() + real[1:]
            if tail:
                if not os.path.isdir(real):
                    return None
                joined = real if real.endswith(sep) else real + sep
                return {"canonical": joined + sep.join(tail), "exists": "none"}
            if os.path.isfile(real):
                kind = "file"
            elif os.path.isdir(real):
                kind = "dir"
            else:
                kind = "other"
            return {"canonical": real, "exists": kind}
        return None

    return resolve


def _same_path(left, right, platform):
    return is_inside_path(left, right, platform) and is_inside_path(right, left, platform)


def _zone_refuses(canonical, config):
    platform = config["platform"]
    for zone in config["zones"]:
        if not is_inside_path(canonical, zone, platform):
            continue
        covered = any(
            is_inside_path(canonical, root["path"], platform)
            and is_inside_path(root["path"], zone, platform)
            and not _same_path(root["path"], zone, platform)
            for root in config["roots"]
        )
        if not covered:
            return True
    return False


def _class_of(action):
    if action == "read":
        return "read"
    return "destructive" if action == "overwrite" else "write"


def _denied(reason):
    return {"decision": "deny", "code": "PATH_DENIED", "reason": reason}


def check_path(config, request):
    """config: {"platform", "roots": [{"kind", "path"}], "zones": [...], "resolver": callable}.

    request: {"path", "action": read|write|overwrite|link, "base"?, "automation"?}. Returns the same verdict dictionaries
    as the TypeScript gate: allow / ask / deny.
    """
    platform = config["platform"]
    syntax = parse_path_syntax(request.get("path"), platform, request.get("base"))
    if not syntax["ok"]:
        return _denied(syntax["reason"])
    if has_script_extension(syntax["path"], platform):
        return _denied("script-extension")
    try:
        resolved = config["resolver"](syntax["path"])
    except Exception:  # a resolver failure must refuse, never allow
        return _denied("unresolvable")
    if resolved is None:
        return _denied("unresolvable")
    real = check_resolved_syntax(resolved["canonical"], platform)
    if not real["ok"]:
        return _denied(real["reason"])
    canonical = real["path"]
    if has_script_extension(canonical, platform):
        return _denied("script-extension")
    if _zone_refuses(canonical, config):
        return _denied("zone")

    hit = next((root for root in config["roots"] if is_inside_path(canonical, root["path"], platform)), None)
    action = request.get("action")
    if action == "write":
        if resolved["exists"] == "dir":
            return _denied("is-directory")
        if resolved["exists"] == "file":
            action = "overwrite"
    if hit is not None:
        if action == "overwrite" and resolved["exists"] == "dir":
            return _denied("is-directory")
        return {"decision": "allow", "path": canonical, "root": hit["kind"], "minClass": _class_of(action)}

    if any(is_inside_path(syntax["path"], root["path"], platform) for root in config["roots"]):
        return _denied("link-escape")
    if action == "link":
        return _denied("link-outside-root")
    if action == "overwrite" and resolved["exists"] == "dir":
        return _denied("is-directory")
    if request.get("automation") is True:
        return {"decision": "deny", "code": "AUTOMATION_REFUSED", "reason": "outside-root"}
    return {"decision": "ask", "path": canonical, "action": action, "minClass": _class_of(action)}
