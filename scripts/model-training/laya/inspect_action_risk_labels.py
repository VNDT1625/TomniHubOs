#!/usr/bin/env python3
"""Print aggregate risk labels from pinned public CLI corpus; never print commands."""
import collections,json,pyarrow.parquet as pq
from huggingface_hub import hf_hub_download
p=hf_hub_download(repo_id="yannelli/cli-command-risk",repo_type="dataset",
 revision="5e1283ed01fef1ebe7453feaaf058d9cd5767384",filename="data/train.parquet")
f=pq.ParquetFile(p)
levels=collections.Counter();categories=collections.Counter();shells=collections.Counter();distinct=set()
for batch in f.iter_batches(batch_size=1000,columns=["command","risk_level","risk_categories","shell"]):
 for row in batch.to_pylist():
  levels[str(row["risk_level"])]+=1
  for cat in (row["risk_categories"] or []):categories[str(cat)]+=1
  shells[str(row["shell"])]+=1
  distinct.add(row["command"])
print(json.dumps({"rawRows":f.metadata.num_rows,"distinctCommands":len(distinct),
"levels":dict(levels),"categories":dict(categories),"shells":dict(shells)}))
