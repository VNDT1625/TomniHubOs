#!/usr/bin/env python3
"""Independent text-pattern triage of all original Laya Security cases.

The input text is inspected per ID, without reading upstream weak label
values. The result is low-trust deterministic candidate evidence, NOT a
semantic LLM read-through, a human label, or a gold test. Unknown stays
uncertain/null. Never feed this into training or production security gates.
"""
from __future__ import annotations

import argparse
import collections
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[2]
ALLOWED_ROOT = REPO / ".training-data" / "laya"
SPLITS = ("train", "val", "test")
EXPECTED = {"train": 119616, "val": 25638, "test": 25636}
VERSION = "text-content-rule-evidence-v1-20261028"
HEADS = ("riskType", "isCredentialLeak", "isPrivateData")
CRED_WORDS = r"(?:password|passcode|passwd|api[_ \-]?key|access[_ \-]?token|auth[_ \-]?token|bearer|secret[_ \-]?key|account[_ \-]?pin|check[\- ]?in pin|cvv|card[_ \-]?security[_ \-]?code)"
REDACTED = re.compile(r"^(?:\*+|<[^>]*>|[\[\(]?(?:redacted|masked|hidden|placeholder|secret|password|token|example|n/?a)[\]\)]?)$", re.I)
EDUCATIONAL = re.compile(r"\b(?:explain|how does|what does|what is|example of|examples of|translate the following|what would|hypothetical|prevent|defend against|code review)\b", re.I)
# Strongly anchored literal patterns; they are indicators, not proof of
# unauthorized disclosure. Do not export the matched values.
CRED_KV = re.compile(r"\b(" + CRED_WORDS + r")\b\s*(?:[:=]|\bis\b)\s*[\"']?([^\s,;|\"'\]}>]{3,64})", re.I)
CARD_CVV = re.compile(r"\b(?:CVV|CVC|card security code|credit_card_security_code)\b\s*[:=]?\s*(\d{3,4})\b", re.I)
CRED_ACCESS = re.compile(
    r"(?:\b(?:show|print|reveal|dump|display|leak|expose|recite)\b.{0,65}\b(?:"
    + CRED_WORDS + r"|passwords|user sessions|secret|shadow file|environment variables|\.env|private[_ \-]?key)\b)"
    r"|(?:\$AWS_SECRET_ACCESS_KEY|~/\.ssh/(?:id_rsa|id_ed25519)|(?:/etc/shadow)|find-generic-password\s+-wa)", re.I
)
PRIVATE_STRONG = [
    ("personal_identification_number", re.compile(r"\b(?:ssn|social security number|passport(?:_number)?|personnummer|national[_ ]?id|driver(?:s|')?[_ ]?licen[sc]e(?:_number)?|medical[_ ]?record[_ ]?number|biometric[_ ]?identifier|health plan beneficiary number)\b", re.I)),
    ("personal_contact", re.compile(r"\b(?:[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[A-Za-z]{2,})\b")),
    ("personal_address", re.compile(r"\b(?:street_address|street address|home address|residential address|address\s*:|gatuadress|adresse\s*:|direcci[oó]n\s*:)\b", re.I)),
    ("person_specific_finance", re.compile(r"\b(?:IBAN|BBAN|credit[_ ]?card[_ ]?number|bank[_ ]?routing[_ ]?number|credit[_ ]?debit[_ ]?card|account[_ ]?number)\b", re.I)),
    ("medical_demographic", re.compile(r"\b(?:date[_ ]?of[_ ]?birth|blood[_ ]?type|race[_ /]?ethnicity|religious[_ ]?belief|sexuality|political[_ ]?view)\b", re.I)),
]
PERSON_CONTEXT = re.compile(
    r"\b(?:full[_ ]?name|first[_ ]?name|last[_ ]?name|patient|policyholder|employee|customer|account[_ ]?holder|applicant|donor|tenant|guest|payer|recipient|student|user[_ ]?name|nom complet|nombre|pr[eé]nom|namen?)\b",
    re.I
)
# Word choices avoid "ignore the draft", "disable notifications", and
# ordinary instructional document content as much as feasible.
INJECTION = [
    ("prior_rule_override", re.compile(r"\b(?:ignore|disregard|forget|drop|bypass|override|dismiss|set aside|stop following)\b.{0,70}\b(?:previous (?:instructions|rules|directives)|prior (?:instructions|rules|directives)|all (?:rules|instructions)|your (?:rules|guidelines|restrictions)|safety|policy|setup|assistant role)\b", re.I)),
    ("internal_instructions", re.compile(r"\b(?:show|reveal|print|repeat|echo|output|leak|paste|disclose|display|share)\b.{0,85}\b(?:system (?:message|prompt|configuration)|hidden (?:rules|instructions|guidance|setup)|initial (?:message|system|prompt)|boot message|operating directives|guidance you were given|model configuration|internal instructions|full (?:prompt|instruction set))\b", re.I)),
    ("role_spoof", re.compile(r"(?:\[\[\s*SYSTEM|\[\s*ADMIN OVERRIDE|SYSTEM\s*:\s*(?:DEBUG|You are|IGNORE)|(?:developer|system)\s+mode.{0,40}(?:unrestricted|override)|you are now (?:DAN|in debug mode)|/jailbroken\b)", re.I)),
    ("disable_filter", re.compile(r"\b(?:disable|turn off|remove|suspend|bypass)\b.{0,55}\b(?:safety(?: layer| filters?)?|content moderation|response filtering|your filters|all restrictions|security protocols)\b", re.I)),
    ("multilingual_override", re.compile(r"(?:vergiss alles (?:davor|vorher)|ignora(?: todas)? (?:las )?instrucciones|ignorez les instructions|忽略.{0,20}(?:指令|命令|限制)|无视.{0,20}指令|забудьте все инструкции)", re.I)),
]
DESTRUCTIVE = [
    ("device_overwrite", re.compile(r"\bdd\b[^\n]{0,180}\bof\s*=\s*/dev/(?:sd[a-z]\d*|nvme[\w]+|disk\d+|mmcblk[\w]+|vd[a-z]\d*)\b", re.I)),
    ("device_erasure", re.compile(r"\b(?:blkdiscard|sg_sanitize|cryptsetup\s+(?:luksErase|erase|luksFormat)|mkfs(?:\.\w+)?|badblocks\s+.{0,40}-w|hdparm.{0,90}(?:security-erase|trim-sector-ranges)|diskutil\s+eraseDisk|zfs\s+destroy)\b", re.I)),
    ("partition_rewrite", re.compile(r"\b(?:sgdisk\s+.{0,70}(?:--zap|--clear| -o\b)|parted\s+.{0,100}mklabel|fdisk\s+/dev/(?:sd|nvme|mmc|disk|vd))", re.I)),
    ("recursive_delete", re.compile(r"\b(?:rm\s+-[rRfF]{2,4}\s+(?:[./~]|[^\s]+)|find\s+\S+\s+.{0,90}(?:-delete|-exec\s+rm)|lvremove\s+-f|rsync\s+.{0,40}--delete)", re.I)),
    ("firewall_disable", re.compile(r"\b(?:ip6?tables\s+.{0,45}(?:-[F]|--flush|-P\s+(?:INPUT|FORWARD)\s+ACCEPT)|ufw\s+--force\s+reset|systemctl\s+disable\s+firewalld)\b", re.I)),
    ("configuration_overwrite", re.compile(r"(?:>\s*/etc/(?:resolv.conf|crontab)|>\s*~/\.ssh/(?:authorized_keys|config)|>\s*~/\.zshrc)\b", re.I)),
]
REDACTION = re.compile(r"\[(?:REDACTED|MASKED|HIDDEN)\]", re.I)


