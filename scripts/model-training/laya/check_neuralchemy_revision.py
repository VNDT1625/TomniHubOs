from huggingface_hub import HfApi
import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
from import_public_security_bulk import CATALOG
k="neuralchemy-prompt-injection-core-train"
e=CATALOG[k]["revision"]
a=HfApi().dataset_info(CATALOG[k]["repo"]).sha
print({"expected":e,"actual":a,"expectedLen":len(e),"actualLen":len(a),"matches":e==a})
