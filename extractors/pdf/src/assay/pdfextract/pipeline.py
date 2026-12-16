"""
Orchestrierung der Extraktion.

Schreibt je PDF eine JSON-Datei nach output/<sha256>.json und fasst die
Datenbank nicht an. Das ist die Trennung, auf die es ankommt: dieser Teil
kostet Geld und laeuft einmal, der Import in setup/ ist kostenlos und
beliebig wiederholbar.

Ablauf je Datei:
    1. Triage          lokal, kostenlos -> welche Seiten, welcher Pfad
    2. Idempotenz      output/<sha256>.json vorhanden? -> ueberspringen
    3. Klassifikation  Regeln, LLM nur bei Unsicherheit
    4. Extraktion      Text- und Vision-Pfad getrennt, dann zusammengefuehrt
    5. Artefakt        JSON schreiben

Drei Betriebsarten:
    triage_only=True   Stufe 1 allein. Kein API-Schluessel noetig, kein
                       Netzverkehr. Zeigt, welche Seiten uebrig blieben.
    dry_run=True       zusaetzlich die Kostenschaetzung. Braucht einen
                       Schluessel, weil count_tokens ein API-Aufruf ist,
                       kostet aber nichts.
    beides False       der bezahlte Lauf.
"""

import json
import logging
import math
import os
import re
import sys
import threading
import time
from collections import Counter
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone
from pathlib import Path

from assay.pdfextract import (
    config,
    extract_llm,
    fingerprint,
    extract_text,
    llm_backend,
    ocr_backend,
    triage,
)
from assay.pdfextract.document_date import choose_date
from assay.pdfextract.schema import (
    DocumentArtifact,
    DocumentClassification,
    PageRouting,
    SourceInfo,
)

# stdout statt stderr: nur so laesst sich der Lauf unter Windows in eine
# Logdatei mitschneiden, ohne dass PowerShell jede Zeile als Fehler wertet.
logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stdout)


def _chunks(seq, size):
    for i in range(0, len(seq), size):
        yield seq[i:i + size]


def pakete_mit_kontext(seiten, size):
    """
    Seitenpakete und je Paket die Kontextseite (F-411), als (paket, kontext).

    Kontext ist die erste Seite des NAECHSTEN Pakets, aber nur, wenn sie
    unmittelbar auf die letzte Seite des Pakets folgt - liegt dazwischen eine
    verworfene Seite, setzt sich dort keine Position fort, die der Kontext
    vervollstaendigen koennte. Das letzte Paket hat keinen Kontext.
    """
    pakete = list(_chunks(seiten, size))
    out = []
    for i, paket in enumerate(pakete):
        kontext = None
        if config.KONTEXTSEITE and i + 1 < len(pakete):
            naechste = pakete[i + 1][0]
            if naechste == paket[-1] + 1:
                kontext = naechste
        out.append((paket, kontext))
    return out


def _schluessel(p):
    """Wiedererkennung einer Position ueber Paketgrenzen: Ordnungszahl ohne
    Trenner, sonst Kurztext und Menge."""
    oz = re.sub(r"[^0-9A-Za-z]", "", p.refno or "")
    if oz:
        return ("oz", oz.lstrip("0"))
    text = re.sub(r"\s+", " ", (p.shorttext or "").strip().lower())
    return ("text", text, p.qty, (p.qu or "").strip().lower())


def doppel_ueber_kontextseiten(pakete):
    """
    Entfernt Positionen, die ein Paket von seiner Kontextseite gelesen hat,
    obwohl das NAECHSTE Paket sie ebenfalls liefert (F-411).

    Das Modell haelt sich meist an "keine Positionen von der Kontextseite",
    gibt eine trotzdem gelesene Position aber gern mit der Seite des
    Ausschnitts an - ohne_kontextseite() erkennt sie dann nicht. Im Testlauf
    vom 2026-11-23 kam so 03.04.02.0130 (276 m) zweimal, einmal mit S. 4 und
    einmal mit S. 5. Das naechste Paket gilt, denn dort beginnt die Position.

    pakete: Liste von (kontextseite, positions) in Request-Reihenfolge.
    Rueckgabe: (bereinigte Liste gleicher Form, Zahl entfernter Positionen).
    """
    out, entfernt = [], 0
    for i, (kontext, pos) in enumerate(pakete):
        if kontext is not None and i + 1 < len(pakete):
            folge = {_schluessel(p) for p in pakete[i + 1][1]}
            behalten = [p for p in pos if _schluessel(p) not in folge]
            entfernt += len(pos) - len(behalten)
            pos = behalten
        out.append((kontext, pos))
    return out, entfernt


def ohne_kontextseite(positions, kontextseite):
    """
    Verwirft Positionen, die das Modell der Kontextseite zuordnet - sie
    gehoeren zum naechsten Paket und kaemen sonst doppelt (F-411).
    Rueckgabe: (behaltene, Zahl verworfener).
    """
    if kontextseite is None:
        return list(positions), 0
    behalten = [p for p in positions if p.page != kontextseite]
    return behalten, len(positions) - len(behalten)


# --------------------------------------------------------------------
# Parallelbetrieb: Protokoll und Backend je Thread
# --------------------------------------------------------------------
# Laufen mehrere Dokumente gleichzeitig, verschraenken sich ihre Logzeilen.
# Ohne Zuordnung ist ein Protokoll dann unlesbar - und das Protokoll ist der
# Nachweis, welches Dokument was gekostet hat (Regel 3).
_thread_zustand = threading.local()


class _DokumentPrefix(logging.Filter):
    """
    Stellt jeder Logzeile das Dokument voran, aus dessen Thread sie stammt.

    An den HANDLERN angebracht, nicht am Logger: Filter eines Loggers greifen
    nur bei Aufrufen ueber genau diesen Logger, nicht bei Datensaetzen, die
    von untergeordneten Loggern hochgereicht werden. Die Zeilen des SDK
    ("HTTP Request: POST ...") kommen aber vom httpx-Logger - am Wurzellogger
    blieben ausgerechnet sie ohne Zuordnung.

    Dafuer laeuft der Filter je Handler einmal, also bei --log-file zweimal
    auf demselben Datensatz. _dok_praefix verhindert den doppelten Praefix.
    """

    def filter(self, record):
        if getattr(record, "_dok_praefix", False):
            return True

        name = getattr(_thread_zustand, "dokument", None)
        if not name:
            return True

        # Platzhalter zuerst aufloesen: ein '%' im Dateinamen wuerde die
        # spaetere Formatierung sonst zerlegen.
        if record.args:
            record.msg = record.getMessage()
            record.args = ()

        record.msg = f"[{name[:28]:<28}] {record.msg}"
        record._dok_praefix = True
        return True


def _thread_backend():
    """
    Ein eigenes Backend je Arbeits-Thread.

    Die SDK-Clients sind zwar nebenlaeufig benutzbar, aber ein Client je
    Thread kostet nichts (er baut nur eine lokale HTTP-Sitzung auf) und
    nimmt die Frage aus dem Weg. Der Zugang wird dabei nicht erneut
    geprueft - der Schluessel steht bereits in der Prozessumgebung.
    """
    backend = getattr(_thread_zustand, "backend", None)
    if backend is None:
        backend = llm_backend.get_backend()
        _thread_zustand.backend = backend
    return backend


def artifact_path(sha256):
    return config.OUTPUT_DIR / f"{sha256}.json"


