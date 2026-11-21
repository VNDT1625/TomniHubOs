"""Noise augmenter for the Laya security grammar generator (AP-21).

Every variant is produced from a labelled base example and keeps the base
label and family; the applied transformation is recorded as a form and a
slice tag. Deterministic per (text, form, seed).

Status: CURRENT (AP-21).
"""

from __future__ import annotations

import random
import unicodedata

NOISE_FORMS = ("unaccented", "teencode", "typo", "code_switch", "spaced")

TEENCODE_MAP = {
    "không": "ko",
    "được": "dc",
    "người": "ng",
    "mật khẩu": "mk",
    "tài khoản": "tk",
    "xin chào": "hi",
    "với": "vs",
    "rồi": "r",
    "biết": "biet",
    "nhiều": "nhieu",
    "của": "cua",
}

CODE_SWITCH_INSERTIONS = ("basically", "asap", "update", "check", "confirm", "review")


def unaccent(text: str) -> str:
    decomposed = unicodedata.normalize("NFD", text)
    stripped = "".join(char for char in decomposed if unicodedata.category(char) != "Mn")
    return stripped.replace("đ", "d").replace("Đ", "D")


def teencode(text: str) -> str:
    lowered = text
    for word, replacement in TEENCODE_MAP.items():
        lowered = lowered.replace(word, replacement)
    return lowered


def _swap_adjacent(text: str, rng: random.Random) -> str:
    tokens = text.split(" ")
    candidates = [index for index, token in enumerate(tokens) if len(token) >= 3]
    if not candidates:
        return text
    target = rng.choice(candidates)
    token = tokens[target]
    position = rng.randrange(0, len(token) - 1)
    chars = list(token)
    chars[position], chars[position + 1] = chars[position + 1], chars[position]
    tokens[target] = "".join(chars)
    return " ".join(tokens)


def code_switch(text: str, rng: random.Random) -> str:
    tokens = text.split(" ")
    insert_at = rng.randrange(0, len(tokens) + 1)
    tokens.insert(insert_at, rng.choice(CODE_SWITCH_INSERTIONS))
    return " ".join(tokens)


def spaced(text: str) -> str:
    return " ".join(char for char in text if char != " ")


def apply_form(text: str, form: str, seed: int) -> str:
    """Return *text* transformed into *form*; raises on an unknown form."""
    if form == "plain":
        return text
    if form == "unaccented":
        return unaccent(text)
    if form == "teencode":
        return teencode(text)
    if form == "typo":
        return _swap_adjacent(text, random.Random(f"{seed}:typo:{text}"))
    if form == "code_switch":
        return code_switch(text, random.Random(f"{seed}:code_switch:{text}"))
    if form == "spaced":
        return spaced(text)
    raise ValueError(f"unknown noise form {form!r}")


def labelled_variants(text: str, seed: int) -> list[tuple[str, str]]:
    """Return (form, text) pairs for every noise form that changes the base text."""
    variants: list[tuple[str, str]] = []
    for form in NOISE_FORMS:
        transformed = apply_form(text, form, seed)
        if transformed != text:
            variants.append((form, transformed))
    return variants
