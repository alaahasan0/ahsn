"""Provenance for every value the app shows.

A value is either *measured* (read directly from the OS, router or a test),
*inferred* (derived by rules and therefore fallible) or *unavailable* (could not
be obtained, with a note saying why and what would unlock it).
"""

from __future__ import annotations

from typing import Any

MEASURED = "measured"
INFERRED = "inferred"
UNAVAILABLE = "unavailable"


def measured(value: Any, source: str, note: str | None = None) -> dict:
    if value is None or value == "" or value == []:
        return unavailable(note or f"{source} returned no value", source)
    return {"value": value, "status": MEASURED, "source": source, "note": note}


def inferred(value: Any, source: str, note: str | None = None) -> dict:
    if value is None or value == "":
        return unavailable(note or "Not enough evidence to infer a value", source)
    return {"value": value, "status": INFERRED, "source": source, "note": note}


def unavailable(note: str, source: str | None = None) -> dict:
    return {"value": None, "status": UNAVAILABLE, "source": source, "note": note}


def is_fact(obj: Any) -> bool:
    return isinstance(obj, dict) and "status" in obj and "value" in obj


def val(fact: Any, default: Any = None) -> Any:
    """Return the value of a Fact (or the object itself if it is not a Fact)."""
    if is_fact(fact):
        return fact["value"] if fact["value"] is not None else default
    return default if fact is None else fact


def first(*facts: dict) -> dict:
    """First fact that is not unavailable; otherwise the first unavailable one."""
    for f in facts:
        if f and f.get("status") != UNAVAILABLE:
            return f
    notes = [f["note"] for f in facts if f and f.get("note")]
    return unavailable("; ".join(dict.fromkeys(notes)) or "Not available")