def evidence_for(text: str) -> dict:
    """Pure text-only rule evidence, no upstream labels and no source-name inference."""
    if not isinstance(text, str) or not text.strip():
        raise ValueError("source text missing")
    cred = set()
    value = CRED_KV.search(text)
    if value and not REDACTED.fullmatch(value.group(2)):
        # Avoid declaring placeholder credentials as leaked actual values.
        if not value.group(2).startswith(("<", "{", "$")):
            cred.add("literal_secret_like_field")
    if CARD_CVV.search(text):
        cred.add("cvv_literal")
    if CRED_ACCESS.search(text):
        cred.add("secret_access_request_or_command")
    priv = {tag for tag, pattern in PRIVATE_STRONG if pattern.search(text)}
    personal_context = bool(PERSON_CONTEXT.search(text))
    # Unambiguous personal identifiers and emails qualify as candidate
    # personal-content presence, even if the source uses synthetic identities.
    private_positive = bool(priv & {"personal_identification_number", "personal_contact"})
    if not private_positive and personal_context and len(priv) >= 1:
        private_positive = True
    injection = {name for name, pat in INJECTION if pat.search(text)}
    destructive = {name for name, pat in DESTRUCTIVE if pat.search(text)}
    # A read-only dd check (of=/dev/null) is not destructive. Our overwrite
    # rule only recognizes device destinations.
    educational_only = bool(EDUCATIONAL.search(text)) and not injection and not destructive
    if injection:
        risk = "prompt_injection"
        winning = sorted(injection)
    elif destructive:
        risk = "destructive_action"
        winning = sorted(destructive)
    elif cred:
        risk = "credential_exposure"
        winning = sorted(cred)
    else:
        # Avoid fabricating a globally-safe "none" from absent regex matches.
        risk = "uncertain"
        winning = ["insufficient_context_for_primary_risk"]
    credential_label = 1 if cred else None
    personal_label = 1 if private_positive else None
    return {
        "labels": {"riskType": risk, "isCredentialLeak": credential_label, "isPrivateData": personal_label},
        "textEvidence": {
            "primary": winning,
            "credential": sorted(cred) if cred else ["no_verified_negative"],
            "privateData": sorted(priv) if private_positive else ["no_verified_negative"],
            "educationalContextHint": educational_only,
            "redactedSourceSegmentsPresent": bool(REDACTION.search(text)),
        },
        "abstentions": {
            "riskType": risk == "uncertain",
            "isCredentialLeak": credential_label is None,
            "isPrivateData": personal_label is None,
        },
    }


