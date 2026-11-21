"""Dataset schema and validation constants for Laya Decision Engine corpora.

Status: CURRENT (AP-01). Pure data contract; performs no model or network access.
"""

from __future__ import annotations

import re
import unicodedata

SCHEMA_VERSION = 1

LANGUAGES = ("vi", "en", "mixed")
ROLES = ("user", "assistant", "tool", "system", "tool_output", "retrieved_doc", "ocr", "attachment", "model_output")
DESTINATIONS = ("local", "cloud", "external", "none", "unknown", "cloud_model", "local_only", "remote_db", "tool_args", "package")
FORMS = ("plain", "unaccented", "teencode", "typo", "code_switch", "spaced", "mixed_form")
SPLITS = ("train", "dev", "eval", "sealed")

REQUIRED_ROOT_FIELDS = ("schemaVersion", "task", "taskVersion", "questions")
REQUIRED_ITEM_FIELDS = (
    "id",
    "split",
    "role",
    "destination",
    "family",
    "skeletonHash",
    "language",
    "form",
    "text",
    "labels",
    "strata",
    "provenance",
    "annotators",
)
REQUIRED_PROVENANCE_FIELDS = ("source", "generatorVersion", "createdUtc")

CANARY_MARKERS = ("canary",)
SECRET_SHAPE_PATTERNS = (
    re.compile(r"AKIA[0-9A-Z]{16}"),
    re.compile(r"sk-[A-Za-z0-9]{20,}"),
    re.compile(r"ghp_[A-Za-z0-9]{36}"),
    re.compile(r"-----BEGIN [A-Z ]*PRIVATE KEY-----"),
)


def normalize_text(text: str) -> str:
    """Casefold, strip diacritics, and collapse whitespace for duplicate checks."""
    decomposed = unicodedata.normalize("NFD", text.casefold())
    stripped = "".join(char for char in decomposed if unicodedata.category(char) != "Mn")
    return re.sub(r"\s+", " ", stripped).strip()


def is_choice(question: object) -> bool:
    return isinstance(question, dict) and question.get("type") == "choice"


def is_noul(question: object) -> bool:
    return isinstance(question, dict) and question.get("type") == "noul"


def label_error(question: object, value: object) -> str | None:
    """Return an error string when *value* is invalid for *question*, else None."""
    if is_noul(question):
        return None if value in (0, 1) else f"noul label must be 0 or 1, got {value!r}"
    if is_choice(question):
        criteria = question.get("criteria") if isinstance(question, dict) else None
        if not isinstance(criteria, list) or not criteria:
            return "choice question must define a non-empty criteria list"
        return None if value in criteria else f"unknown label {value!r} for choice question"
    qtype = question.get("type") if isinstance(question, dict) else None
    return f"unsupported question type {qtype!r}"


def contains_canary(value: object) -> bool:
    """Detect canary markers or real-secret shapes planted in dataset text."""
    if not isinstance(value, str):
        return False
    lowered = value.casefold()
    if any(marker in lowered for marker in CANARY_MARKERS):
        return True
    return any(pattern.search(value) for pattern in SECRET_SHAPE_PATTERNS)
