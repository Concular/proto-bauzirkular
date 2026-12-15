"""
Copy assay's pdfextract into this folder, unchanged.

The extraction logic lives in the BauZirkular repository (gitlab.lrz.de/bauzirkular/bauzirkular,
src/assay/pdfextract). It is copied, not imported, so this prototype builds without access to that
repository. Change it there, then run this script and commit the result:

    python extractors/pdf/sync_pdfextract.py <path to a BauZirkular checkout>

SOURCE.txt records the commit the copy comes from, and whether that checkout had local changes.
The one module pdfextract needs from the rest of assay, assay.core.config, is replaced by a small
stand-in in src/assay/core/config.py that reads the same settings from the environment.
"""
import shutil
import subprocess
import sys
from pathlib import Path

# What the Lambda needs. Not copied: compare.py (two-model comparison), run_extract.py (command
# line), backfill_*.py (maintenance of old artefacts).
FILES = [
    "__init__.py",
    "config.py",
    "document_date.py",
    "extract_llm.py",
    "extract_text.py",
    "fingerprint.py",
    "llm_backend.py",
    "ocr_backend.py",
    "pipeline.py",
    "schema.py",
    "triage.py",
]


def main() -> None:
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    checkout = Path(sys.argv[1]).resolve()
    source = checkout / "src" / "assay" / "pdfextract"
    target = Path(__file__).resolve().parent / "src" / "assay" / "pdfextract"
    if not source.is_dir():
        sys.exit(f"No pdfextract package in {source}")

    if target.exists():
        shutil.rmtree(target)
    target.mkdir(parents=True)
    for name in FILES:
        shutil.copy2(source / name, target / name)

    def git(*args: str) -> str:
        return subprocess.run(["git", "-C", str(checkout), *args], capture_output=True, text=True, check=True).stdout.strip()

    commit = git("rev-parse", "HEAD")
    dirty = git("status", "--porcelain", "--", "src/assay/pdfextract")
    lines = [
        "assay pdfextract, copied by sync_pdfextract.py",
        f"commit: {commit}",
        f"branch: {git('rev-parse', '--abbrev-ref', 'HEAD')}",
        "local changes in src/assay/pdfextract at copy time:" + (" none" if not dirty else ""),
        *([f"  {line}" for line in dirty.splitlines()]),
        "files: " + ", ".join(FILES),
    ]
    (target.parent.parent.parent / "SOURCE.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print("\n".join(lines))


if __name__ == "__main__":
    main()
