#!/usr/bin/env python3
"""Inspect permitted source licenses and column names only, no source text."""
from huggingface_hub import HfApi, hf_hub_download
import json,pyarrow.parquet as pq
repos=["yannelli/cli-command-risk","neuralchemy/Prompt-injection-dataset","jcanode/safeguard-prompt-injection"]
for repo in repos:
 try:
  inf=HfApi().dataset_info(repo,files_metadata=True)
  train=[{"name":x.rfilename,"bytes":x.size} for x in inf.siblings if
         ("train" in x.rfilename.lower()) and x.rfilename.endswith(".parquet")]
  r={"repo":repo,"sha":inf.sha,"license":(inf.card_data or {}).get("license"),
     "trainFiles":train[:8],"trainFileCount":len(train)}
  small=[f for f in train if isinstance(f["bytes"],int) and f["bytes"]<8000000]
  if small:
   f=small[0]["name"]
   loc=hf_hub_download(repo_id=repo,revision=inf.sha,repo_type="dataset",filename=f)
   par=pq.ParquetFile(loc)
   row=next(par.iter_batches(batch_size=2)).to_pylist()
   r["sampleTrainSchema"]={k:type(v).__name__ for k,v in row[0].items()}
   r["sampleClasses"]={key:list({str(e[key])[:80] for e in row})
        for key in row[0] if key in ("risk_level","risk","risk_category","categories","category","label","split","safety_level")}
  print(json.dumps(r))
 except Exception as e:print(json.dumps({"repo":repo,"errorType":type(e).__name__,"error":str(e)[:170]}))
