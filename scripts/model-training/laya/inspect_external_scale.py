#!/usr/bin/env python3
"""Inspect approved Hugging Face source files, revisions and sizes; no text data printed."""
from huggingface_hub import HfApi
from collections import Counter
from pathlib import Path
import shutil,json
for repo in ("nvidia/Nemotron-PII","gretelai/synthetic_pii_finance_multilingual","deepset/prompt-injections","leolee99/NotInject"):
 try:
  info=HfApi().dataset_info(repo,files_metadata=True)
  f=[{"name":v.rfilename,"bytes":v.size} for v in info.siblings if ("train" in v.rfilename or "test" in v.rfilename) and (v.rfilename.endswith(".parquet") or v.rfilename.endswith(".csv") or v.rfilename.endswith(".jsonl"))]
  print(json.dumps({"repo":repo,"rev":info.sha,"files":f[:20],"totalFiles":len(info.siblings),"license":(info.card_data or {}).get("license")}))
 except Exception as e: print(json.dumps({"repo":repo,"errorType":type(e).__name__,"reason":str(e)[:140]}))
print(json.dumps({"diskFreeMiB":int(shutil.disk_usage(Path.cwd()).free/1024/1024)}))
