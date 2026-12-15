"""
The PDF extractor without AWS and without a model: the mapping onto the contract, the failures
run_job reports by itself, and the handler's deadline guard.

    cd extractors/pdf && python -m pytest tests -q
"""
import json
import sys
from pathlib import Path

import jsonschema
import pytest

PDF_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(PDF_DIR))
sys.path.insert(0, str(PDF_DIR / "src"))

from extractor import handler  # noqa: E402
from extractor.result import failed_result, to_result  # noqa: E402

SCHEMA = json.loads((PDF_DIR.parent.parent / "contracts" / "extract" / "result.schema.json").read_text(encoding="utf-8"))


def valid(result: dict) -> dict:
    jsonschema.validate(result, SCHEMA, cls=jsonschema.Draft202012Validator)
    return result


def position(**fields):
    base = {"page": 2, "refno": "01.02.0030", "shorttext": "Gipskartonwand", "longtext": "Ständerwand, 100 mm",
            "qty": 76.051, "qu": "m2", "itemtype": "grund", "matflow": "konsum", "capturemode": "text",
            "confidence": 0.9, "note": None, "heading": "01 Trockenbau", "subheading": None,
            "kg_ranking": ["340"], "obd1_ranking": ["Mineralische Baustoffe"], "related_refno": None,
            "related_refno_evidence": None,
            "attributes": [{"key": "dicke", "value": "100 mm", "numeric": 100.0, "unit": "mm"}]}
    return {**base, **fields}


def artefact(positions, total=2, failed=0, warnings=()):
    return {"source": {"model": "gemini-3.5-flash-lite", "requests_total": total, "requests_failed": failed},
            "classification": {"doctype_code": "lv"}, "positions": positions, "warnings": list(warnings),
            "usage": {"input": 1000, "output": 500, "thinking": 200, "cache_read": 300}}


def test_a_position_maps_onto_the_contract():
    result = valid(to_result(artefact([position()]), "job-1", "2026-12-15T10:00:00Z", "2026-12-15T10:01:00Z"))
    p = result["positions"][0]
    assert result["outcome"] == "complete" and result["units"] == {"total": 2, "failed": 0}
    assert (p["id"], p["name"], p["quantity"], p["unit"]) == ("01.02.0030", "Gipskartonwand", 76.051, "m2")
    assert p["source"] == {"page": 2, "ref": "01.02.0030"}
    assert p["attributes"] == [{"key": "dicke", "value": "100 mm", "numeric": 100.0, "unit": "mm"}]
    assert p["extensions"] == {"heading": "01 Trockenbau", "itemtype": "grund", "matflow": "konsum",
                               "kg_ranking": ["340"], "obd1_ranking": ["Mineralische Baustoffe"]}
    assert "include" not in p
    assert result["usage"]["model_calls"] == 2 and "Dokumenttyp: lv" in result["warnings"]


@pytest.mark.parametrize("fields", [{"itemtype": "bedarf"}, {"itemtype": "zuschlag"}, {"matflow": "entsorgung"}, {"matflow": "neutral"}])
def test_lines_that_stay_out_of_the_building(fields):
    result = valid(to_result(artefact([position(**fields)]), "job-1", "2026-12-15T10:00:00Z", "2026-12-15T10:01:00Z"))
    assert result["positions"][0]["include"] is False


def test_ids_stay_unique_without_or_with_repeated_numbers():
    positions = [position(), position(), position(refno=None, page=3)]
    ids = [p["id"] for p in valid(to_result(artefact(positions), "j", "2026-12-15T10:00:00Z", "2026-12-15T10:01:00Z"))["positions"]]
    assert ids == ["01.02.0030", "s2-p2", "s3-p3"]


def test_failed_packages_make_partial_all_failed_make_failed():
    partial = valid(to_result(artefact([position()], total=3, failed=1, warnings=["Seiten [5] fehlgeschlagen"]), "j", "2026-12-15T10:00:00Z", "2026-12-15T10:01:00Z"))
    assert partial["outcome"] == "partial" and len(partial["positions"]) == 1
    failed = valid(to_result(artefact([], total=2, failed=2, warnings=["Zeitueberschreitung"]), "j", "2026-12-15T10:00:00Z", "2026-12-15T10:01:00Z"))
    assert failed["outcome"] == "failed" and failed["failure"]["retryable"] is True


def test_a_document_without_positions_is_complete_with_a_warning():
    result = valid(to_result(artefact([], total=0), "j", "2026-12-15T10:00:00Z", "2026-12-15T10:01:00Z"))
    assert result["outcome"] == "complete" and result["positions"] == []
    assert any("nichts extrahiert" in w for w in result["warnings"])


@pytest.mark.parametrize("job, data, code", [
    ({"contract_version": "2.0", "document": {"name": "a.pdf"}}, b"%PDF", "unsupported_contract"),
    ({"contract_version": "1.0", "document": {"name": "a.xlsx", "media_type": "application/vnd.ms-excel"}}, b"x", "unsupported_format"),
    ({"contract_version": "1.0", "document": {"name": "a.pdf"}}, b"", "unreadable"),
    ({"contract_version": "1.0", "document": {"name": "a.pdf"}}, b"no pdf at all", "unreadable"),
])
def test_run_job_refuses_without_a_model_call(job, data, code):
    result = valid(handler.run_job({"job_id": "j", **job}, data))
    assert result["outcome"] == "failed" and result["failure"]["code"] == code


def test_handler_skips_the_model_after_the_deadline(monkeypatch):
    written = []
    monkeypatch.setattr(handler, "configure", lambda: None)
    monkeypatch.setattr(handler, "run_job", lambda job, data: pytest.fail("no model call after the deadline"))
    monkeypatch.setattr(handler, "write_result", lambda job, result: written.append(result))
    job = {"contract_version": "1.0", "job_id": "j", "deadline": "2020-01-01T00:00:00Z",
           "document": {"name": "a.pdf", "location": {"kind": "url", "url": "https://example.invalid/a.pdf"}},
           "result_location": {"kind": "s3", "bucket": "b", "key": "results/j.json"}}
    handler.handler({"Records": [{"body": json.dumps(job)}]})
    assert valid(written[0])["failure"]["code"] == "internal"


def test_failed_result_is_valid():
    valid(failed_result("j", "quota_exhausted", True, "x" * 3000, "2026-12-15T10:00:00Z", "2026-12-15T10:00:01Z"))