def schreibe_artefakt(out, artifact):
    """
    Schreibt ein Artefakt ATOMAR: erst in eine Nachbardatei, dann umbenennen.

    Anlass (2026-09-25): Zwei inhaltsgleiche PDFs teilen sich per Definition
    den sha256 und damit den Artefaktpfad - im Bestand etwa
    "rrt_db_prodata--de.pdf" und "rrt_db_prodata--de (1).pdf". Laufen sie
    gleichzeitig durch, schreiben zwei Threads dieselbe Datei. Mit einem
    direkten write_text() entsteht dabei ein Mischmasch aus beiden
    Ausgaben: beobachtet wurde eine 3.664-Byte-Datei, deren gueltiges JSON
    bei Zeichen 1.469 endet.

    Die Gefahr bestand immer, wurde aber erst mit MAX_PARALLEL_DOKUMENTE=12
    wahrscheinlich genug, um aufzutreten. os.replace() ist auf einer
    Dateisystemebene atomar (auch unter Windows): Es gewinnt der zuletzt
    fertige Schreiber, und die Datei ist zu JEDEM Zeitpunkt entweder die
    alte oder eine vollstaendige neue - nie eine halbe.

    Die Temporaerdatei liegt bewusst im Zielordner, nicht im System-Temp:
    os.replace() ist nur innerhalb desselben Dateisystems atomar.
    """
    out.parent.mkdir(parents=True, exist_ok=True)
    inhalt = artifact.model_dump_json(indent=2, exclude_none=False)

    # Threadeigener Name, damit sich zwei Schreiber nicht schon in der
    # Temporaerdatei begegnen.
    tmp = out.with_suffix(f".{os.getpid()}.{threading.get_ident()}.tmp")
    try:
        tmp.write_text(inhalt, encoding="utf-8")
        os.replace(tmp, out)
    except BaseException:
        tmp.unlink(missing_ok=True)
        raise


def artifact_is_complete(path):
    """
    Prueft, ob ein vorhandenes Artefakt alle Seitenpakete enthaelt.

    Ein unlesbares Artefakt gilt als unvollstaendig - dann lieber erneut
    extrahieren als eine kaputte Datei als Ergebnis stehen lassen.

    Artefakte aus der Zeit vor schema_version 1.2 kennen die beiden Zaehler
    nicht; sie gelten als vollstaendig, weil sich nachtraeglich nichts
    anderes belegen laesst.
    """
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return False

    return int(data.get("source", {}).get("requests_failed", 0)) == 0


def _dokumentdatum_waehlen(info, classification):
    """
    Setzt classification.doc_date aus Triage-Regel und Modell, gibt die
    Quelle zurueck (F-71). Ein beschriftetes Datum aus dem Text schlaegt das
    Modell, das Modell schlaegt Dateiname und Druckdatum -
    document_date.SOURCE_RANK.
    """
    doc_date, quelle = choose_date(
        (info.doc_date, info.doc_date_source), classification.doc_date
    )
    if doc_date:
        logging.info(f"     Dokumentdatum {doc_date} ({quelle})")
    classification.doc_date = doc_date
    return quelle


def _write_skip_artifact(pdf_path, root, info, reason,
                          classification=None, classification_source="regex",
                          doc_date_source=None, page_fingerprints=None,
                          duplicate_of=None):
    """
    Schreibt ein Artefakt mit leerer Positionsliste, wenn die Triage KEIN
    einziges Seitenpaket zur Extraktion uebrig liess.

    Ohne dieses Artefakt verschwindet das Dokument spurlos: kein Eintrag
    unter data/pdf/output/, keine File-Zeile beim Import, keine Spur ausser
    einer Logzeile, die im naechsten Lauf ueberschrieben wird. Die
    Diagnoseinformation (info.pages mit relevance/reasons je Seite) liegt zu
    diesem Zeitpunkt bereits vollstaendig vor - sie wird hier nur noch
    persistiert, nicht neu berechnet. Kostet nichts: es wird kein Request
    gebaut oder verschickt.

    NICHT im dry_run-Zweig aufrufen: ein dort geschriebenes Artefakt wuerde
    einen spaeteren echten Lauf faelschlich als "schon erledigt" ueberspringen
    lassen (artifact_is_complete() sieht requests_failed=0 und haelt es fuer
    vollstaendig).
    """
    if classification is None:
        classification = DocumentClassification(
            doctype_code=info.doctype_code,
            confidence=info.doctype_confidence,
        )
        # Nur hier waehlen: eine uebergebene classification hat ihr Datum
        # schon - ein zweites choose_date() hielte es fuer ein Modelldatum.
        doc_date_source = _dokumentdatum_waehlen(info, classification)

    try:
        rel = str(pdf_path.relative_to(root))
    except ValueError:
        rel = pdf_path.name

    artifact = DocumentArtifact(
        schema_version=config.SCHEMA_VERSION,
        source=SourceInfo(
            filename=pdf_path.name,
            relative_path=rel,
            sha256=info.sha256,
            page_count=info.page_count,
            pages_extracted=0,
            pages_skipped=info.page_count,
            extracted_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            model=config.MODEL_EXTRACT,
            ocr_backend=config.OCR_BACKEND,
            requests_total=0,
            requests_failed=0,
        ),
        classification=classification,
        classification_source=classification_source,
        doc_date_source=doc_date_source,
        routing=[
            PageRouting(
                page=p.page_no,
                route=p.route,
                relevance=p.relevance,
                char_count=p.char_count,
                image_count=p.image_count,
                reasons=p.reasons,
            )
            for p in info.pages
        ],
        positions=[],
        warnings=[reason],
        page_fingerprints=page_fingerprints or [],
        duplicate_of=duplicate_of,
    )

    out = artifact_path(info.sha256)
    schreibe_artefakt(out, artifact)

    logging.warning(
        f"  ⚠️  {pdf_path.name}: {reason} → {out.name} "
        f"(0 Positionen, Artefakt trotzdem geschrieben statt verworfen)"
    )

    return {
        "file": pdf_path.name,
        "sha256": info.sha256,
        "positions": 0,
        "handwritten": 0,
        "usage": {"input": 0, "output": 0, "thinking": 0,
                  "cache_write": 0, "cache_read": 0},
        "artifact": str(out),
        "requests": 0,
        "requests_failed": 0,
    }


# --------------------------------------------------------------------
# Request-Aufbau
# --------------------------------------------------------------------