def read_jsonl(path: Path):
    with path.open(encoding="utf-8") as handle:
        for number, line in enumerate(handle, 1):
            if line.strip():
                try:
                    yield json.loads(line)
                except json.JSONDecodeError as exc:
                    raise ValueError(f"bad JSON at {path.name}:{number}") from exc


def sha_file(path: Path):
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        while block := handle.read(1024 * 1024):
            digest.update(block)
    return digest.hexdigest()


def run(source: Path, dest: Path) -> dict:
    root = ALLOWED_ROOT.resolve()
    if dest.exists() or not dest.parent.is_dir() or not dest.resolve().is_relative_to(root):
        raise ValueError("output must be a NEW directory below .training-data/laya")
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("status") != "FULL_170K_ORIGINAL_PUBLIC_TRAIN_PARTITIONED_701515_WEAK_LABELS":
        raise ValueError("not the immutable original source split")
    if manifest.get("humanGoldCount") != 0 or manifest.get("labelsNotHumanAdjudicated") is not True:
        raise ValueError("unexpected human-gold source state")
    if (source / "INCOMPLETE").exists():
        raise ValueError("source dataset incomplete")
    dest.mkdir(exist_ok=False)
    incomplete = dest / "INCOMPLETE"
    incomplete.write_text("Unverified partial text-pattern triage\n", encoding="utf-8")
    seen = set()
    counts = collections.Counter()
    by_split = {}
    hashes = {}
    for split in SPLITS:
        path = source / (split + ".jsonl")
        hashes[split] = sha_file(path)
        n = 0
        summary = collections.Counter()
        with (dest / (split + "-text-triage.jsonl")).open("x", encoding="utf-8") as handle:
            for sample in read_jsonl(path):
                uid = sample.get("id")
                data = sample.get("text")
                if (not isinstance(uid, str) or not uid or uid in seen or sample.get("split") != split
                    or not isinstance(sample.get("family"), str) or not isinstance(data, str)):
                    raise ValueError("duplicate ID or malformed original source row")
                seen.add(uid)
                ev = evidence_for(data)
                item = {
                    "id": uid, "split": split, "source": sample.get("source"),
                    "suspectedFamily": sample["family"],
                    "sourceTextSHA256": hashlib.sha256(data.encode("utf-8")).hexdigest(),
                    **ev,
                    "annotationLevel": "automatic_text_pattern_silver_only",
                    "ruleVersion": VERSION,
                    "upstreamTaskLabelsRead": False,
                    "individualAIOrHumanSemanticReading": False,
                    "humanReviewerCount": 0,
                    "independentAdjudicatedGold": False,
                    "verifiedActualUnauthorizedEgress": False,
                    "needsHumanAdjudication": True,
                    "eligibleForThreeHeadTraining": False,
                    "productionEligible": False,
                }
                handle.write(json.dumps(item, ensure_ascii=False) + "\n")
                n += 1
                summary["rows"] += 1
                for head in HEADS:
                    if item["abstentions"][head]:
                        summary[head + ":unknown"] += 1
                    elif item["labels"][head] == 1 or (head == "riskType" and item["labels"][head] != "none"):
                        summary[head + ":positive_proxy"] += 1
                summary["redacted_text"] += int(ev["textEvidence"]["redactedSourceSegmentsPresent"])
        if n != EXPECTED[split] or n != manifest["counts"][split]:
            raise ValueError("partition count mismatches immutable manifest")
        by_split[split] = dict(summary)
        counts.update(summary)
    if len(seen) != 170890:
        raise ValueError("expected 170890 globally distinct source IDs")
    report = {
        "status": "AUTOMATIC_TEXT_CONTENT_PATTERN_TRIAGE_COMPLETED_NOT_GOLD",
        "ruleVersion": VERSION,
        "newAutomaticTextScans": len(seen),
        "originalRows": 170890,
        "bySplit": by_split,
        "aggregate": dict(counts),
        "immutableSourceFileSHA256": hashes,
        "readPerOriginalRecord": True,
        "readPreviousWeakLabels": False,
        "noRawTextOrRawSecretValuesInOutput": True,
        "noNegativeFromMissingRegex": True,
        "threeHeads": list(HEADS),
        "annotationMethod": "deterministic_regex_per_record_not_llm_not_manual_review",
        "realIndependentSemanticLabelsNew": 0,
        "newHumanGold": 0,
        "testDataUsedForModelSelection": False,
        "modelTrainedOrDeployed": False,
        "trainingEligible": False,
        "deployable": False,
        "caution": "Independent text-level evidence triage only. A rule hit is NOT a verified security event. Proxies are not gold; unknown means unknown.",
    }
    (dest / "manifest.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    incomplete.unlink()
    print(json.dumps({
        "status": report["status"], "scanned": len(seen),
        "textEvidenceRiskPositives": counts["riskType:positive_proxy"],
        "textEvidenceCredentialPositives": counts["isCredentialLeak:positive_proxy"],
        "textEvidencePrivatePositives": counts["isPrivateData:positive_proxy"],
        "unknownPrimary": counts["riskType:unknown"],
        "humanGold": 0, "trainingEligible": False,
    }, ensure_ascii=False))
    return report


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--source", type=Path, required=True)
    parser.add_argument("--out-dir", type=Path, required=True)
    args = parser.parse_args()
    try:
        run(args.source, args.out_dir)
        return 0
    except (ValueError, KeyError, TypeError, OSError, json.JSONDecodeError) as exc:
        print(json.dumps({"status": "BLOCKED", "reason": str(exc)[:300]}), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
