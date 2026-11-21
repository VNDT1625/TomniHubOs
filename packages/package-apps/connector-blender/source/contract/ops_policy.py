"""Python mirror of the Tomni Blender operator policy.

Mirrors packages/desktop/src/process/connectors/blender/policy/opsPolicyLoader.ts and opsClassifier.ts (design
docs/platform/blender-full-control-design.md section 5.3, task T5). The add-on vendors this file (task T4) next to a copy
of source/policy/ops-policy.json and enforces the policy a second time inside Blender. Both copies must give every
answer in ops-policy-vectors.json; run_ops_policy_vectors.py checks this one, and the TypeScript tests check the other
against the same file.

Standard library only, Python 3.10 compatible (the version Blender 3.6 ships), no bpy, no network. Decision dictionaries
use the same camelCase keys as the TypeScript type `OperatorDecision`.
"""

import hashlib
import json
import math
import re

POLICY_CLASSES = ("read", "write", "write-files", "destructive", "code-exec", "blocked")
POLICY_CLASS_RANK = {name: index for index, name in enumerate(POLICY_CLASSES)}
POLICY_CONNECTOR_CLASS = {
    "read": "read",
    "write": "write",
    "write-files": "write",
    "destructive": "destructive",
    "code-exec": "code-execution",
    "blocked": "deny",
}

MAX_POLICY_BYTES = 1024 * 1024
MAX_ENTRIES = 4096
MAX_RULES = 256
MAX_PARAMS = 256
MAX_INDEX_PROPS = 512

OP_ID_PATTERN = re.compile(r"[a-z][a-z0-9_]{0,63}\.[a-z][a-z0-9_]{0,63}")
PARAM_NAME_PATTERN = re.compile(r"[a-z][a-z0-9_]{0,63}")
_MODULE_PATTERN = re.compile(r"[a-z][a-z0-9_]{0,63}")
_PREFIX_PATTERN = re.compile(r"[a-z][a-z0-9_]{0,63}\.[a-z0-9_]{0,64}")
_SUFFIX_PATTERN = re.compile(r"_[a-z0-9_]{1,32}")
_RULE_ID_PATTERN = re.compile(r"[a-z][a-z0-9-]{0,47}")
_SUBTYPE_PATTERN = re.compile(r"[A-Z][A-Z0-9_]{0,31}")
_RNA_PATH_PATTERN = re.compile(r"[A-Za-z_][A-Za-z0-9_.]{0,127}")

_MISSING = object()  # a key that is absent; an explicit null is a value and is rejected
POLICY_ACTIONS = ("read", "write", "overwrite", "link")
_RULE_CODES = ("POLICY_BLOCKED", "MODAL_NOT_SUPPORTED")
_TOP_LEVEL_KEYS = frozenset(
    "schema policy_version status blocked overrides namespaces raise_prefixes modal rna path_actions "
    "param_rules autorun_sensitive".split()
)
_RULE_KEYS = frozenset("id ops prefixes param when raise_to code implicit_paths reason".split())

DEFAULT_RNA = {
    "path_subtypes": ["FILE_PATH", "DIR_PATH", "FILE_NAME"],
    "path_param_names": ["filepath", "directory", "filename", "files", "path"],
    "path_param_suffixes": ["_filepath", "_path", "_dir", "_directory", "_filename"],
    "code_param_names": ["expression", "script", "code", "command", "python", "python_code", "source_code"],
    "path_min_class": "write-files",
}


def policy_sha256(data):
    """SHA-256 of the signed bytes, lowercase hex."""
    return hashlib.sha256(data).hexdigest()


def _is_number(value):
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _is_integer(value):
    if isinstance(value, bool):
        return False
    if isinstance(value, int):
        return True
    return isinstance(value, float) and math.isfinite(value) and value.is_integer()


def _is_scalar(value):
    return isinstance(value, (str, bool)) or _is_number(value)


def _matches(pattern, value):
    return isinstance(value, str) and pattern.fullmatch(value) is not None


