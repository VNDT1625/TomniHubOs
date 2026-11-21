#!/usr/bin/env python3
"""Second-pass stricter 24-component (8x3) MinHash and .76 Jaccard audit.

Runs against the already-quarantined partition with an independent LSH
signature seed, increasing retrieval probability for high-similarity text.
Retains conservative semantics: no gold, no latent semantic independence,
and no source text copied into the output. Every detected pair must still
be quarantined and the resulting partition audited again.
"""
from __future__ import annotations
import argparse
import json
import sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import audit_full170k_near_copies as audit

PROFILE="20261027-full-corpus-deep-crosssplit-copy-v2"


def main():
    parser=argparse.ArgumentParser()
    parser.add_argument("--split-dir",type=Path,required=True)
    parser.add_argument("--out-dir",type=Path,required=True)
    args=parser.parse_args()
    try:
        audit.SEED="Laya170k-MinHash-copy-audit-v2-independent-hashes"
        audit.N_SIG=24
        audit.BANDS=8
        audit.ROWS_PER_BAND=3
        result=audit.scan(args.split_dir,args.out_dir,threshold=.76)
        result["strictAuditProfile"]=PROFILE
        # The base scanner already wrote a completed immutable receipt.
        # Add this profile to a *separate* metadata file, not a rewrite.
        (args.out_dir/"audit-profile.json").write_text(json.dumps({
            "profile":PROFILE,
            "signatureComponents":24,
            "bands":8,"hashesPerBand":3,
            "sourceSeed":audit.SEED,
            "textJaccardThreshold":.76,
            "semanticIndependenceVerified":False,
        },indent=2)+"\n",encoding="utf-8")
        print(json.dumps(result,ensure_ascii=False),flush=True)
        return 0
    except (ValueError,TypeError,KeyError,OSError,json.JSONDecodeError) as error:
        print(json.dumps({"status":"blocked","reason":str(error)[:270]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())
