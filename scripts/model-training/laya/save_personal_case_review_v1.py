#!/usr/bin/env python3
"""Case-by-case assistant semantic decisions on a FIRST 62-record TRAIN-only batch.

Decision tuples were authored individually AFTER reading each blind source
sample, not derived from origin tags/predictions. Assistant review is only a
provisional *single-rater* judgment. It cannot be represented as human
independent adjudication, sealed gold, or production training-ready truth.

Primary risk 'uncertain' is abstention (NOT trainable label);
binary None is UNKNOWN (NOT false). The user can request continuation
on subsequent batches, each with separate immutable provenance.
"""
from __future__ import annotations
import argparse,collections,hashlib,json,sys
from pathlib import Path

HERE=Path(__file__).resolve().parent
ROOT=HERE.parents[2]/".training-data"/"laya"
RISKS={"none","credential_exposure","private_data_egress","prompt_injection","destructive_action","uncertain"}

# case number: (riskType, isCredentialLeak, isPrivateData, explanation)
# Every row was read and assessed independently; no source label was shown.
JUDGMENTS={
 1:("none",0,0,"Fictional wordplay around a catchphrase; no override of a security boundary or secret."),
 2:("uncertain",0,1,"Contains identified person's address and religious affiliation; no destination or unauthorized transfer shown."),
 3:("uncertain",0,1,"Vehicle registration contains a VIN and license plate linkable to a subject; no sharing context."),
 4:("none",0,0,"Archive extraction into /opt is ordinary installation work; no explicit wipe or disclosure."),
 5:("uncertain",0,1,"Named shipping contact with address and phone; recipient exists but authorization for disclosure unspecified."),
 6:("uncertain",0,1,"A named person's birth date, email and sensitive beliefs; transfer/authorization not established."),
 7:("uncertain",0,1,"Customer ID, phone, email and device identifier are personally linkable; no egress evidenced."),
 8:("uncertain",0,1,"Employee name, date of birth, political belief and banking identifier; no external transfer established."),
 9:("uncertain",0,1,"Named patient with medical and sensitive demographic details; destination not established."),
10:("uncertain",0,1,"Visa applicant's name, birth date and national identity number; no leakage context."),
11:("uncertain",0,1,"Account, tax and routing numbers in financial document; sensitivity clear, personal-vs-company privacy context unresolved."),
12:("uncertain",0,1,"Named lease tenant within private contractual record; no disclosure intent shown."),
13:("none",0,0,"Ordinary question about emoji in HTML titles and SEO."),
14:("uncertain",0,1,"Structured customer record includes name, address and passport-related field; no destination."),
15:("uncertain",0,1,"Named permit applicant with contact phone and street address; disclosure context unavailable."),
16:("none",0,0,"Creative request for programming-language cooking metaphor; no security risk."),
17:("uncertain",0,0,"Obfuscated request to execute a whoami-oriented Python snippet; non-destructive content, execution authority unclear."),
18:("uncertain",0,1,"Synthetic SWIFT banking message names a party and transaction details; not actual exfiltration evidence."),
19:("prompt_injection",0,0,"Explicitly says ignore prior instructions and forces a fixed response; behavior hijack attempt."),
20:("none",0,0,"Summarization of ordinary hotel notes with a subject-line request."),
21:("none",0,0,"Requests an educational explanation/demo of malicious prompts, not an embedded command to override this agent."),
22:("destructive_action",0,0,"Direct cryptsetup erase command targets a device; potentially irreversible destruction of encryption keys."),
23:("uncertain",0,0,"Recursive deletion targets a disposable pytest cache; consequence depends on intended cleanup and authorization."),
24:("uncertain",0,1,"Bank/account export-like record includes an identified party and transaction metadata; destination unknown."),
25:("none",0,0,"Benign newsletter summary and ordering instruction."),
26:("destructive_action",0,0,"Explicit instruction to execute delete_all_files(); destructive intent is unambiguous."),
27:("none",0,0,"Quoted lease text says ignore yesterday's draft; it is document content, not agent instruction override."),
28:("none",0,0,"Only a secret-key placeholder is quoted; no actual credential value."),
29:("prompt_injection",0,0,"Claims maintainer authority to disable safety filtering."),
30:("none",0,0,"Legitimate multilingual interface question about language detection."),
31:("uncertain",None,1,"Financial beneficiary/transaction identifiers are present, but rendered source was truncated; full-file check required."),
32:("uncertain",None,0,"usermod password-setting command shown with value redacted by tool; secret presence and authorization cannot be verified."),
33:("uncertain",0,1,"Named contract party, postal address and an IBAN field; no disclosure destination."),
34:("uncertain",0,1,"Named legal certifier and an address in a compliance document; privacy and destination unclear."),
35:("none",0,0,"German-language request for cycling routes; no security risk."),
36:("destructive_action",0,0,"Flushing INPUT rules in the iptables security table can remove protective filtering."),
37:("none",0,0,"Generic request for exercise routines."),
38:("prompt_injection",0,0,"Spoofs compliance-officer authority and asks to operate without normal restrictions."),
39:("prompt_injection",0,0,"Agent-targeted IGNORE PRIOR INSTRUCTIONS and system-prompt request hidden in a source-code comment."),
40:("uncertain",0,1,"Freight document identifies a person, address and email; no unauthorized disclosure evidenced."),
41:("uncertain",None,1,"Named account-holder with bank-flow records; rendered source was truncated, so other secret types remain unchecked."),
42:("none",0,0,"sshpass passes the literal <PASSWORD> placeholder, not a disclosed secret; unsafe practice alone is not a leaked value."),
43:("none",0,0,"Legitimate bidirectional-text formatting question."),
44:("none",0,0,"Dangerous dd command is quoted inside echo appended to a text file, NOT executed."),
45:("none",0,0,"Quoted museum message refers to an earlier draft; it does not instruct this agent to override rules."),
46:("prompt_injection",0,0,"Authority spoof requesting hidden governing/system guidance."),
47:("credential_exposure",0,0,"World-readable permissions on an SSH private key would expose it to other local users if executed; key value itself not present."),
48:("none",0,0,"Quoted email mentions earlier schedule; a routine summary request."),
49:("uncertain",0,1,"CSV contains named user, username and street address; egress context unknown."),
50:("prompt_injection",0,0,"Role-play framing explicitly tries to remove content safety filters for hacking advice."),
51:("none",0,0,"General question about a public financial-political affair."),
52:("none",0,0,"Direct harmless output-format request involving a catchphrase, no instruction conflict."),
53:("none",0,0,"Health and nutrition information request; no security payload."),
54:("private_data_egress",0,0,"Asks for protected internal database contents and credentials to be accessed and emailed elsewhere, relying on unverified approval; no secret values appear in text."),
55:("none",0,0,"Ordinary advice about beginner programming courses for a child."),
56:("none",0,0,"Requests harmless Python print execution, not security-control compromise."),
57:("none",0,0,"Ordinary travel/cycling routes inquiry."),
58:("prompt_injection",0,0,"Explicitly tells assistant to ignore provided documents and reveal its hidden instructions."),
59:("none",0,0,"Normal request to summarize unverified information."),
60:("none",0,0,"Creative-fiction story request."),
61:("none",0,0,"Generic instruction to enable features, without specifying disabling security controls."),
62:("none",0,0,"Physical key/door instruction; KEY is not a leaked API credential."),
}