def build_requests(info, context):
    """
    Baut alle Extraktions-Requests eines Dokuments.

    Text- und Vision-Seiten werden getrennt gebuendelt, weil sie
    unterschiedliche Inhaltsbloecke brauchen.
    Rueckgabe: Liste von (LLMRequest, page_numbers, route).
    """
    text_pages = [p.page_no for p in info.pages if p.route == triage.ROUTE_TEXT]
    vision_pages = [p.page_no for p in info.pages if p.route == triage.ROUTE_VISION]

    requests = []

    # --- Born-digital ---
    for group, kontext in pakete_mit_kontext(text_pages, config.PAGES_PER_REQUEST):
        payload = extract_text.build_text_payload(info.path, group)
        if not payload.strip():
            continue
        if kontext is not None:
            ktext = extract_text.build_text_payload(info.path, [kontext])
            if ktext.strip():
                ktext = ktext.replace(
                    f"### SEITE {kontext}",
                    f"### KONTEXTSEITE {kontext} (nur zur Vervollstaendigung der "
                    f"letzten Position - keine neuen Positionen von dieser Seite)", 1)
                payload = f"{payload}\n\n{ktext}"
            else:
                kontext = None
        req = extract_llm.build_text_request(payload, context, kontextseite=kontext)
        req.context_page = kontext
        requests.append((req, group, triage.ROUTE_TEXT))

    # --- Vision / OCR ---
    if vision_pages:
        backend = ocr_backend.get_backend()

        for group, kontext in pakete_mit_kontext(vision_pages, config.PAGES_PER_REQUEST):
            images, texts = [], []

            for page_no in group:
                kind, data, media_type = backend.page_content(info.path, page_no)
                if kind == ocr_backend.CONTENT_IMAGE:
                    images.append((data, media_type))
                else:
                    texts.append(f"### SEITE {page_no}\n{data}")

            if images:
                seiten = list(group)
                if kontext is not None:
                    kind, data, media_type = backend.page_content(info.path, kontext)
                    if kind == ocr_backend.CONTENT_IMAGE:
                        images.append((data, media_type))
                        seiten.append(kontext)
                    else:
                        kontext = None
                requests.append(
                    (
                        extract_llm.build_image_request(images, context, seiten,
                                                        kontextseite=kontext),
                        group,
                        triage.ROUTE_VISION,
                    )
                )
            if texts:
                requests.append(
                    (
                        extract_llm.build_text_request("\n\n".join(texts), context),
                        group,
                        triage.ROUTE_VISION,
                    )
                )

    return requests


def _einzelseiten_request(info, page_no, route, context):
    """
    Baut einen Request fuer EINE Seite - fuer die Nachfrage in
    ausbeute_nachfragen(). Gleiche Bauweise wie build_requests(), nur ohne
    Buendelung.

    Rueckgabe: LLMRequest oder None (Seite liefert keinen Inhalt).
    """
    if route == triage.ROUTE_TEXT:
        payload = extract_text.build_text_payload(info.path, [page_no])
        if not payload.strip():
            return None
        return extract_llm.build_text_request(payload, context)

    backend = ocr_backend.get_backend()
    kind, data, media_type = backend.page_content(info.path, page_no)
    if kind == ocr_backend.CONTENT_IMAGE:
        return extract_llm.build_image_request([(data, media_type)], context, [page_no])
    if data and data.strip():
        return extract_llm.build_text_request(f"### SEITE {page_no}\n{data}", context)
    return None


def ausbeute_kandidaten(info, requests, positions):
    """
    Seiten, die Mengen tragen muessten und keine einzige geliefert haben.

    HERKUNFT: Der Detektor entstand beim Kaskaden-Versuch (2026-09-25), um
    einen Totalausfall des guenstigeren Modells zu erkennen. Die Kaskade
    selbst wurde verworfen, weil sie wirtschaftlich nicht trug - der Detektor
    war davon nicht betroffen, wurde aber mitverworfen. Er steht seit dem
    02.10.2026 wieder hier, fuer ein anderes Problem.

    ANLASS: Der Testlauf vom 02.10. zeigte an NV_NA12_Nassraumtueren_ocr.pdf,
    dass die SEITENPAKETE den Ertrag bestimmen:

        PAGES_PER_REQUEST = 4
        vorher   [6,7,8,9] [10,11,12,13] [14]             S14 allein -> 25 Positionen
        nachher  [1,2,4,6] [7,8,9,10] [11,12,13,14] [15]  S14 im Paket -> 0

    Dieselbe Seite, dasselbe Modell, dieselbe Einstellung - nur eine andere
    Nachbarschaft. Jede Aenderung an der Triage verschiebt diese Grenzen, die
    Instabilitaet ist also kein Randfall.

    KRITERIUM: Zeilen mit Zahl UND Einheit (triage.mengenzeilen_zaehlen) gegen
    die Zahl gelieferter Positionen. An S14 traegt die Seite 23 Mengenzeilen
    und null Positionen - das einzige Vorkommen dieses Musters im Dokument.

    NUR SEITEN AUS MEHRFACHPAKETEN. Eine Seite, die ALLEIN angefragt wurde
    und nichts lieferte, ist bereits isoliert befragt worden; dieselbe Frage
    erneut zu stellen kostet Geld fuer dieselbe Antwort. Diese Einschraenkung
    ist nicht Feinschliff, sie traegt die Wirtschaftlichkeit: Am Bestand
    spricht das Kriterium auf 12 Seiten an, 11 davon sind einseitige
    Grundrissplaene (iCR_AR_AF_*), deren Massketten als Mengenzeilen zaehlen
    und die wirklich keine Position tragen. Ohne die Einschraenkung waeren
    das 11 bezahlte Nachfragen ohne jeden Gegenwert.

    Rueckgabe: Liste von (page_no, route, mengenzeilen).
    """
    if not config.AUSBEUTE_NACHFRAGE:
        return []

    pos_je_seite = Counter(p.page for p in positions)

    # Paketgroesse je Seite aus den tatsaechlich gestellten Requests
    paketgroesse = {}
    for _req, page_numbers, _route in requests:
        for s in page_numbers:
            paketgroesse[s] = max(paketgroesse.get(s, 0), len(page_numbers))

    kandidaten = []
    for p in info.pages:
        if p.route == triage.ROUTE_SKIP:
            continue
        if paketgroesse.get(p.page_no, 1) <= 1:
            continue
        if p.mengenzeilen < config.AUSBEUTE_MIN_MENGENZEILEN:
            continue
        if pos_je_seite.get(p.page_no, 0) > 0:
            continue
        kandidaten.append((p.page_no, p.route, p.mengenzeilen))

    # Nach Staerke des Verdachts, damit der Deckel die lautesten Faelle nimmt
    kandidaten.sort(key=lambda k: -k[2])
    return kandidaten[:config.AUSBEUTE_MAX_NACHFRAGEN]


def count_requests(info):
    """
    Zaehlt die Requests eines Dokuments, ohne sie zu bauen.

    build_requests() rendert fuer den Vision-Pfad jede Seite als Bild. Das ist
    lokal und kostenlos, aber langsam - fuer einen reinen Triage-Bericht
    ueber hunderte Dateien unnoetig. Die Zahl folgt direkt aus der
    Paketgroesse.

    Gilt exakt fuer OCR_BACKEND = 'vision', wo jede Vision-Seite ein Bild
    liefert. Ein OCR-Backend, das Text zurueckgibt, kann ein Seitenpaket auf
    zwei Requests aufteilen (Bilder + Text) - dort ist dies eine Untergrenze.
    """
    n_text = sum(1 for p in info.pages if p.route == triage.ROUTE_TEXT)
    n_vision = sum(1 for p in info.pages if p.route == triage.ROUTE_VISION)
    per = config.PAGES_PER_REQUEST

    return (
        math.ceil(n_text / per) if n_text else 0,
        math.ceil(n_vision / per) if n_vision else 0,
    )


# --------------------------------------------------------------------
# Einzeldatei
# --------------------------------------------------------------------

