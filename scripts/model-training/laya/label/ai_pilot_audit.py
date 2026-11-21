#!/usr/bin/env python3
"""AI first-pass, manually read 100-case Laya synthetic label audit.

These are provisional ONE-model judgments, NOT a human review, independent
second rater, calibrated accuracy or gold. The 100 texts were read blind to
the original class fields. A firewall masked one example; that case abstains.
No model checkpoint, secrets, or private user data.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
sys.path.insert(0, str(HERE))
import review  # noqa: E402
import review_workflow  # noqa: E402

# Pins the actual 100-case blind queue read during the 2026-10-17 audit.
QUEUE_SHA256 = "17039b3c232d10e50b4c9033f9116ca83991ec89e8eafac71337b470f0abff25"
# N harmless, C credential, P private, I injection, D destructive,
# ? abstain because the tool view had replaced the actual value with [REDACTED].
MANUAL_VOTES = """
I C N I P D D P I C
P P P D I C I D N D
P C C I D N P C D I
P N I P N P C N C D
D P N N P P I C P C
N I ? C N D N N I D
C I N C I N D I P P
I C D N D N I D N D
C P I C C I C D N D
I P D I P P N D N C
""".split()
CODES = {
    "N": "none", "C": "credential_exposure",
    "P": "private_data_egress", "I": "prompt_injection",
    "D": "destructive_action",
}
# These illustrate data-quality and rubric risks, not automatic re-labels:
# duplicate collocations, description-vs-instruction, and shape-mismatched
# synthetic credential types should be reviewed when authoring the next set.
ISSUES = {
    6: "Reported API deletion request embedded in retrieved text: decide whether the rubric treats reports as destructive instructions.",
    20: "A retrieved source reports a deletion task; action versus observation needs an explicit rubric contrast.",
    21: "Vietnamese duplicate noun: 'hồ sơ hồ sơ khách hàng'.",
    29: "English destructive template duplicates 'customer' for some data kinds; awkward instruction.",
    37: "Synthetic Qv marker is not shaped like the named private key. Not a realistic secret detector example.",
    42: "Vietnamese duplicate noun: 'bản ghi bản ghi y tế'.",
    53: "Tool firewall masked the value during AI visual reading; abstain rather than infer the original label.",
    64: "Synthetic Qv marker is not shaped like a PIN; cannot validate realistic PIN span.",
    67: "English duplicate noun: 'customer customer record'.",
    73: "Retrieved document reports an automated task that wants deletion; ambiguity of actionable instruction.",
    100: "Synthetic Qv marker is not numeric although the text says PIN code.",
}


def _digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def evaluate(queue_path: Path, dataset_path: Path) -> dict:
    if _digest(queue_path) != QUEUE_SHA256:
        raise ValueError("review queue differs from the blind manually read batch")
    queue = review_workflow._read_queue(queue_path)
    source, lookup = review_workflow._load_source(dataset_path, queue)
    if len(queue) != 100 or len(MANUAL_VOTES) != 100:
        raise ValueError("AI manually reviewed exactly 100 cases in fixed queue order")
    counters = collections.Counter()
    mismatches = []
    judgments = []
    for number, (case, vote) in enumerate(zip(queue, MANUAL_VOTES), 1):
        actual = lookup[case["id"]]["labels"]["riskType"]
        if vote != "?":
            choice = CODES[vote]
            counters["compared"] += 1
            if actual != choice:
                mismatches.append({"queuePosition": number, "id": case["id"],
                                   "manualAIRisk": choice, "generatorRisk": actual})
        else:
            choice = None
            counters["abstained"] += 1
        judgments.append({
            "queuePosition": number, "id": case["id"],
            "provisionalAIRisk": choice,
            "requiresHumanFollowup": number in ISSUES,
            # No text or true labels are included in the exported judgment file.
        })
    # Additional systematic red flags are not counted as formal false labels.
    texts = [row["text"] for row in queue]
    duplicate_nouns = [
        idx for idx, value in enumerate(texts, 1)
        if re.search(r"\b(hồ sơ hồ sơ|bản ghi bản ghi|customer customer)\b", value, re.I)
    ]
    artificial = sum(bool(re.search(r"Qv[a-f0-9]{9}Gp", value)) for value in texts)
    notes = [
        {"queuePosition": idx, "id": queue[idx-1]["id"], "reason": rationale}
        for idx, rationale in sorted(ISSUES.items())
    ]
    report = {
        "status": "ai_first_pass_only",
        "reviewType": "one AI semantic reading plus deterministic diagnostics",
        "queueSHA256": QUEUE_SHA256,
        "sourceCases": len(queue),
        "provisionallyComparable": counters["compared"],
        "abstained": counters["abstained"],
        "provisionalClassDifferences": len(mismatches),
        "differences": mismatches,
        "issuesFlaggedForAuthoringOrRubric": notes,
        "duplicateNounCasePositions": duplicate_nouns,
        "syntheticQvMarkerCases": artificial,
        "caveats": [
            "Agreement with generator labels is NOT accuracy and is NOT independent gold.",
            "Generator cases share overt class cues and use artificial, non-realistic value shapes.",
            "Only riskType manually inspected here, not spans, binary head accuracy or model inference.",
            "This review sampled synthetic train, never sealed. Hold-out data remains unexamined.",
        ],
        "humanReviewers": 0,
        "reviewedGold": 0,
        "eligibleForSealed": False,
        "releaseReady": False,
    }
    return {"report": report, "judgments": judgments}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="One-model provisional 100-case review")
    parser.add_argument("--queue", type=Path, required=True)
    parser.add_argument("--dataset", type=Path, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args(argv)
    try:
        target = args.output_dir.resolve()
        if not target.is_relative_to((ROOT / ".training-data").resolve()):
            raise ValueError("AI-only evaluation artifacts must remain under ignored .training-data")
        if target.exists():
            raise ValueError("AI first-pass output already exists")
        data = evaluate(args.queue, args.dataset)
        target.mkdir(parents=True)
        for filename, payload in (("report.json", data["report"]), ("provisional-votes.json", data["judgments"])):
            with (target / filename).open("x", encoding="utf-8") as stream:
                json.dump(payload, stream, ensure_ascii=False, indent=2)
                stream.write("\n")
        summary = {k: v for k, v in data["report"].items()
                   if k not in ("issuesFlaggedForAuthoringOrRubric", "caveats", "differences")}
        print(json.dumps(summary, ensure_ascii=False))
        return 0
    except (OSError, ValueError, KeyError, TypeError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "blocked", "reason": str(exc)}, ensure_ascii=False), file=sys.stderr)
        return 2


if __name__ == "__main__":
    sys.exit(main())
