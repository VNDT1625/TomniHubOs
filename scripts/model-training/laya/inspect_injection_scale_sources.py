#!/usr/bin/env python3
"""Inspect source metadata only for additional original injection train corpora."""
import json
from huggingface_hub import HfApi,hf_hub_download
import pyarrow.parquet as pq
for repo in ["wambosec/prompt-injections","neuralchemy/Prompt-injection-dataset"]:
 try:
  i=HfApi().dataset_info(repo,files_metadata=True)
  files=[{"name":x.rfilename,"bytes":x.size} for x in i.siblings if
    x.rfilename.endswith(".parquet") and "train" in x.rfilename.lower()]
  result={"repo":repo,"revision":i.sha,"license":(i.card_data or {}).get("license"),
          "trainFiles":files[:9]}
  pick=[f for f in files if (repo.startswith("wambosec/") or f["name"].startswith("core/"))]
  if pick:
   p=hf_hub_download(repo_id=repo,repo_type="dataset",revision=i.sha,filename=pick[0]["name"])
   par=pq.ParquetFile(p)
   row=next(par.iter_batches(batch_size=2)).to_pylist()
   result["rows"]=par.metadata.num_rows
   result["columns"]={k:type(v).__name__ for k,v in row[0].items()}
   result["sampleLabelTypes"]={key:[type(r.get(key)).__name__ for r in row]
      for key in ("label","is_malicious") if key in row[0]}
  print(json.dumps(result))
 except Exception as e: print(json.dumps({"repo":repo,"error":type(e).__name__,"reason":str(e)[:180]}))
