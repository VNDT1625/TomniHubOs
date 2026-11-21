#!/usr/bin/env python3
"""Inspect tiny trusted train parquets to determine label schema, never output example text."""
from huggingface_hub import hf_hub_download
import pyarrow.parquet as pq,json
CASES=[
("deepset/prompt-injections","4f61ecb038e9c3fb77e21034b22511b523772cdd","data/train-00000-of-00001-9564e8b05b4757ab.parquet"),
("leolee99/NotInject","847ae76cf8fea5ed325429e569ae8cfef022d2e0","data/train-00000-of-00001.parquet")]
for repo,rev,file in CASES:
 try:
  path=hf_hub_download(repo_id=repo,filename=file,repo_type="dataset",revision=rev)
  p=pq.ParquetFile(path)
  batch=next(p.iter_batches(batch_size=5)).to_pylist()
  schema={k:type(v).__name__ for k,v in batch[0].items()}
  summary={k:{"sampleClasses":sorted(set(map(str,[x.get(k) for x in batch])))[:5]} for k in schema if k.lower() in ("label","is_injection","type","category","source","split")}
  print(json.dumps({"source":repo,"rows":p.metadata.num_rows,"schema":schema,"labels":summary}))
 except Exception as e:print(json.dumps({"source":repo,"error":type(e).__name__,"reason":str(e)[:160]}))