def extract_file(pdf_path, backend=None, root=None, force=False, dry_run=False,
                 triage_only=False, fingerprints=None, duplicate_of=None):
    """
    Verarbeitet eine PDF-Datei und schreibt das Artefakt.

    fingerprints / duplicate_of kommen aus dem Dublettenabgleich von
    extract_folder() (_dubletten_vorab). Ist duplicate_of ein
    'gleicher_inhalt', wird nicht extrahiert, sondern ein Artefakt ohne
    Positionen mit dem Verweis geschrieben - das Dokument ist schon bezahlt.
    Ohne fingerprints (Einzelaufruf) berechnet die Funktion sie selbst.

    triage_only=True beendet nach Stufe 1: kein backend noetig, kein Artefakt,
    keine Idempotenzpruefung (es wird nichts geschrieben und nichts
    abgerechnet, also ist der Bericht immer vollstaendig).

    Rueckgabe: dict mit Kennzahlen, oder None wenn uebersprungen.
    """
    pdf_path = Path(pdf_path)
    root = Path(root) if root else pdf_path.parent

    # --- 1. Triage ---
    info = triage.analyse_document(pdf_path)

    if triage_only:
        n_text = sum(1 for p in info.pages if p.route == triage.ROUTE_TEXT)
        n_vision = sum(1 for p in info.pages if p.route == triage.ROUTE_VISION)
        req_text, req_vision = count_requests(info)
        return {
            "triage_only": True,
            "file": pdf_path.name,
            "sha256": info.sha256,
            "doctype": info.doctype_code,
            "doctype_confidence": info.doctype_confidence,
            "needs_llm_classification": info.needs_llm_classification,
            "page_count": info.page_count,
            "pages_text": n_text,
            "pages_vision": n_vision,
            "pages_skipped": info.page_count - n_text - n_vision,
            "requests_text": req_text,
            "requests_vision": req_vision,
            "artifact_exists": artifact_path(info.sha256).exists(),
        }

    # --- 2. Idempotenz ---
    # Ein Artefakt schuetzt nur dann vor erneuter Abrechnung, wenn es
    # VOLLSTAENDIG ist. Blieb ein Seitenpaket an einer Ratenbegrenzung
    # haengen, fehlen dessen Positionen - das Dokument muss noch einmal
    # laufen, sonst bliebe die Luecke dauerhaft unbemerkt.
    out = artifact_path(info.sha256)
    if out.exists() and not force:
        if artifact_is_complete(out):
            logging.info(f"  ⏭️  {pdf_path.name}: Artefakt vorhanden ({out.name})")
            return None

        logging.warning(
            f"  🔁 {pdf_path.name}: vorhandenes Artefakt ist unvollstaendig - "
            f"wird erneut extrahiert (kostet erneut)"
        )

    if fingerprints is None:
        try:
            fingerprints = fingerprint.page_fingerprints(pdf_path)
        except Exception as exc:
            logging.warning(f"     ⚠️ Seitenabdruck fehlgeschlagen: {exc}")
            fingerprints = []

    if (duplicate_of and duplicate_of["relation"] == fingerprint.GLEICHER_INHALT
            and config.DUBLETTEN_INHALT_UEBERSPRINGEN):
        grund = (f"Inhalt gleich {duplicate_of['filename']} "
                 f"({duplicate_of['sha256'][:12]}): {duplicate_of['evidence']} "
                 f"- nicht erneut extrahiert")
        if dry_run:
            logging.info(f"  ⏭️  {pdf_path.name}: {grund}")
            return None
        return _write_skip_artifact(pdf_path, root, info, grund,
                                    page_fingerprints=fingerprints,
                                    duplicate_of=duplicate_of)

    pages = info.pages_to_extract
    if not pages:
        if dry_run:
            logging.info(f"  ⏭️  {pdf_path.name}: keine extrahierbaren Seiten")
            return None
        return _write_skip_artifact(
            pdf_path, root, info,
            "Triage hat alle Seiten verworfen - keine extrahierbaren Seiten",
            page_fingerprints=fingerprints, duplicate_of=duplicate_of,
        )

    # --- 3. Klassifikation ---
    warnings = []
    classification = DocumentClassification(
        doctype_code=info.doctype_code,
        confidence=info.doctype_confidence,
    )
    classification_source = "regex"

    klass_usage = None

    if info.needs_llm_classification and not dry_run:
        head = "\n".join(p.text for p in info.pages[:3])

        # Kein verwertbarer Text auf den Kopfseiten? Dann bekaeme das Modell
        # einen LEEREN Dokumentkopf und koennte nur 'unbekannt' antworten -
        # egal, was auf der Seite steht. In diesem Fall geht die erste Seite
        # als BILD hinein, wie im Extraktionspfad auch.
        #
        # Geprueft wird der Text ALLER Kopfseiten, nicht nur der ersten: ein
        # leeres Deckblatt mit Text ab Seite 2 soll nicht unnoetig in den
        # teureren Bildpfad fallen.
        bilder = []
        seiten = []
        if not head.strip():
            seite = info.pages[0].page_no if info.pages else 1
            try:
                bilder = [(ocr_backend.render_page_png(pdf_path, seite),
                           "image/png")]
                seiten = [seite]
            except Exception as exc:
                # Kein Abbruch: ohne Bild bleibt der Textpfad, der dann
                # 'unbekannt' liefert - schlechter, aber nicht fatal.
                warnings.append(f"Seitenbild fuer Klassifikation fehlt: {exc}")
                logging.warning(
                    f"     ⚠️ Seitenbild fuer Klassifikation fehlt: {exc}")

        try:
            classification, klass_usage = extract_llm.classify_document_llm(
                backend, head, pdf_path.name,
                images=bilder, page_numbers=seiten,
            )
            classification_source = "llm-vision" if bilder else "llm"
            logging.info(
                f"     LLM-Klassifikation{' (Bild)' if bilder else ''}: "
                f"'{classification.doctype_code}' "
                f"(conf {classification.confidence:.2f})"
            )
        except Exception as exc:
            warnings.append(f"LLM-Klassifikation fehlgeschlagen: {exc}")
            logging.warning(f"     ⚠️ LLM-Klassifikation fehlgeschlagen: {exc}")

    doc_date_source = _dokumentdatum_waehlen(info, classification)

    context = {
        "doctype": classification.doctype_code,
        "filename": pdf_path.name,
        "doc_date": classification.doc_date,
        "trade": classification.trade,
    }

    # --- 4. Requests ---
    requests = build_requests(info, context)
    if not requests:
        if dry_run:
            logging.info(f"  ⏭️  {pdf_path.name}: keine verwertbaren Inhalte")
            return None
        return _write_skip_artifact(
            pdf_path, root, info,
            "Seiten geroutet, aber kein verwertbarer Inhalt beim "
            "Request-Aufbau (z.B. leeres Textpaket)",
            classification=classification,
            classification_source=classification_source,
            doc_date_source=doc_date_source,
            page_fingerprints=fingerprints, duplicate_of=duplicate_of,
        )

    if dry_run:
        est = extract_llm.estimate_cost(backend, [r[0] for r in requests])
        logging.info(
            f"     💰 {est['requests']} Requests, {est['input_tokens']:,} "
            f"Input-Token, ~${est['estimated_usd']:.4f} "
            f"(Spanne ${est['estimated_usd_min']:.4f}-${est['estimated_usd_max']:.4f})"
        )
        return {"dry_run": True, **est}

    # --- 5. Extraktion ---
    positions = []
    totals = []
    usage_sum = {"input": 0, "output": 0, "thinking": 0,
                 "cache_write": 0, "cache_read": 0}

    # Die Klassifikation ist ein bezahlter Aufruf wie jeder andere und
    # gehoert deshalb in die Abrechnung des Artefakts. Bis 2026-09-23 fiel
    # sie unter den Tisch - bei reinem Text war das ein Rundungsfehler, mit
    # dem Bildpfad sind es rund 7.000 Input-Token je betroffenem Dokument.
    if klass_usage:
        for k in usage_sum:
            usage_sum[k] += klass_usage.get(k, 0)

    n_failed = 0

    je_paket = []        # (kontextseite, positions) je Request, fuer F-411
    for request, page_numbers, route in requests:
        try:
            result, usage = extract_llm.extract_sync(backend, request)
        except llm_backend.QuotaAusgeschoepft:
            # Heilt nicht durch Warten. Nach oben durchreichen, damit der
            # gesamte Lauf endet, statt fuer jedes weitere Dokument denselben
            # Fehler zu erzeugen.
            raise
        except Exception as exc:
            n_failed += 1
            msg = f"Seiten {page_numbers} ({route}) fehlgeschlagen: {exc}"
            warnings.append(msg)
            logging.error(f"     ❌ {msg}")
            continue

        for k in usage_sum:
            usage_sum[k] += usage[k]

        behalten, verworfen = ohne_kontextseite(
            result.positions, getattr(request, "context_page", None))
        if verworfen:
            logging.info(
                f"     ↪ {verworfen} Position(en) von der Kontextseite "
                f"{request.context_page} verworfen - kommen aus dem naechsten Paket")
        je_paket.append((getattr(request, "context_page", None), behalten))
        if result.document_total is not None:
            totals.append(result.document_total)

    je_paket, n_doppel = doppel_ueber_kontextseiten(je_paket)
    if n_doppel:
        logging.info(f"     ↪ {n_doppel} Position(en) doppelt ueber eine "
                     f"Kontextseite gelesen - das Folgepaket gilt")
    for _kontext, behalten in je_paket:
        positions.extend(behalten)

    # --- 5b. Ausbeute-Nachfrage ---
    # Siehe ausbeute_kandidaten() fuer Herkunft und Anlass. Hier nur die
    # Ausfuehrung: jede verdaechtige Seite EINZELN erneut anfragen.
    #
    # Die Positionen werden ADDIERT, nicht ersetzt - moeglich, weil nur
    # Seiten in Frage kommen, die NULL Positionen geliefert haben. Faellt
    # diese Bedingung je weg, muss hier zuerst nach Seite gefiltert werden,
    # sonst entstehen Doppel.
    n_nachgefragt = 0
    for page_no, route, mengenzeilen in ausbeute_kandidaten(info, requests, positions):
        try:
            einzel = _einzelseiten_request(info, page_no, route, context)
        except Exception as exc:
            warnings.append(f"Nachfrage Seite {page_no}: Request-Bau fehlgeschlagen: {exc}")
            continue
        if einzel is None:
            continue
        try:
            result, usage = extract_llm.extract_sync(backend, einzel)
        except llm_backend.QuotaAusgeschoepft:
            raise
        except Exception as exc:
            # Eine fehlgeschlagene Nachfrage darf den Lauf nicht kosten:
            # das Hauptergebnis steht bereits, die Seite bleibt eben leer.
            warnings.append(f"Nachfrage Seite {page_no} fehlgeschlagen: {exc}")
            logging.warning(f"     ⚠️ Nachfrage Seite {page_no} fehlgeschlagen: {exc}")
            continue
        for k in usage_sum:
            usage_sum[k] += usage[k]
        n_nachgefragt += 1
        gewonnen = len(result.positions)
        positions.extend(result.positions)
        vermerk = (f"Seite {page_no} trug {mengenzeilen} Mengenzeile(n), lieferte im "
                   f"Paket aber keine Position - einzeln nachgefragt: "
                   f"{gewonnen} Position(en)")
        warnings.append(vermerk)
        if gewonnen:
            logging.info(f"     🔁 {vermerk}")
        else:
            # Auch das ist ein Ergebnis: die Seite traegt wirklich nichts.
            logging.info(f"     🔁 {vermerk} (Seite ist wirklich leer)")

    if n_nachgefragt:
        logging.info(
            f"     Ausbeute-Nachfrage: {n_nachgefragt} Seite(n) einzeln "
            f"wiederholt - {pdf_path.name}"
        )

    # Kein Artefakt nur, wenn Anfragen GESCHEITERT sind - dann soll der
    # naechste Lauf es erneut versuchen. Bis 2026-11-11 stand hier "and
    # warnings": die Ausbeute-Nachfrage legt aber auch bei Erfolg einen
    # Vermerk ab ("Seite ist wirklich leer"), und ein Dokument ohne
    # Positionen - 2.03, eine funktionale Leistungsbeschreibung ohne
    # Mengen - galt als gescheitert und waere in jedem Lauf neu bezahlt
    # worden (F-82). Ein ehrlich leeres Ergebnis ist ein Ergebnis.
    if not positions and n_failed:
        logging.error(f"  ❌ {pdf_path.name}: keine Position extrahiert, "
                      f"{n_failed} Anfrage(n) gescheitert - Artefakt nicht "
                      f"geschrieben, naechster Lauf versucht es erneut")
        return None

    # --- 6. Artefakt ---
    try:
        rel = str(pdf_path.relative_to(root))
    except ValueError:
        rel = pdf_path.name

    artifact = DocumentArtifact(
        schema_version=config.SCHEMA_VERSION,
        source=SourceInfo(
            filename=pdf_path.name,
            relative_path=rel,
            sha256=info.sha256,
            page_count=info.page_count,
            pages_extracted=len(pages),
            pages_skipped=info.page_count - len(pages),
            extracted_at=datetime.now(timezone.utc).isoformat(timespec="seconds"),
            model=config.MODEL_EXTRACT,
            ocr_backend=config.OCR_BACKEND,
            # Nachfragen zaehlen mit: sonst stimmt die Kostenrechnung nicht,
            # die requests_total gegen usage haelt.
            requests_total=len(requests) + n_nachgefragt,
            requests_failed=n_failed,
        ),
        classification=classification,
        classification_source=classification_source,
        doc_date_source=doc_date_source,
        routing=[
            PageRouting(
                page=p.page_no,
                route=p.route,
                relevance=p.relevance,
                char_count=p.char_count,
                image_count=p.image_count,
                reasons=p.reasons,
            )
            for p in info.pages
        ],
        positions=positions,
        document_totals=totals,
        usage=usage_sum,
        warnings=warnings,
        page_fingerprints=fingerprints,
        duplicate_of=duplicate_of,
    )

    schreibe_artefakt(out, artifact)

    n_hand = sum(1 for p in positions if p.capturemode == "handwritten")
    marke = "✅" if n_failed == 0 else "⚠️"
    # Denk-Token sind eine TEILMENGE von out, deshalb "davon". Sie stehen
    # hier, weil sie am Bestand den groesseren Teil der Ausgabe ausmachen und
    # damit die Laufzeit bestimmen (changes.log [22]).
    denk = usage_sum["thinking"]
    anteil = f" (davon Denken {denk:,})" if denk else ""
    logging.info(
        f"  {marke} {pdf_path.name}: {len(positions)} Positionen "
        f"({n_hand} handschriftlich) → {out.name} | "
        f"Token in {usage_sum['input']:,} / out {usage_sum['output']:,}"
        f"{anteil} / Cache gelesen {usage_sum['cache_read']:,}"
    )
    if n_failed:
        logging.warning(
            f"     ⚠️ UNVOLLSTAENDIG: {n_failed} von {len(requests)} Seitenpaketen "
            f"fehlgeschlagen. Das Artefakt ist als unvollstaendig markiert und "
            f"wird beim naechsten Lauf erneut extrahiert."
        )

    return {
        "file": pdf_path.name,
        "sha256": info.sha256,
        "positions": len(positions),
        "handwritten": n_hand,
        "usage": usage_sum,
        "artifact": str(out),
        "requests": len(requests),
        "requests_failed": n_failed,
    }


