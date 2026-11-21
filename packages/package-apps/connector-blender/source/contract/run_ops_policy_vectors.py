"""Runs ops_policy.py against ops-policy-vectors.json and prints one JSON summary line.

Usage: python -I run_ops_policy_vectors.py [vectors.json [ops-policy.json [ops_policy.py]]]
Exit code 0 when every vector passes, 1 otherwise. The TypeScript test suite runs this file when Python is available,
and the add-on test suite (task T4) runs it against the vendored copy of ops_policy.py and ops-policy.json (third
argument: the module file to test; the second: the policy file to load as "shipped").
"""

import copy
import importlib.util
import json
import os
import sys


def load_module(path):
    spec = importlib.util.spec_from_file_location("ops_policy_under_test", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def apply_mutation(document, entry):
    """Applies {"path": [...], "set"|"delete"|"append": value} to a deep copy and returns the new document."""
    root = copy.deepcopy(document)
    path = entry["path"]
    if not path:
        return entry["set"]
    node = root
    for key in path[:-1]:
        node = node[key]
    last = path[-1]
    if "set" in entry:
        node[last] = entry["set"]
    elif "delete" in entry:
        del node[last]
    else:
        node[last].append(entry["append"])
    return root


def main(argv):
    here = os.path.dirname(os.path.abspath(__file__))
    vectors_path = argv[1] if len(argv) > 1 else os.path.join(here, "ops-policy-vectors.json")
    policy_path = argv[2] if len(argv) > 2 else os.path.join(here, "..", "policy", "ops-policy.json")
    module_path = argv[3] if len(argv) > 3 else os.path.join(here, "ops_policy.py")
    ops_policy = load_module(module_path)

    with open(vectors_path, encoding="utf-8") as handle:
        vectors = json.load(handle)
    with open(policy_path, "rb") as handle:
        shipped_bytes = handle.read()
    shipped_raw = json.loads(shipped_bytes.decode("utf-8"))
    loaded = ops_policy.load_ops_policy(shipped_bytes)

    failures = []
    total = 0

    def expect(name, actual, wanted):
        nonlocal total
        total += 1
        if actual != wanted:
            failures.append({"name": name, "actual": actual, "expected": wanted})

    expect("shipped policy loads", loaded["ok"], True)
    shipped = loaded.get("policy")
    for scenario in vectors["scenarios"]:
        if scenario["policy"] == "shipped":
            policy = shipped
        else:
            parsed = ops_policy.parse_ops_policy(scenario["policy"])
            expect("inline policy parses: " + scenario["name"], parsed["ok"], True)
            policy = parsed.get("policy")
        for case in scenario["cases"]:
            kwargs = {}
            if "params" in case:
                kwargs["params"] = case["params"]
            if "index" in case:
                kwargs["index"] = case["index"]
            decision = ops_policy.classify_operator(policy, case["op"], **kwargs)
            for key, wanted in case["expect"].items():
                expect(scenario["name"] + ": " + case["name"] + " [" + key + "]", decision.get(key), wanted)
    for value in vectors["invalid_ids"]:
        decision = ops_policy.classify_operator(shipped, value)
        expect(
            "invalid id: " + json.dumps(value),
            [decision["policyClass"], decision["source"], decision["code"]],
            ["blocked", "invalid-id", "POLICY_BLOCKED"],
        )
    for entry in vectors["invalid_policies"]:
        mutated = apply_mutation(shipped_raw, entry)
        parsed = ops_policy.parse_ops_policy(mutated)
        expect("invalid policy rejected: " + entry["name"], parsed["ok"], False)
    expect("no policy blocks everything", ops_policy.classify_operator(None, "mesh.primitive_cube_add")["policyClass"], "blocked")
    expect("bad bytes rejected", ops_policy.load_ops_policy(b"\xef\xbb\xbf{}")["ok"], False)
    expect("not json rejected", ops_policy.load_ops_policy(b"{")["ok"], False)
    expect("nan rejected", ops_policy.load_ops_policy(b'{"schema": NaN}')["ok"], False)
    expect("empty rejected", ops_policy.load_ops_policy(b"")["ok"], False)

    print(
        json.dumps(
            {
                "total": total,
                "failed": len(failures),
                "failures": failures[:20],
                "policySha256": loaded.get("sha256"),
                "policyVersion": shipped.policy_version if shipped is not None else None,
            },
            ensure_ascii=True,
        )
    )
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
