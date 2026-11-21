#!/usr/bin/env python3
"""Inspect PUBLIC PII schema and nested label shapes without exposing data text."""
import json
import urllib.parse
import urllib.request

DATASETS = ("gretelai/synthetic_pii_finance_multilingual", "nvidia/Nemotron-PII")
for dataset in DATASETS:
    params = urllib.parse.urlencode({"dataset": dataset, "config": "default", "split": "train", "offset": 0, "length": 1})
    url = "https://datasets-server.huggingface.co/rows?" + params
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "TomniHubOS-public-security-metadata/1.0"})
        with urllib.request.urlopen(req, timeout=16) as resp:
            data = json.load(resp)
        row = data.get("rows", [{}])[0].get("row", {})
        span = row.get("spans", row.get("pii_spans"))
        if isinstance(span, str):
            try:
                span = json.loads(span)
            except ValueError:
                span = None
        shape = {"type": type(span).__name__}
        if isinstance(span, list):
            shape["itemTypes"] = [type(x).__name__ for x in span[:3]]
            for element in span[:1]:
                if isinstance(element, str):
                    try:
                        element = json.loads(element)
                    except ValueError:
                        element = None
                shape["firstDecodedType"] = type(element).__name__
                shape["firstDecodedKeys"] = list(element) if isinstance(element, dict) else []
                shape["firstNestedValueTypes"] = {k: type(v).__name__ for k,v in element.items()} if isinstance(element, dict) else {}
        if isinstance(span, dict):
            shape["keys"] = list(span)
            shape["valueTypes"] = {k: type(v).__name__ for k,v in span.items()}
        print(json.dumps({"dataset": dataset, "spanShape": shape, "rowKeys": list(row),
                          "numRowsTotal": data.get("num_rows_total")}))
    except Exception as exc:
        print(json.dumps({"dataset": dataset, "status": "metadata_unavailable", "error": type(exc).__name__}))