class ParamRule:
    __slots__ = ("id", "ops", "prefixes", "param", "when_kind", "when_value", "raise_to", "code", "implicit_paths", "reason")

    def __init__(self, **fields):
        for name in self.__slots__:
            setattr(self, name, fields[name])


class OpsPolicy:
    """The validated, indexed policy. Build it with parse_ops_policy."""

    def __init__(self, **fields):
        for name, value in fields.items():
            setattr(self, name, value)


def parse_ops_policy(raw):
    """Validates a parsed policy document. Returns {"ok": True, "policy": OpsPolicy} or {"ok": False, "errors": [...]}."""
    errors = []

    def fail(message):
        if len(errors) < 50:
            errors.append(message)

    if not isinstance(raw, dict):
        return {"ok": False, "errors": ["policy is not an object"]}
    for key in raw:
        if key not in _TOP_LEVEL_KEYS:
            fail("unknown key: " + str(key))
    if not _is_integer(raw.get("schema")) or raw.get("schema") != 1:
        fail("schema must be 1")
    version = raw.get("policy_version")
    if not _is_integer(version) or version < 1 or version > 1000000:
        fail("policy_version must be a positive integer")
    if "status" in raw and not isinstance(raw["status"], dict):
        fail("status must be an object")

    def string_list(value, pattern, where):
        if value is _MISSING:
            return []
        if not isinstance(value, list) or len(value) > MAX_ENTRIES:
            fail(where + " must be a list of at most " + str(MAX_ENTRIES))
            return []
        seen = set()
        out = []
        for item in value:
            if not _matches(pattern, item):
                fail(where + " has an invalid entry")
                continue
            if item in seen:
                fail(where + " repeats " + item)
            seen.add(item)
            out.append(item)
        return out

    def class_map(value, key_pattern, where):
        out = {}
        if value is _MISSING:
            return out
        if not isinstance(value, dict) or len(value) > MAX_ENTRIES:
            fail(where + " must be an object of at most " + str(MAX_ENTRIES) + " entries")
            return out
        for key, cls in value.items():
            if not _matches(key_pattern, key):
                fail(where + " has an invalid key")
            elif not isinstance(cls, str) or cls not in POLICY_CLASS_RANK:
                fail(where + "." + key + " has an unknown class")
            else:
                out[key] = cls
        return out

    def section(value, allowed, where):
        if value is _MISSING:
            return {}
        if not isinstance(value, dict):
            fail(where + " must be an object")
            return {}
        for key in value:
            if key not in allowed:
                fail(where + " has unknown key " + str(key))
        return value

    blocked_section = section(raw.get("blocked", _MISSING), ("exact", "prefix"), "blocked")
    blocked_exact = string_list(blocked_section.get("exact", _MISSING), OP_ID_PATTERN, "blocked.exact")
    blocked_prefixes = string_list(blocked_section.get("prefix", _MISSING), _PREFIX_PATTERN, "blocked.prefix")

    overrides = class_map(raw.get("overrides", _MISSING), OP_ID_PATTERN, "overrides")
    namespaces = class_map(raw.get("namespaces", _MISSING), _MODULE_PATTERN, "namespaces")
    raise_map = class_map(raw.get("raise_prefixes", _MISSING), _PREFIX_PATTERN, "raise_prefixes")

    for op_id in overrides:
        if op_id in blocked_exact or any(op_id.startswith(prefix) for prefix in blocked_prefixes):
            fail("overrides." + op_id + " is already blocked")

    modal_section = section(raw.get("modal", _MISSING), ("exact", "prefix"), "modal")
    modal_exact = string_list(modal_section.get("exact", _MISSING), OP_ID_PATTERN, "modal.exact")
    modal_prefixes = string_list(modal_section.get("prefix", _MISSING), _PREFIX_PATTERN, "modal.prefix")

    rna = section(
        raw.get("rna", _MISSING),
        ("path_subtypes", "path_param_names", "path_param_suffixes", "code_param_names", "path_min_class"),
        "rna",
    )

    def rna_list(key, pattern):
        if key not in rna:
            return list(DEFAULT_RNA[key])
        return string_list(rna[key], pattern, "rna." + key)

    path_subtypes = rna_list("path_subtypes", _SUBTYPE_PATTERN)
    path_param_names = rna_list("path_param_names", PARAM_NAME_PATTERN)
    path_param_suffixes = rna_list("path_param_suffixes", _SUFFIX_PATTERN)
    code_param_names = rna_list("code_param_names", PARAM_NAME_PATTERN)
    path_min_class = DEFAULT_RNA["path_min_class"]
    if "path_min_class" in rna:
        candidate = rna["path_min_class"]
        if not isinstance(candidate, str) or candidate not in POLICY_CLASS_RANK or candidate == "read":
            fail("rna.path_min_class must be write or higher")
        else:
            path_min_class = candidate

    path_section = section(raw.get("path_actions", _MISSING), ("default", "exact", "prefix"), "path_actions")
    path_action_default = "write"
    if "default" in path_section:
        if isinstance(path_section["default"], str) and path_section["default"] in POLICY_ACTIONS:
            path_action_default = path_section["default"]
        else:
            fail("path_actions.default is not an action")

    def action_map(value, key_pattern, where):
        out = {}
        if value is _MISSING:
            return out
        if not isinstance(value, dict) or len(value) > MAX_ENTRIES:
            fail(where + " must be an object of at most " + str(MAX_ENTRIES) + " entries")
            return out
        for key, action in value.items():
            if not _matches(key_pattern, key):
                fail(where + " has an invalid key")
            elif not isinstance(action, str) or action not in POLICY_ACTIONS:
                fail(where + "." + key + " is not an action")
            else:
                out[key] = action
        return out

    path_actions_exact = action_map(path_section.get("exact", _MISSING), OP_ID_PATTERN, "path_actions.exact")
    path_actions_prefix = action_map(path_section.get("prefix", _MISSING), _PREFIX_PATTERN, "path_actions.prefix")

    autorun_sensitive = string_list(raw.get("autorun_sensitive", _MISSING), OP_ID_PATTERN, "autorun_sensitive")

    def parse_condition(value, where):
        if not isinstance(value, dict) or len(value) != 1:
            fail(where + ".when must have exactly one condition")
            return None
        key = next(iter(value))
        operand = value[key]
        if key == "equals" and _is_scalar(operand):
            return ("equals", operand)
        if key == "in" and isinstance(operand, list) and 1 <= len(operand) <= 32 and all(_is_scalar(v) for v in operand):
            return ("in", list(operand))
        if key == "not_falsy" and operand is True:
            return ("not_falsy", None)
        if key == "missing" and operand is True:
            return ("missing", None)
        fail(where + ".when is not a valid condition")
        return None

    param_rules = []
    rules_raw = raw.get("param_rules", _MISSING)
    if rules_raw is not _MISSING:
        if not isinstance(rules_raw, list) or len(rules_raw) > MAX_RULES:
            fail("param_rules must be a list of at most " + str(MAX_RULES))
        else:
            ids = set()
            for position, entry in enumerate(rules_raw):
                where = "param_rules[" + str(position) + "]"
                if not isinstance(entry, dict):
                    fail(where + " must be an object")
                    continue
                for key in entry:
                    if key not in _RULE_KEYS:
                        fail(where + " has unknown key " + str(key))
                rule_id = entry.get("id")
                if not _matches(_RULE_ID_PATTERN, rule_id):
                    fail(where + ".id is invalid")
                elif rule_id in ids:
                    fail(where + ".id repeats " + rule_id)
                else:
                    ids.add(rule_id)
                ops = string_list(entry.get("ops", _MISSING), OP_ID_PATTERN, where + ".ops")
                prefixes = string_list(entry.get("prefixes", _MISSING), _PREFIX_PATTERN, where + ".prefixes")
                if not ops and not prefixes:
                    fail(where + " names no operator")
                param = entry.get("param")
                if not _matches(PARAM_NAME_PATTERN, param):
                    fail(where + ".param is invalid")
                when = parse_condition(entry.get("when"), where)
                raise_to = entry.get("raise_to")
                raise_ok = isinstance(raise_to, str) and raise_to in POLICY_CLASS_RANK
                if not raise_ok:
                    fail(where + ".raise_to is not a class")
                code = None
                if "code" in entry:
                    if raise_to != "blocked":
                        fail(where + ".code needs raise_to blocked")
                    elif isinstance(entry["code"], str) and entry["code"] in _RULE_CODES:
                        code = entry["code"]
                    else:
                        fail(where + ".code is not allowed")
                implicit_paths = string_list(entry.get("implicit_paths", _MISSING), _RNA_PATH_PATTERN, where + ".implicit_paths")
                reason = entry.get("reason")
                if not isinstance(reason, str) or len(reason) == 0 or len(reason) > 200:
                    fail(where + ".reason must be 1 to 200 characters")
                if _matches(_RULE_ID_PATTERN, rule_id) and when is not None and raise_ok and _matches(PARAM_NAME_PATTERN, param):
                    param_rules.append(
                        ParamRule(
                            id=rule_id,
                            ops=frozenset(ops),
                            prefixes=tuple(sorted(prefixes)),
                            param=param,
                            when_kind=when[0],
                            when_value=when[1],
                            raise_to=raise_to,
                            code=code,
                            implicit_paths=tuple(implicit_paths),
                            reason=reason if isinstance(reason, str) else "",
                        )
                    )

    if errors:
        return {"ok": False, "errors": errors}

    policy = OpsPolicy(
        policy_version=int(version),
        blocked_exact=frozenset(blocked_exact),
        blocked_prefixes=tuple(sorted(blocked_prefixes)),
        overrides=dict(overrides),
        namespaces=dict(namespaces),
        raise_prefixes=tuple(sorted(raise_map.items())),
        modal_exact=frozenset(modal_exact),
        modal_prefixes=tuple(sorted(modal_prefixes)),
        path_subtypes=frozenset(path_subtypes),
        path_param_names=frozenset(path_param_names),
        path_param_suffixes=tuple(path_param_suffixes),
        code_param_names=frozenset(code_param_names),
        path_min_class=path_min_class,
        path_action_default=path_action_default,
        path_actions_exact=dict(path_actions_exact),
        path_actions_prefix=tuple(sorted(path_actions_prefix.items(), key=lambda pair: (-len(pair[0]), pair[0]))),
        param_rules=tuple(param_rules),
        autorun_sensitive=frozenset(autorun_sensitive),
    )
    return {"ok": True, "policy": policy}


