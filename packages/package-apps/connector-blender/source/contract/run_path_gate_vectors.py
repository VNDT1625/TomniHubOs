"""Runs path_gate.py against path-gate-vectors.json and prints one JSON summary line.

Usage: python -I run_path_gate_vectors.py [vectors.json]
Exit code 0 when every vector passes, 1 otherwise. The TypeScript test suite runs this file when Python is available,
and the add-on test suite (task T4) runs it against the vendored copy.

The virtual disk below implements the `fs` rules written in the vectors file; the TypeScript side has the same model in
tests/unit/connectors/blender/policy/virtualFs.ts.
"""

import json
import os
import re
import sys

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))  # works under `python -I` too

import path_gate as gate  # noqa: E402


class VirtualFs:
    def __init__(self, platform, spec):
        self.platform = platform
        self.sep = gate.separator_of(platform)
        self.dirs = {}
        self.files = {}
        self.links = {}
        for directory in spec.get("dirs", []):
            self._add_dir(directory)
        for file_path in spec.get("files", []):
            root, segments = self._split(file_path)
            self._add_dir(self._join(root, segments[:-1]))
            self.files[self._fold(file_path)] = file_path
        for source, target in spec.get("links", {}).items():
            root, segments = self._split(source)
            self._add_dir(self._join(root, segments[:-1]))
            self.links[self._fold(source)] = target

    def _fold(self, value):
        return gate.fold_path(value, self.platform)

    def _split(self, value):
        pattern = r"[A-Za-z]:\\|\\\\" if self.platform == "win32" else r"/"
        match = re.match(pattern, value)
        root = match.group(0) if match else ""
        return root, [part for part in value[len(root) :].split(self.sep) if part != ""]

    def _join(self, root, segments):
        return root + self.sep.join(segments)

    def _add_dir(self, value):
        root, segments = self._split(value)
        if root == "":
            return
        self.dirs.setdefault(self._fold(root), root)
        for index in range(1, len(segments) + 1):
            prefix = self._join(root, segments[:index])
            key = self._fold(prefix)
            if key not in self.dirs and key not in self.files:
                self.dirs[key] = prefix

    def _exists(self, value):
        key = self._fold(value)
        return key in self.dirs or key in self.files or key in self.links

    def _canonicalize(self, value):
        current = value
        for _ in range(40):
            root, segments = self._split(current)
            replaced = False
            for index in range(1, len(segments) + 1):
                target = self.links.get(self._fold(self._join(root, segments[:index])))
                if target is None:
                    continue
                if not self._exists(target):
                    return None
                t_root, t_segments = self._split(target)
                current = self._join(t_root, t_segments + segments[index:])
                replaced = True
                break
            if not replaced:
                return current
        return None

    def resolve(self, normalized):
        canonical = self._canonicalize(normalized)
        if canonical is None:
            return None
        root, segments = self._split(canonical)
        for length in range(len(segments), -1, -1):
            prefix = self._join(root, segments[:length])
            dir_spelling = self.dirs.get(self._fold(prefix))
            file_spelling = self.files.get(self._fold(prefix))
            if dir_spelling is None and file_spelling is None:
                continue
            if length == len(segments):
                if file_spelling is not None:
                    return {"canonical": file_spelling, "exists": "file"}
                return {"canonical": dir_spelling or prefix, "exists": "dir"}
            if file_spelling is not None:
                return None
            base = dir_spelling or prefix
            joined = base if base.endswith(self.sep) else base + self.sep
            return {"canonical": joined + self.sep.join(segments[length:]), "exists": "none"}
        return None


def main(argv):
    here = os.path.dirname(os.path.abspath(__file__))
    source = argv[1] if len(argv) > 1 else os.path.join(here, "path-gate-vectors.json")
    with open(source, encoding="utf-8") as handle:
        vectors = json.load(handle)
    failures = []
    total = 0

    def expect(name, actual, wanted):
        nonlocal total
        total += 1
        if actual != wanted:
            failures.append({"name": name, "actual": actual, "expected": wanted})

    for entry in vectors["syntax"]:
        actual = gate.parse_path_syntax(entry["input"], entry["platform"], entry.get("base"))
        expect("syntax: " + entry["name"], actual, entry["expect"])
    for entry in vectors["inside"]:
        expect(
            "inside: " + entry["name"],
            gate.is_inside_path(entry["child"], entry["root"], entry["platform"]),
            entry["expect"],
        )
    for entry in vectors["extensions"]:
        expect(
            "extension: " + entry["path"],
            gate.has_script_extension(entry["path"], entry["platform"]),
            entry["expect"],
        )
    for scenario in vectors["scenarios"]:
        disk = VirtualFs(scenario["platform"], scenario["fs"])
        config = {
            "platform": scenario["platform"],
            "roots": scenario["roots"],
            "zones": scenario["zones"],
            "resolver": disk.resolve,
        }
        for entry in scenario["cases"]:
            request = {"path": entry["path"], "action": entry["action"]}
            if "base" in entry:
                request["base"] = entry["base"]
            if entry.get("automation"):
                request["automation"] = True
            expect("gate: " + scenario["name"] + ": " + entry["name"], gate.check_path(config, request), entry["expect"])

    print(json.dumps({"total": total, "failed": len(failures), "failures": failures[:20]}, ensure_ascii=True))
    return 0 if not failures else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