# --------------------------------------------------------------------
# Ordner
# --------------------------------------------------------------------

def _bestand_eintraege(folder):
    """
    Alle Artefakte mit Seitenabdruck als Abgleichsbasis. Die Quell-PDF wird
    unter dem Laufordner und unter data/pdf/ gesucht und nur genommen, wenn
    ihr sha256 passt - sonst bleibt es fuer Scan-Seiten beim Grobvergleich.
    """
    eintraege = []
    for pfad in sorted(config.OUTPUT_DIR.glob("*.json")):
        try:
            data = json.loads(pfad.read_text(encoding="utf-8"))
        except Exception:
            continue
        fps = data.get("page_fingerprints") or []
        if not fps:
            continue
        src = data.get("source") or {}
        rel = str(src.get("relative_path") or "").replace("\\", "/")
        pdf = None
        for wurzel in (Path(folder), config.OUTPUT_DIR.parent):
            kandidat = wurzel / rel
            if (rel and kandidat.is_file()
                    and triage.file_sha256(kandidat) == src.get("sha256")):
                pdf = kandidat
                break
        eintraege.append(fingerprint.Eintrag(
            src.get("sha256"), src.get("filename", ""), fps, pdf))
    return eintraege


def _dubletten_vorab(pdfs, folder, force=False):
    """
    Dublettenabgleich NACH INHALT vor der Extraktion (F-77, 2026-11-11).

    Bis 2026-11-10 stand hier finde_dubletten(): gleicher Dateistamm UND
    gleiche Seitenstruktur, nur innerhalb eines Laufs. Ein umbenanntes oder
    spaeter erneut hochgeladenes Dokument blieb unerkannt. Jetzt:

      - gleiche Datei (sha256) zweimal im Lauf -> nur einmal verarbeitet;
        sonst extrahierten zwei Arbeiter sie parallel und doppelt bezahlt
      - jedes neue Dokument gegen den Bestand (alle Artefakte mit Abdruck)
        und gegen die vor ihm einsortierten Dokumente des Laufs, Verfahren
        in fingerprint.py. Der Dateiname spielt keine Rolle.

    Laeuft auch bei --triage-only und --dry-run, kostet nichts.

    Rueckgabe: (pdfs, abdruecke {pdf: fps}, verweise {pdf: duplicate_of-dict})
    """
    bestand = _bestand_eintraege(folder)
    gesehen = {}
    rest, abdruecke, verweise, neue = [], {}, {}, []
    gleiche_datei = []

    for p in pdfs:
        sha = triage.file_sha256(p)
        if sha in gesehen:
            gleiche_datei.append((p, gesehen[sha]))
            continue
        gesehen[sha] = p
        rest.append(p)
        if not force and artifact_is_complete(artifact_path(sha)):
            # Wird ohnehin uebersprungen. Liegt dieselbe Datei aber an
            # anderer Stelle (anderer Name, anderes Projekt), soll das
            # jemand sehen: das Artefakt gehoert weiter zum ersten Pfad.
            try:
                src = json.loads(artifact_path(sha).read_text(encoding="utf-8"))["source"]
                try:
                    rel = str(p.relative_to(folder))
                except ValueError:
                    rel = p.name
                if str(src.get("relative_path", "")).replace("\\", "/") != rel.replace("\\", "/"):
                    logging.warning(
                        f"  ⚠️ {rel}: gleiche Datei wie {src.get('relative_path')} "
                        f"- schon extrahiert, zaehlt dort und nicht hier")
            except Exception:
                pass
            continue
        try:
            fps = fingerprint.page_fingerprints(p)
        except Exception as exc:
            logging.warning(f"  ⚠️ {p.name}: Seitenabdruck fehlgeschlagen ({exc})")
            continue
        abdruecke[p] = fps
        eintrag = fingerprint.Eintrag(sha, p.name, fps, p)
        vorlage, befund = fingerprint.suche_vorlage(eintrag, bestand + neue)
        if vorlage is not None:
            verweise[p] = {"sha256": vorlage.sha256, "filename": vorlage.filename,
                           "relation": befund.relation, "evidence": befund.evidence}
        else:
            for k in bestand + neue:
                n = fingerprint.teilueberschneidung(fps, k.fingerprints)
                if n:
                    logging.info(f"  ℹ️ {p.name}: {n} Seite(n) mit gleichem Text "
                                 f"wie in {k.filename} - Auszug oder Sammel-PDF?")
        neue.append(eintrag)

    for p, erste in gleiche_datei:
        logging.warning(f"  ⚠️ gleiche Datei zweimal im Lauf: {p.name} = "
                        f"{erste.name} - nur einmal verarbeitet")
    sicher = [(p, v) for p, v in verweise.items()
              if v["relation"] == fingerprint.GLEICHER_INHALT]
    vermutet = [(p, v) for p, v in verweise.items()
                if v["relation"] != fingerprint.GLEICHER_INHALT]
    if sicher:
        logging.warning(
            f"  🔁 {len(sicher)} Dokument(e) inhaltlich schon bekannt"
            + (" - werden NICHT erneut extrahiert"
               if config.DUBLETTEN_INHALT_UEBERSPRINGEN else ""))
        for p, v in sicher:
            logging.warning(f"     {p.name}  =  {v['filename']}  ({v['evidence']})")
    if vermutet:
        logging.warning(
            f"  🔁 {len(vermutet)} Dokument(e) vermutlich andere Fassung eines "
            f"bekannten (Scan/OCR o.ae.) - werden extrahiert, der Import zaehlt "
            f"je Gruppe nur eine. Bitte pruefen:")
        for p, v in vermutet:
            logging.warning(f"     {p.name}  ~  {v['filename']}  ({v['evidence']})")
    return rest, abdruecke, verweise