def _reject_constant(name):
    raise ValueError("non-finite number " + name)


def load_ops_policy(data):
    """Decodes (strict UTF-8, no byte order mark), parses and validates the signed bytes; returns the SHA-256 too."""
    if isinstance(data, str):
        data = data.encode("utf-8")
    if len(data) == 0 or len(data) > MAX_POLICY_BYTES:
        return {"ok": False, "errors": ["policy size is not accepted"]}
    try:
        text = data.decode("utf-8")
    except UnicodeDecodeError:
        return {"ok": False, "errors": ["policy is not valid UTF-8"]}
    try:
        raw = json.loads(text, parse_constant=_reject_constant)
    except (ValueError, RecursionError):
        return {"ok": False, "errors": ["policy is not valid JSON"]}
    parsed = parse_ops_policy(raw)
    if parsed["ok"]:
        parsed["sha256"] = policy_sha256(data)
    return parsed


def _blocked(source, code, reason, autorun_sensitive=False):
    return {
        "policyClass": "blocked",
        "source": source,
        "code": code,
        "reason": reason,
        "connectorClass": POLICY_CONNECTOR_CLASS["blocked"],
        "pathParams": [],
        "implicitPaths": [],
        "escalations": [],
        "autorunSensitive": autorun_sensitive,
    }


