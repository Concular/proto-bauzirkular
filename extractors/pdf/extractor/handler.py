"""
PDF extractor Lambda: one SQS message is one ExtractJob (contracts/extract). It downloads the PDF,
runs assay's pdfextract on it (triage, text layer or page image, model, checks) and writes one
ExtractResult file. Like lambdas/extractor.ts it never touches DynamoDB, drafts or Concore.

Local run without AWS (needs GEMINI_API_KEY, costs a model run):

    cd extractors/pdf && python -m extractor.handler <file.pdf> [result.json]
"""
from __future__ import annotations

import hashlib
import json
import logging
import os
import re
import sys
import tempfile
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(HERE / "src"))

from extractor.result import failed_result, to_result  # noqa: E402

# The contract leaves limits to the extractor. 50 MB covers the largest LV scans seen so far.
MAX_DOCUMENT_BYTES = 50 * 1024 * 1024
KEY_PARAMETERS = {"gemini": ("GEMINI_API_KEY_PARAMETER", "GEMINI_API_KEY"),
                  "claude": ("ANTHROPIC_API_KEY_PARAMETER", "ANTHROPIC_API_KEY")}


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def configure() -> None:
    """
    Provider and key into the environment, before pdfextract is imported: its config reads them at
    import time. A key parameter that does not exist leaves the key unset; the model call then fails
    and the job ends as failed (no key, nothing to retry).
    """
    # pdfextract logs its progress at INFO; the Lambda runtime sets the root logger to WARNING.
    logging.getLogger().setLevel(logging.INFO)
    provider = (os.environ.get("EXTRACT_MODEL_PROVIDER") or "gemini").strip().lower()
    os.environ.setdefault("BACKEND", provider)
    parameter_env, key_env = KEY_PARAMETERS.get(provider, (None, None))
    parameter = os.environ.get(parameter_env or "")
    if parameter and not os.environ.get(key_env):
        import boto3
        ssm = boto3.client("ssm")
        try:
            value = ssm.get_parameter(Name=parameter, WithDecryption=True)["Parameter"]["Value"].strip()
        except ssm.exceptions.ParameterNotFound:
            value = ""
        if value:
            os.environ[key_env] = value


def run_job(job: dict, data: bytes) -> dict:
    """The ExtractResult for one job and the bytes of its document. Never raises."""
    started_at = now()
    job_id = job["job_id"]

    def failed(code: str, retryable: bool, message: str) -> dict:
        return failed_result(job_id, code, retryable, message, started_at, now())

    if not str(job.get("contract_version", "")).startswith("1."):
        return failed("unsupported_contract", False, f"Contract {job.get('contract_version')} is not supported.")
    document = job.get("document") or {}
    if not (document.get("name", "").lower().endswith(".pdf") or document.get("media_type") == "application/pdf"):
        return failed("unsupported_format", False, f"Not a PDF: {document.get('media_type')} ({document.get('name')}).")
    if not data:
        return failed("unreadable", False, "The file is empty.")
    if len(data) > MAX_DOCUMENT_BYTES:
        return failed("too_large", False, f"{len(data)} bytes is over the limit of {MAX_DOCUMENT_BYTES}.")

    import fitz
    from assay.pdfextract import config, llm_backend, pipeline

    with tempfile.TemporaryDirectory(prefix="pdfextract-") as tmp:
        folder = Path(tmp)
        # The original name: triage and prompt read it as a hint (LV, Aufmass, Tuerliste ...).
        name = re.sub(r'[\\/:*?"<>|\x00-\x1f]', "_", Path(document.get("name") or "document").name)[:150] or "document"
        pdf = folder / (name if name.lower().endswith(".pdf") else f"{name}.pdf")
        pdf.write_bytes(data)
        try:
            with fitz.open(pdf) as opened:
                if opened.needs_pass:
                    return failed("unreadable", False, "The PDF is encrypted.")
        except Exception as exc:  # damaged file
            return failed("unreadable", False, f"PyMuPDF cannot open it: {exc}")

        # Artefacts go to the job's own temporary folder; Lambda can only write below /tmp.
        config.OUTPUT_DIR = folder / "out"
        try:
            pipeline.extract_file(pdf, backend=llm_backend.get_backend(), root=folder, force=True)
        except llm_backend.QuotaAusgeschoepft as exc:
            return failed("quota_exhausted", True, str(exc))
        except Exception as exc:
            return failed("internal", True, f"{type(exc).__name__}: {exc}")

        artefact_file = pipeline.artifact_path(hashlib.sha256(data).hexdigest())
        if not artefact_file.exists():
            return failed("internal", True, "pdfextract wrote no artefact.")
        artefact = json.loads(artefact_file.read_text(encoding="utf-8"))

    return to_result(artefact, job_id, started_at, now())


# ---------------------------------------------------------------- AWS side

def download(location: dict) -> bytes:
    if location.get("kind") == "s3":
        import boto3
        return boto3.client("s3").get_object(Bucket=location["bucket"], Key=location["key"])["Body"].read()
    with urllib.request.urlopen(location["url"], timeout=60) as response:  # presigned, https
        return response.read()


def write_result(job: dict, result: dict) -> None:
    location = job["result_location"]
    if location.get("kind") != "s3":
        raise ValueError("This extractor writes results to S3 only")
    import boto3
    boto3.client("s3").put_object(Bucket=location["bucket"], Key=location["key"],
                                  Body=json.dumps(result, ensure_ascii=False).encode("utf-8"),
                                  ContentType="application/json")


def deadline_passed(job: dict) -> bool:
    try:
        return datetime.fromisoformat(job["deadline"].replace("Z", "+00:00")) <= datetime.now(timezone.utc)
    except (KeyError, ValueError, AttributeError):
        return False


def handler(event: dict, context: object = None) -> None:
    configure()
    for record in event.get("Records", []):
        try:
            job = json.loads(record["body"])
            job_id, _ = job["job_id"], job["result_location"]
        except (ValueError, KeyError, TypeError):
            # Without a valid job there is no result location to report to.
            print("[pdf-extractor] invalid job; dropped", record.get("messageId"))
            continue
        if deadline_passed(job):
            # The framework already counts it as failed and would ignore the result: no model call.
            result = failed_result(job_id, "internal", True, "Deadline passed before the job started.", now(), now())
        else:
            try:
                result = run_job(job, download(job["document"]["location"]))
            except Exception as exc:  # download failed
                result = failed_result(job_id, "internal", True, f"Download failed: {exc}", now(), now())
        # If this write fails the message is not deleted; with one delivery it goes to the dead letters.
        write_result(job, result)
        print("[pdf-extractor]", job_id, result["outcome"], f"{len(result['positions'])} positions")


if __name__ == "__main__":
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    configure()
    path = Path(sys.argv[1])
    job = {"contract_version": "1.0", "job_id": f"local.{path.stem}"[:128],
           "document": {"name": path.name, "media_type": "application/pdf"}}
    output = json.dumps(run_job(job, path.read_bytes()), ensure_ascii=False, indent=1)
    if len(sys.argv) > 2:
        Path(sys.argv[2]).write_text(output, encoding="utf-8")
    else:
        print(output)