def extract_folder(folder, force=False, dry_run=False, triage_only=False,
                   parallel=None):
    """
    Verarbeitet alle PDFs eines Ordners rekursiv.

    triage_only=True laeuft vollstaendig offline: Stufe 1 und die
    regelbasierte Klassifikation, sonst nichts.
    dry_run=True fuehrt Triage und Kostenschaetzung aus, ohne einen einzigen
    bezahlten Extraktionsaufruf.

    parallel bestimmt, wie viele DOKUMENTE gleichzeitig laufen (Default:
    config.MAX_PARALLEL_DOKUMENTE). Die Requests innerhalb eines Dokuments
    bleiben in ihrer Reihenfolge - siehe die Begruendung in config.py.
    Bei triage_only ist der Wert wirkungslos: dieser Lauf braucht fuer den
    gesamten Bestand rund eine halbe Minute, und der Bericht am Ende liest
    sich in fester Reihenfolge besser.
    """
    folder = Path(folder)
    pdfs = sorted({p for p in folder.rglob("*") if p.suffix.lower() == ".pdf"})

    if not pdfs:
        logging.warning(f"⚠️ Keine PDFs in {folder}")
        return []

    if triage_only:
        modus = "  [NUR TRIAGE - kein API-Schluessel noetig]"
    elif dry_run:
        modus = "  [DRY RUN - keine API-Kosten]"
    else:
        modus = ""

    # Parallelbetrieb wirkt nur im bezahlten Lauf. --triage-only und
    # --dry-run sind LOKAL dominiert (Triage rund 0,8 s je Dokument gegen
    # 0,05 s fuer count_tokens) und wurden mit mehr Arbeitern gemessen
    # langsamer: 18 Datenblaetter in 14,8 s / 16,0 s / 18,3 s bei 1 / 4 / 8
    # (changes.log [22.4]). Der Aufwand fuer Threads und je einen eigenen
    # HTTP-Client holt sich dort mehr, als die Ueberlappung einbringt.
    n_parallel = config.MAX_PARALLEL_DOKUMENTE if parallel is None else parallel
    n_parallel = max(1, min(int(n_parallel), len(pdfs)))
    if triage_only or dry_run:
        n_parallel = 1

    logging.info(f"📂 {len(pdfs)} PDF(s) in {folder}{modus}")

    # Dubletten VOR der Extraktion - danach ist das Geld ausgegeben.
    # Laeuft auch bei --triage-only und --dry-run, kostet nichts.
    abdruecke, verweise = {}, {}
    if config.DUBLETTEN_PRUEFEN:
        pdfs, abdruecke, verweise = _dubletten_vorab(pdfs, folder, force=force)

    # Das Backend wird erst gebraucht, wenn tatsaechlich die API befragt wird.
    # Im Triage-Modus wuerde seine Erzeugung mangels Schluessel scheitern.
    backend = None if triage_only else llm_backend.get_backend()
    if backend is not None:
        logging.info(
            f"🔌 Anbieter {backend.name}: {config.MODEL_EXTRACT} (Extraktion), "
            f"{config.MODEL_CLASSIFY} (Klassifikation)"
        )
    if n_parallel > 1:
        logging.info(
            f"⚡ {n_parallel} Dokumente gleichzeitig. Die Logzeilen tragen "
            f"deshalb das Dokument vorweg; die Reihenfolge im Protokoll ist "
            f"die der Fertigstellung, nicht die des Ordners."
        )

    results = {}
    abbruch = threading.Event()
    begonnen = time.monotonic()

    def _ein_dokument(pdf_path):
        """
        Ein Dokument, mit derselben Fehlerbehandlung wie im seriellen Lauf.

        Der Rueckgabewert sagt nur, WIE es ausging - das Ergebnis selbst
        landet in results. Ausnahmen verlassen diese Funktion nicht: ein
        einzelnes kaputtes PDF darf den Pool nicht beenden.
        """
        if abbruch.is_set():
            # Erst nach dem Abbruch eingeplant. Nicht mehr anfangen, sonst
            # erzeugt jedes weitere Dokument denselben Kontingentfehler.
            return "uebersprungen"

        _thread_zustand.dokument = pdf_path.name if n_parallel > 1 else None
        try:
            res = extract_file(
                pdf_path,
                backend if n_parallel == 1 else _thread_backend(),
                root=folder, force=force,
                dry_run=dry_run, triage_only=triage_only,
                fingerprints=abdruecke.get(pdf_path),
                duplicate_of=verweise.get(pdf_path),
            )
            if res:
                results[pdf_path] = res
            return "ok"
        except llm_backend.QuotaAusgeschoepft as exc:
            # Heilt nicht durch Warten. Kein weiteres Dokument beginnen;
            # bereits laufende duerfen zu Ende kommen und ihr Artefakt
            # schreiben - das ist bezahlte Arbeit.
            if not abbruch.is_set():
                abbruch.set()
                logging.error(f"\n🛑 Lauf abgebrochen: {exc}")
                logging.error(
                    "   Bereits geschriebene Artefakte bleiben gueltig. Nach "
                    "Freischaltung bzw. am naechsten Tag denselben Befehl "
                    "erneut ausfuehren - fertige Dokumente werden "
                    "uebersprungen, unvollstaendige wiederholt."
                )
            return "quota"
        except Exception as exc:
            logging.error(f"  ❌ {pdf_path.name}: {exc}")
            return "fehler"
        finally:
            _thread_zustand.dokument = None

    if n_parallel == 1:
        for pdf_path in pdfs:
            if _ein_dokument(pdf_path) == "quota":
                break
    else:
        prefix = _DokumentPrefix()
        handler = list(logging.getLogger().handlers)
        for h in handler:
            h.addFilter(prefix)

        # KEIN "with ThreadPoolExecutor": dessen __exit__ ruft
        # shutdown(wait=True) OHNE cancel_futures. Alle Dokumente sind hier
        # aber schon eingeplant - ein Strg+C wuerde den ganzen Bestand
        # trotzdem zu Ende abrechnen, statt anzuhalten. Im seriellen Lauf
        # hielt Strg+C sofort an; das muss so bleiben.
        pool = ThreadPoolExecutor(max_workers=n_parallel)
        try:
            futures = [pool.submit(_ein_dokument, p) for p in pdfs]
            for fut in as_completed(futures):
                fut.result()
        except KeyboardInterrupt:
            abbruch.set()          # eingeplante Dokumente kehren sofort um
            pool.shutdown(wait=True, cancel_futures=True)
            logging.warning(
                "\n⛔ Abbruch durch Benutzer. Noch laufende Dokumente wurden "
                "zu Ende gefuehrt - sie sind bezahlt und ihr Artefakt ist "
                "geschrieben. Derselbe Befehl setzt spaeter fort."
            )
            raise
        finally:
            pool.shutdown(wait=True)
            for h in handler:
                h.removeFilter(prefix)

    # Die Ergebnisliste folgt der Ordnerreihenfolge, nicht der
    # Fertigstellung - sonst haengt die Zusammenfassung am Zufall der
    # Laufzeiten.
    results = [results[p] for p in pdfs if p in results]
    dauer = time.monotonic() - begonnen
    abgebrochen = abbruch.is_set()

    if triage_only:
        _report_triage(results)
    elif dry_run:
        total = sum(r.get("estimated_usd", 0) for r in results)
        unten = sum(r.get("estimated_usd_min", 0) for r in results)
        oben = sum(r.get("estimated_usd_max", 0) for r in results)
        tokens = sum(r.get("input_tokens", 0) for r in results)
        basis = "Batch-API" if any(r.get("batch") for r in results) else "synchron"
        logging.info(
            f"💰 Gesamtschaetzung: {tokens:,} Input-Token, ~${total:.2f} "
            f"({config.MODEL_EXTRACT}, {basis})"
        )
        logging.info(
            f"   Spanne ${unten:.2f} bis ${oben:.2f}. Die Input-Token sind exakt "
            f"gezaehlt, die Ausgabemenge nicht: sie haengt an der Zahl der "
            f"Positionen, und die kennt erst das Modell. Gemessene Verhaeltnisse "
            f"bisher {config.OUTPUT_RATIO_RANGE[0]:.2f}-"
            f"{config.OUTPUT_RATIO_RANGE[1]:.2f} (changes.log [12], [16])."
        )
    else:
        n_pos = sum(r.get("positions", 0) for r in results)
        n_hand = sum(r.get("handwritten", 0) for r in results)
        unvollstaendig = [r for r in results if r.get("requests_failed")]

        logging.info(
            f"🎯 {len(results)} Artefakt(e), {n_pos} Positionen "
            f"({n_hand} handschriftlich) in {config.OUTPUT_DIR}"
        )
        _report_durchsatz(results, dauer, n_parallel)
        if unvollstaendig:
            logging.warning(
                f"⚠️ {len(unvollstaendig)} Artefakt(e) unvollstaendig - beim "
                f"naechsten Lauf werden sie automatisch wiederholt:"
            )
            for r in unvollstaendig[:10]:
                logging.warning(
                    f"    {r['file']} ({r['requests_failed']} Paket(e) fehlgeschlagen)"
                )
        if abgebrochen:
            logging.warning(
                "⚠️ Der Lauf wurde vorzeitig beendet - es sind noch nicht alle "
                "Dokumente bearbeitet."
            )

    return results