def _read_index(value):
    """Returns (ok, entry). A malformed entry blocks: an index we cannot read proves nothing."""
    if value is _MISSING:
        return True, None
    if not isinstance(value, dict) or not isinstance(value.get("found"), bool):
        return False, None
    for key in value:
        if key not in ("found", "modal", "has_exec", "props"):
            return False, None
    for key in ("modal", "has_exec"):
        if key in value and not isinstance(value[key], bool):
            return False, None
    props = None
    if "props" in value:
        raw_props = value["props"]
        if not isinstance(raw_props, dict) or len(raw_props) > MAX_INDEX_PROPS:
            return False, None
        props = {}
        for name, info in raw_props.items():
            if not _matches(PARAM_NAME_PATTERN, name) or not isinstance(info, dict):
                return False, None
            for key in info:
                if key not in ("type", "subtype"):
                    return False, None
            for key in ("type", "subtype"):
                if key in info and not isinstance(info[key], str):
                    return False, None
            props[name] = {"type": info.get("type"), "subtype": info.get("subtype")}
    return True, {"found": value["found"], "modal": value.get("modal"), "has_exec": value.get("has_exec"), "props": props}


def _scalar_equals(actual, wanted):
    if isinstance(wanted, bool):
        return isinstance(actual, bool) and actual == wanted
    if isinstance(wanted, str):
        return isinstance(actual, str) and actual == wanted
    return _is_number(actual) and actual == wanted


