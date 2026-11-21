#!/usr/bin/env python3
"""Ensure batched Laya inference has identical predictions/labels to full batch."""
from __future__ import annotations
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
import numpy as np
import torch

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
import train_and_evaluate as trainer


class TestBoundedPredictTask(unittest.TestCase):
    def test_chunks_preserve_prediction_order_and_labels(self):
        agent=SimpleNamespace(model=SimpleNamespace(eval=lambda:None))
        question={"type":"noul"}
        rows=[{"label":i%2,"pred":int(i%3!=0)} for i in range(47)]
        invocations=[]
        def batch(_agent,_question,examples,_key):
            invocations.append(len(examples))
            return {"examples":examples}
        def forward(_agent,batch,training=False):
            self.assertFalse(training)
            return torch.tensor([[0.,4.] if row["pred"] else [4.,0.]
                                 for row in batch["examples"]])
        def label(_question,value):
            return int(value)
        examples=[{"labels":{"isPrivateData":row["label"]},"pred":row["pred"]} for row in rows]
        with (patch.object(trainer,"make_batch",batch),
              patch.object(trainer,"forward",forward),
              patch.object(trainer,"serving_temperature",return_value=1.0),
              patch.object(trainer,"task_label",label)):
            pred,gold=trainer.predict_task(agent,question,examples,"isPrivateData",batch_size=16)
            self.assertEqual(invocations,[16,16,15])
            np.testing.assert_array_equal(pred,[row["pred"] for row in rows])
            np.testing.assert_array_equal(gold,[row["label"] for row in rows])
            with self.assertRaisesRegex(ValueError,"positive"):
                trainer.predict_task(agent,question,examples,"isPrivateData",batch_size=0)


if __name__=="__main__":
    unittest.main()
