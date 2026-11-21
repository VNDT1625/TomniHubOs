#!/usr/bin/env python3
"""Credential triage uses synthetic span tags only, never labels or test leakage."""
from __future__ import annotations
import sys,unittest
from pathlib import Path
HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from prepare_credential_priority_review import select


def candidate(name,tags,split="train",approved=False):
 return {"id":name,"reportedPiiSpanTypes":tags,
         "origin":{"sourceSplit":split},
         "trainingEligible":approved}


class CredentialTriageTests(unittest.TestCase):
 def test_filter_and_source_test_quarantine(self):
  rows=[
   candidate("train_password",["password"]),
   candidate("train_api",["api_key"]),
   candidate("already_reviewed",["password"]),
   candidate("test_case",["password"],split="test"),
   candidate("general_pii",["name","ssn"]),
   candidate("preapproved",["api_key"],approved=True),
  ]
  selected,info=select({"already_reviewed"},"gretel",rows,2)
  self.assertEqual({row["id"] for row in selected},{"train_password","train_api"})
  self.assertEqual(info["matchesOutsideMainReview"],2)
  self.assertEqual(info["selected"],2)

 def test_no_inferred_credential_label_from_text(self):
  rows=[candidate("document_mentions_security",["password"])]
  chosen,_=select(set(),"nvidia",rows,1)
  self.assertNotIn("isCredentialLeak",chosen[0])
  self.assertNotIn("riskType",chosen[0])

if __name__=="__main__":
 unittest.main()
