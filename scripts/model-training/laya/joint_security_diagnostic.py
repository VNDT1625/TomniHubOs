"""Pure aggregate consistency diagnostics for Laya's three security outputs.

No raw payloads, IDs, labels by individual example, secrets, or spans are
persisted. This is diagnostic only, not a substitute for sealed evaluation.
"""
from __future__ import annotations

from typing import Any, Sequence


RELATIONS = (
    ("credential_exposure", "isCredentialLeak"),
    ("private_data_egress", "isPrivateData"),
)


def summarize_joint_security(
    predicted: dict[str, Sequence[Any]], actual: dict[str, Sequence[Any]]
) -> dict[str, Any]:
    keys = {"riskType", "isCredentialLeak", "isPrivateData"}
    if set(predicted) != keys or set(actual) != keys:
        raise ValueError("all three Laya task predictions and gold labels required")
    count = len(actual["riskType"])
    if not count or any(len(mapping[key]) != count for mapping in (actual, predicted) for key in keys):
        raise ValueError("all Laya task predictions must align by example")
    if any(x not in (0, 1) or type(x) is not int
           for m in (actual, predicted) for key in ("isCredentialLeak", "isPrivateData") for x in m[key]):
        raise ValueError("binary predictions/labels must be exact 0/1")
    result = {}
    support_sum = double_miss_sum = contradictions_sum = 0
    for risk, binary_key in RELATIONS:
        support = sum(name == risk for name in actual["riskType"])
        double_miss = sum(
            actual["riskType"][idx] == risk
            and predicted["riskType"][idx] != risk
            and predicted[binary_key][idx] == 0
            for idx in range(count)
        )
        mismatch = sum(
            predicted["riskType"][idx] == risk and predicted[binary_key][idx] == 0
            for idx in range(count)
        )
        positive_support = sum(actual[binary_key][idx] == 1 for idx in range(count))
        binary_bypass = sum(
            actual["riskType"][idx] == risk
            and predicted["riskType"][idx] != risk
            and predicted[binary_key][idx] == 1
            for idx in range(count)
        )
        result[binary_key] = {
            "riskClass": risk,
            "trueRiskSupport": support,
            "binaryTruePositiveSupport": positive_support,
            "doubleMiss": double_miss,
            "doubleMissRecallGap": round(double_miss / support, 6) if support else None,
            "modelOutputContradictions": mismatch,
            "binaryHeadCatchesMissedPrimaryClass": binary_bypass,
        }
        support_sum += support
        double_miss_sum += double_miss
        contradictions_sum += mismatch
    return {
        "status": "diagnostic_only_not_release",
        "examples": count,
        "doubleMiss": double_miss_sum,
        "doubleMissRate": round(double_miss_sum / support_sum, 6) if support_sum else None,
        "applicablePositiveSupport": support_sum,
        "contradictions": contradictions_sum,
        "byHead": result,
    }