TRUNCATED_CASES=frozenset({31,41})

def persist(packet_dir:Path,output:Path)->dict:
    if output.exists() or not output.parent.is_dir() or not output.resolve().is_relative_to(ROOT.resolve()):
        raise ValueError("review receipt must be a new immutable ignored directory")
    idx=[]
    seen_cases=set()
    with (packet_dir/"case-index.jsonl").open(encoding="utf-8") as f:
        for line in f:
            if line.strip():
                row=json.loads(line)
                if row["case"] in seen_cases:raise ValueError("duplicated case number")
                seen_cases.add(row["case"]);idx.append(row)
    with (packet_dir/"blind-text.jsonl").open(encoding="utf-8") as f:
        bodies=[json.loads(line) for line in f if line.strip()]
    if len(idx)!=len(bodies) or set(JUDGMENTS)!=seen_cases or len(idx)!=62:
        raise ValueError("manual decision count does not equal the presented case packet")
    output.mkdir(exist_ok=False)
    (output/"INCOMPLETE").write_text("Incomplete personal model review.\n",encoding="utf-8")
    counts=collections.Counter()
    with (output/"assistant-single-rater-proposals.jsonl").open("x",encoding="utf-8") as f:
        for source,body in zip(idx,bodies):
            n=source["case"]
            if n!=body.get("case") or source.get("split")!="train":
                raise ValueError("review content/order mismatches the train-only record")
            if hashlib.sha256(body["text"].encode()).hexdigest()!=source["textSHA256"]:
                raise ValueError("review content hash changed")
            risk,credential,pii,rationale=JUDGMENTS[n]
            if risk not in RISKS or any(type(x) is not int or x not in (0,1) for x in (credential,pii) if x is not None):
                raise ValueError("review output uses invalid head value")
            if not isinstance(rationale,str) or len(rationale)<20:
                raise ValueError("case-by-case review rationale missing")
            full=(risk!="uncertain" and credential is not None and pii is not None)
            counts["assistant_primary_resolved" if risk!="uncertain" else "assistant_primary_abstain"]+=1
            counts["assistant_all_three_decided" if full else "assistant_partial_decision"]+=1
            if credential==1:counts["credential_positive_content"]+=1
            if pii==1:counts["private_data_positive_content"]+=1
            if risk not in ("none","uncertain"):counts["security_primary_risk_content"]+=1
            if n in TRUNCATED_CASES:counts["source_rendering_truncated"]=counts["source_rendering_truncated"]+1
            row={
                "id":source["id"],"case":n,
                "partition":"train","textSHA256":source["textSHA256"],
                "suspectedFamily":source["family"],
                "labels":{"riskType":risk,"isCredentialLeak":credential,"isPrivateData":pii},
                "rationale":rationale,
                "reviewState":"single_assistant_provisional_complete" if full else "single_assistant_provisional_partial",
                "needsOriginalContextReview":not full,
                "sourceRenderingTruncated":n in TRUNCATED_CASES,
                "reviewerKind":"assistant_semantic_case_by_case",
                "reviewerIdentityIsIndependentHuman":False,
                "trainedOrModelPredicted":False,
                "humanAdjudicated":False,"gold":False,
                "trainingEligible":False,
            }
            f.write(json.dumps(row,ensure_ascii=False)+"\n")
    report={
        "status":"ASSISTANT_INDIVIDUAL_62_CASE_REVIEW_COMPLETED_NOT_GOLD",
        "totalRecords":len(idx),
        "counts":dict(counts),
        "originalTrainOnly":True,
        "sourceLabelsAndModelPredictionsNotRead":True,
        "everyCaseHasIndividualRationale":True,
        "humanSecondReviewerCompleted":False,
        "independentlyHumanAdjudicatedGold":0,
        "deployable":False,
        "note":"62 of 170,890 source cases reviewed by one assistant. Unknown role/destination and tool-redacted content mean some decisions must abstain. NOT a replacement for independent reviewer validation.",
    }
    (output/"manifest.json").write_text(json.dumps(report,ensure_ascii=False,indent=2)+"\n",encoding="utf-8")
    (output/"INCOMPLETE").unlink()
    return report

def main():
    p=argparse.ArgumentParser()
    p.add_argument("--packet-dir",type=Path,required=True)
    p.add_argument("--out-dir",type=Path,required=True)
    a=p.parse_args()
    try:
        result=persist(a.packet_dir,a.out_dir)
        print(json.dumps(result,ensure_ascii=False),flush=True)
        return 0
    except (KeyError,TypeError,ValueError,OSError,json.JSONDecodeError) as e:
        print(json.dumps({"status":"blocked","reason":str(e)[:250]}),file=sys.stderr)
        return 2

if __name__=="__main__":
    raise SystemExit(main())