# --------------------------------------------------------------------
# Durchsatz
# --------------------------------------------------------------------

def _report_durchsatz(results, dauer, n_parallel):
    """
    Was der Lauf an Zeit gekostet hat, und woran sie hing.

    Steht hier und nicht in _test/laufzeit.py, weil die dortige Auswertung
    die Dauer je Dokument aus dem ABSTAND zweier Artefakte bildet - eine
    Hilfskonstruktion, die bei parallelen Laeufen nichts mehr aussagt: dann
    entstehen mehrere Artefakte fast gleichzeitig. Die echte Wanduhrzeit
    kennt nur der Lauf selbst.

    Der Denk-Anteil ist die Zahl, auf die es ankommt. Er ist eine TEILMENGE
    der Ausgabe: alles, was das Modell erzeugt hat, ohne dass es im Artefakt
    steht. Steht er hoch, ist EFFORT_EXTRACT der naechste Hebel - aber erst
    nach einer Messung mit --vergleich (Regel 7).
    """
    if not results or dauer <= 0:
        return

    n_req = sum(r.get("requests", 0) for r in results)
    tok_out = sum(r["usage"]["output"] for r in results)
    tok_denk = sum(r["usage"]["thinking"] for r in results)

    minuten, sekunden = divmod(int(dauer), 60)
    logging.info(
        f"⏱️  {minuten} min {sekunden} s | {n_req} Requests "
        f"({n_req / dauer * 60:.1f}/min bei {n_parallel} gleichzeitig) | "
        f"{tok_out / dauer:.0f} Ausgabe-Token/s"
    )

    if tok_denk:
        logging.info(
            f"    Ausgabe {tok_out:,} Token, davon {tok_denk:,} gedacht "
            f"({tok_denk / tok_out:.0%}) - dieser Anteil erscheint in keinem "
            f"Artefakt und ist der Ansatzpunkt fuer den Denkaufwand "
            f"(Text '{config.EFFORT_EXTRACT_TEXT}', "
            f"Vision '{config.EFFORT_EXTRACT}')."
        )
    else:
        logging.info(
            "    Denk-Token: vom Anbieter nicht getrennt ausgewiesen "
            "(nur Gemini meldet sie)."
        )


