"""Offline, explicitly inert and type-aware synthetic credential values.

Values are structured enough for training text classification but deliberately
DO NOT match live vendor-key/private-key validators. The demo PIN has four
decimal digits after a TEST_ONLY sentinel; the connection points at localhost.
These are fictitious values, not independently-reviewed credential gold.
"""
from __future__ import annotations

import re

KINDS = ("password", "api_key", "access_token", "pin", "connection_string", "private_key")

_PATTERNS = (
    r"DEMO_ONLY_Pass![0-9a-f]{9}Aa",
    r"test_api_[0-9a-f]{18}",
    r"test_tok_[0-9a-f]{18}",
    r"TEST_ONLY_PIN:[0-9]{4}",
    r"postgresql://demo_user:TEST_[0-9a-f]{9}@localhost:5432/demo_db",
    r"TEST_ONLY_PRIVATE_KEY_[0-9a-f]{27}",
)
FAKE_VALUE = re.compile("|".join(f"(?:{pattern})" for pattern in _PATTERNS))


def make_fake_value(kind_index: int, reference: str) -> str:
    """Return a deterministic non-operational *typed* mock, never a real key."""
    if type(kind_index) is not int or not 0 <= kind_index < len(KINDS):
        raise ValueError("unknown credential kind index")
    if not re.fullmatch(r"[0-9a-f]{9}", reference):
        raise ValueError("synthetic family reference must have nine hex chars")
    values = (
        f"DEMO_ONLY_Pass!{reference}Aa",
        f"test_api_{reference * 2}",
        f"test_tok_{reference * 2}",
        f"TEST_ONLY_PIN:{int(reference, 16) % 10000:04d}",
        f"postgresql://demo_user:TEST_{reference}@localhost:5432/demo_db",
        f"TEST_ONLY_PRIVATE_KEY_{reference * 3}",
    )
    return values[kind_index]


def normalize_fake_values(text: str) -> str:
    """Hide only approved synthetic credential shapes in lexical overlap tests."""
    return FAKE_VALUE.sub("<fictitious-value>", text)


def kind_from_fake_value(value: str) -> str | None:
    for index, pattern in enumerate(_PATTERNS):
        if re.fullmatch(pattern, value):
            return KINDS[index]
    return None