def _is_falsy(value):
    if value is False or value is None:
        return True
    if isinstance(value, str):
        return value == ""
    if _is_number(value):
        return value == 0
    return isinstance(value, list) and len(value) == 0


def _rule_fires(rule, params):
    present = rule.param in params
    value = params.get(rule.param)
    if rule.when_kind == "missing":
        return not present
    if rule.when_kind == "not_falsy":
        return present and not _is_falsy(value)
    if rule.when_kind == "equals":
        return present and _scalar_equals(value, rule.when_value)
    return present and any(_scalar_equals(value, candidate) for candidate in rule.when_value)


def _rule_matches_operator(rule, op):
    return op in rule.ops or any(op.startswith(prefix) for prefix in rule.prefixes)


def _name_looks_like_path(policy, name):
    return name in policy.path_param_names or any(name.endswith(suffix) for suffix in policy.path_param_suffixes)


def _action_for(policy, op):
    exact = policy.path_actions_exact.get(op)
    if exact is not None:
        return exact
    for prefix, action in policy.path_actions_prefix:
        if op.startswith(prefix):
            return action
    return policy.path_action_default


def classify_operator(policy, op, params=None, index=_MISSING):
    """Classifies one operator call. policy is an OpsPolicy or None (then everything is blocked); omit index when no
    operator index was consulted. Never raises."""
    if policy is None:
        return _blocked("policy-unavailable", "POLICY_BLOCKED", "the operator policy is not loaded")
    if not _matches(OP_ID_PATTERN, op):
        return _blocked("invalid-id", "POLICY_BLOCKED", "the operator id is not module.name in lowercase")
    raw_params = {} if params is None else params
    if not isinstance(raw_params, dict) or len(raw_params) > MAX_PARAMS:
        return _blocked("invalid-params", "POLICY_BLOCKED", "the parameters are not an object")
    names = sorted(raw_params.keys())
    if any(not _matches(PARAM_NAME_PATTERN, name) for name in names):
        return _blocked("invalid-params", "POLICY_BLOCKED", "a parameter name is not lowercase snake_case")
    index_ok, entry = _read_index(index)
    if not index_ok:
        return _blocked("invalid-index", "POLICY_BLOCKED", "the operator index entry is malformed")
    autorun_sensitive = op in policy.autorun_sensitive

    if entry is not None and not entry["found"]:
        return _blocked("not-found", "OP_NOT_FOUND", "this Blender has no such operator", autorun_sensitive)
    if op in policy.blocked_exact:
        return _blocked("blocked-exact", "POLICY_BLOCKED", "the operator is on the blocked list", autorun_sensitive)
    if any(op.startswith(prefix) for prefix in policy.blocked_prefixes):
        return _blocked("blocked-prefix", "POLICY_BLOCKED", "the operator is in a blocked group", autorun_sensitive)

    override = policy.overrides.get(op)
    if override is not None:
        state = {"class": override, "source": "override", "reason": "class set for this operator", "code": None}
    else:
        namespace = policy.namespaces.get(op[: op.index(".")])
        if namespace is None:
            return _blocked("unclassified", "POLICY_UNCLASSIFIED", "the operator is not classified", autorun_sensitive)
        state = {"class": namespace, "source": "namespace", "reason": "class of the operator module", "code": None}
    escalations = []
    implicit_paths = []

    def raise_to(to, step, label, why, with_code=None):
        if POLICY_CLASS_RANK[to] <= POLICY_CLASS_RANK[state["class"]]:
            return
        state["class"] = to
        state["source"] = step
        state["reason"] = why
        escalations.append(label)
        state["code"] = (with_code or "POLICY_BLOCKED") if to == "blocked" else None

    for prefix, to in policy.raise_prefixes:
        if op.startswith(prefix):
            raise_to(to, "raise-prefix", "raise-prefix:" + prefix, "the operator is in a raised group")

    props = entry["props"] if entry is not None else None
    hinted_code = any(name in policy.code_param_names for name in names)
    indexed_code = props is not None and any(
        info["type"] == "STRING" and name in policy.code_param_names for name, info in props.items()
    )
    if hinted_code or indexed_code:
        raise_to("blocked", "rna-code", "rna-code", "a parameter looks like code to run")

    path_params = []
    action = _action_for(policy, op)
    for name in names:
        subtype = props[name]["subtype"] if props is not None and name in props else None
        if _name_looks_like_path(policy, name) or (subtype is not None and subtype in policy.path_subtypes):
            path_params.append({"name": name, "action": action})
    index_has_path_prop = props is not None and any(
        info["subtype"] is not None and info["subtype"] in policy.path_subtypes for info in props.values()
    )
    if path_params or index_has_path_prop:
        raise_to(policy.path_min_class, "rna-path", "rna-path", "the operator takes a file path")

    for rule in policy.param_rules:
        if not _rule_matches_operator(rule, op) or not _rule_fires(rule, raw_params):
            continue
        for implicit in rule.implicit_paths:
            if implicit not in implicit_paths:
                implicit_paths.append(implicit)
        raise_to(rule.raise_to, "param-rule", "param-rule:" + rule.id, rule.reason, rule.code)

    static_modal = op in policy.modal_exact or any(op.startswith(prefix) for prefix in policy.modal_prefixes)
    index_modal = entry is not None and entry["modal"] is True and entry["has_exec"] is not True
    if static_modal or index_modal:
        raise_to("blocked", "modal", "modal", "the operator is modal and has no instant form", "MODAL_NOT_SUPPORTED")

    final = state["class"]
    if final == "blocked":
        return {
            "policyClass": "blocked",
            "source": state["source"],
            "code": state["code"] or "POLICY_BLOCKED",
            "reason": state["reason"],
            "connectorClass": POLICY_CONNECTOR_CLASS["blocked"],
            "pathParams": [],
            "implicitPaths": [],
            "escalations": escalations,
            "autorunSensitive": autorun_sensitive,
        }
    return {
        "policyClass": final,
        "source": state["source"],
        "code": None,
        "reason": state["reason"],
        "connectorClass": POLICY_CONNECTOR_CLASS[final],
        "pathParams": path_params,
        "implicitPaths": implicit_paths,
        "escalations": escalations,
        "autorunSensitive": autorun_sensitive,
    }