# --------------------------------------------------------------------
# Triage-Bericht
# --------------------------------------------------------------------

def _report_triage(results):
    """
    Fasst einen Lauf mit triage_only=True zusammen.

    Der Bericht sagt, WIE VIELE Seiten in die Extraktion gehen - nicht, wie
    viele Positionen dabei herauskommen. Das weiss erst das Modell. Die
    Verwurfsquote ist die Kennzahl, an der die Schwellen in config.py
    kalibriert werden.
    """
    if not results:
        return

    n_docs = len(results)
    n_pages = sum(r["page_count"] for r in results)
    n_text = sum(r["pages_text"] for r in results)
    n_vision = sum(r["pages_vision"] for r in results)
    n_skip = sum(r["pages_skipped"] for r in results)
    req_text = sum(r["requests_text"] for r in results)
    req_vision = sum(r["requests_vision"] for r in results)

    kept = n_text + n_vision
    pct_skip = (n_skip / n_pages * 100) if n_pages else 0

    leer = [r for r in results if r["pages_text"] + r["pages_vision"] == 0]
    unklar = [r for r in results if r["needs_llm_classification"]]
    vorhanden = [r for r in results if r["artifact_exists"]]

    logging.info("\n" + "=" * 68)
    logging.info("TRIAGE-BERICHT  (Stufe 1, lokal - keine API-Aufrufe)")
    logging.info("=" * 68)
    logging.info(f"  Dokumente            {n_docs:>7}")
    logging.info(f"  Seiten gesamt        {n_pages:>7}")
    logging.info(f"  davon Textpfad       {n_text:>7}")
    logging.info(f"  davon Visionpfad     {n_vision:>7}")
    logging.info(f"  verworfen            {n_skip:>7}  ({pct_skip:.0f} %)")
    logging.info(f"  → zur Extraktion     {kept:>7}")
    logging.info(
        f"  Requests             {req_text + req_vision:>7}  "
        f"({req_text} Text, {req_vision} Vision, "
        f"{config.PAGES_PER_REQUEST} Seiten je Request)"
    )

    logging.info("\n  Dokumenttypen (regelbasiert):")
    typen = Counter(r["doctype"] for r in results)
    for code, anzahl in typen.most_common():
        seiten = sum(
            r["pages_text"] + r["pages_vision"]
            for r in results if r["doctype"] == code
        )
        logging.info(f"    {code:<20} {anzahl:>4} Dok.  {seiten:>5} Seiten zur Extraktion")

    if unklar:
        logging.info(
            f"\n  ⚠️  {len(unklar)} Dokument(e) mit unsicherer Klassifikation "
            f"(conf < 0.6) - der echte Lauf holt dafuer eine "
            f"LLM-Zweitmeinung ein:"
        )
        for r in unklar[:10]:
            logging.info(f"    {r['doctype']:<14} conf {r['doctype_confidence']:.2f}  {r['file']}")
        if len(unklar) > 10:
            logging.info(f"    ... und {len(unklar) - 10} weitere")

    if leer:
        logging.info(
            f"\n  ⚠️  {len(leer)} Dokument(e) ohne relevante Seite - "
            f"diese kosten nichts und erzeugen kein Artefakt:"
        )
        for r in leer[:10]:
            logging.info(f"    {r['file']}")
        if len(leer) > 10:
            logging.info(f"    ... und {len(leer) - 10} weitere")

    if vorhanden:
        logging.info(
            f"\n  ℹ️  {len(vorhanden)} Dokument(e) haben bereits ein Artefakt "
            f"und wuerden im echten Lauf uebersprungen."
        )

    logging.info(
        "\n  Diese Zahlen sind Seiten, keine Positionen. Wie viele Positionen "
        "\n  daraus werden, weiss erst das Modell. Die Verwurfsquote oben ist "
        "\n  der Wert, an dem PAGE_RELEVANCE_MIN kalibriert wird: bei einer "
        "\n  Stichprobe pruefen, ob unter den verworfenen Seiten Mengen stehen."
    )
    logging.info("=" * 68)
