"""
pdfextract artefact -> ExtractResult (contracts/extract, version 1.0).

Pure: no network, no environment, no pdfextract import. The field mapping is the one
src/pipeline/manual.ts documents for the copied prompt, so a PDF reads the same whichever way it
was extracted:

    shorttext -> name            longtext -> description
    qty       -> quantity        qu       -> unit
    refno     -> source.ref      page     -> source.page
    capturemode -> capture       attributes, confidence, note: as they are
    heading, subheading, itemtype, matflow, kg_ranking, obd1_ranking,
    related_refno, related_refno_evidence -> extensions (the framework does not interpret them)

`include: false` follows the manual prompt's rule: alternative, as-needed and surcharge positions
(itemtype) and positions whose material leaves the building or never stays in it (matflow
entsorgung, neutral) are no component in the building.
"""
from __future__ import annotations

import re
from typing import Any

CONTRACT_VERSION = "1.0"
EXTRACTOR = {"name": "assay-pdfextract", "version": "0.1.0"}

EXTENSION_FIELDS = (
    "heading", "subheading", "itemtype", "matflow",
    "kg_ranking", "obd1_ranking", "related_refno", "related_refno_evidence",
)
NOT_IN_BUILDING_ITEMTYPES = {"alternativ", "bedarf", "zuschlag"}
NOT_IN_BUILDING_MATFLOWS = {"entsorgung", "neutral"}
CAPTURES = {"text", "ocr", "handwritten"}


def _cut(value: str | None, limit: int) -> str | None:
    if value is None:
        return None
    return value if len(value) <= limit else value[: limit - 1] + "…"


def _position_id(position: dict, index: int, taken: set[str]) -> str:
    """The document's own number when it is there and unique, else page and running number."""
    ref = (position.get("refno") or "").strip().rstrip(".")
    candidate = re.sub(r"\s+", "", ref)[:128] if ref else ""
    if not candidate or candidate in taken:
        candidate = f"s{position.get('page') or 0}-p{index + 1}"
    taken.add(candidate)
    return candidate


def _attributes(position: dict) -> list[dict]:
    out = []
    for attribute in position.get("attributes") or []:
        key, value = (attribute.get("key") or "").strip(), attribute.get("value")
        if not key or value is None:
            continue
        item: dict[str, Any] = {"key": key[:128], "value": str(value)}
        if isinstance(attribute.get("numeric"), (int, float)):
            item["numeric"] = attribute["numeric"]
        if attribute.get("unit"):
            item["unit"] = str(attribute["unit"])[:32]
        out.append(item)
    return out


def to_position(position: dict, index: int, taken: set[str]) -> dict:
    name = (position.get("shorttext") or "").strip() or (position.get("longtext") or "").strip().split("\n")[0]
    page = position.get("page")
    result: dict[str, Any] = {
        "id": _position_id(position, index, taken),
        "name": _cut(name or "(ohne Kurztext)", 500),
        "description": position.get("longtext"),
        "quantity": position.get("qty"),
        "unit": _cut(position.get("qu"), 32),
        "attributes": _attributes(position),
        "source": {
            "page": page if isinstance(page, int) and page >= 1 else None,
            "ref": position.get("refno"),
        },
        "confidence": min(1.0, max(0.0, float(position.get("confidence") or 0.0))),
        "capture": position.get("capturemode") if position.get("capturemode") in CAPTURES else "text",
        "note": _cut(position.get("note"), 1000),
        "extensions": {k: position[k] for k in EXTENSION_FIELDS if position.get(k) not in (None, [], "")},
    }
    if (position.get("itemtype") in NOT_IN_BUILDING_ITEMTYPES
            or position.get("matflow") in NOT_IN_BUILDING_MATFLOWS):
        result["include"] = False
    return result


def to_result(artefact: dict, job_id: str, started_at: str, finished_at: str) -> dict:
    """An ExtractResult for one pdfextract artefact."""
    source = artefact.get("source") or {}
    total = int(source.get("requests_total") or 0)
    failed = int(source.get("requests_failed") or 0)
    taken: set[str] = set()
    positions = [to_position(p, i, taken) for i, p in enumerate(artefact.get("positions") or [])]

    warnings = [_cut(str(w), 1000) for w in artefact.get("warnings") or []]
    classification = artefact.get("classification") or {}
    if classification.get("doctype_code"):
        warnings.append(f"Dokumenttyp: {classification['doctype_code']}")
    if total == 0:
        warnings.append("Keine Seite mit Bauprodukt-Positionen gefunden (Triage), nichts extrahiert.")

    usage = artefact.get("usage") or {}
    result: dict[str, Any] = {
        "contract_version": CONTRACT_VERSION,
        "job_id": job_id,
        "extractor": EXTRACTOR,
        "units": {"total": total, "failed": failed},
        "resume_token": None,
        "warnings": warnings,
        "usage": {
            "model": source.get("model"),
            "model_calls": total,
            "input_tokens": usage.get("input", 0),
            "output_tokens": usage.get("output", 0),
            "thinking_tokens": usage.get("thinking", 0),
            "cache_read_tokens": usage.get("cache_read", 0),
        },
        "started_at": started_at,
        "finished_at": finished_at,
    }
    if total and failed == total:
        result.update(outcome="failed", positions=[], failure={
            "code": "internal", "retryable": True,
            "message": _cut("; ".join(str(w) for w in artefact.get("warnings") or []) or "Alle Seitenpakete fehlgeschlagen", 2000),
        })
    else:
        result.update(outcome="partial" if failed else "complete", positions=positions)
    return result


def failed_result(job_id: str, code: str, retryable: bool, message: str, started_at: str, finished_at: str) -> dict:
    return {
        "contract_version": CONTRACT_VERSION,
        "job_id": job_id,
        "extractor": EXTRACTOR,
        "outcome": "failed",
        "units": {"total": 0, "failed": 0},
        "resume_token": None,
        "positions": [],
        "failure": {"code": code, "retryable": retryable, "message": _cut(message, 2000)},
        "warnings": [],
        "started_at": started_at,
        "finished_at": finished_at,
    }
