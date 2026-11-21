#!/usr/bin/env python3
"""Count synthetic credential-tag evidence in pinned train-only public PII staging."""
import collections,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[3]/".training-data"/"laya"
for source in ("public-security-nvidia-full-train-20261026","public-security-gretel-full-train-20261026"):
 counter=collections.Counter()
 for line in (ROOT/source/"review_candidates.jsonl").open(encoding="utf-8"):
  for typ in json.loads(line).get("reportedPiiSpanTypes",[]):
   counter[typ]+=1
 selected={k:v for k,v in counter.items() if any(word in k for word in ("password","api_key","token","private_key","secret","credential","access_key"))}
 print(json.dumps({"source":source,"candidateCredentialTags":selected,"candidateTagTypes":len(counter)}))
