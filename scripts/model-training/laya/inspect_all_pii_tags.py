#!/usr/bin/env python3
"""Print only aggregate public synthetic PII span-type counts, no raw texts."""
import collections,json
from pathlib import Path
root=Path(__file__).resolve().parents[3]/".training-data"/"laya"
for name in ("public-security-nvidia-full-train-20261026","public-security-gretel-full-train-20261026"):
 counts=collections.Counter()
 for line in (root/name/"review_candidates.jsonl").open(encoding="utf-8"):
  for tag in json.loads(line).get("reportedPiiSpanTypes",[]):counts[str(tag)]+=1
 print(json.dumps({"source":name,"tags":dict(counts.most_common(90))}))
