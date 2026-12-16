"""
Dokumentdatum aus dem Textlayer und dem Dateinamen - regelbasiert, kostenlos.

Anlass (2026-10-15, F-71): Die Regel-Klassifikation in triage.py bestimmte
nur den Dokumenttyp, nie ein Datum. 135 von 153 Dokumenten blieben ohne
doc_date, auch "LV vor NL inkl. Bauumlage" mit "Druckdatum: 15.03.2021" in
jeder Fusszeile. Beim Import entschied dann zwischen gleichrangigen
Belegen die Ziffer im Dateinamen, und das aeltere Dokument gewann.

Gesucht werden nur BESCHRIFTETE Daten, in fester Rangfolge der Quelle:

  dokumentdatum  "Rechnungsdatum", "Datum:", "Stand", "Freigegeben ... am"
  planindex      neuestes Datum einer Planhistorie / Indextabelle
  dateiname      "20220624_Abnahmeverlangen.pdf" - von dem gesetzt, der
                 die Datei abgelegt hat; bei mehreren Daten das neueste
  (seit 2026-11-11, F-84: Briefdatum "Berlin, den 09.01.2026" als
   dokumentdatum, Fusszeile "21.12.2025 - Seite 60" als druckdatum)
  druckdatum     "Druckdatum" - Tag des Ausdrucks, nicht Stand des Inhalts:
                 ein neu ausgedrucktes altes LV saehe neuer aus. Deshalb
                 zuletzt und mit eigener Quelle.

Warum der Dateiname vor dem Druckdatum steht: "20211008_NV_NA12" (die
Nachtragsvereinbarung vom 08.10.2021) legt ein LV mit Druckdatum
23.08.2021 bei. Mit dem Druckdatum vorn bekaemen die Scan- und die
OCR-Fassung desselben Dokuments verschiedene Daten.

Zwei Fallen, am Bestand gesehen:
  - Nur vierstellige Jahre. "Akustikabsorber LV: 03.08.06" ist eine
    Ordnungszahl, kein Datum.
  - Unbeschriftete Daten im Fliesstext (Ausfuehrungsfristen, Normen)
    bleiben draussen - sie sagen nichts ueber den Stand des Dokuments.

Gemessen am Bestand (2026-10-15): 53 von 153 Dokumenten tragen ein solches
Datum (bisher 15). 89 Textdokumente nennen nirgends eines, 11 Scans haben
keinen Textlayer.
"""
import re
from collections import Counter

# Rangfolge der Quellen, hoeher gewinnt. 'modell' ist das Datum der
# LLM-Klassifikation (pipeline.py): es soll laut Feldbeschreibung das
# Ausstellungsdatum sein, das Druckdatum nur ersatzweise - darum vor
# dateiname und druckdatum, aber hinter einem beschrifteten Datum, das sich
# am Text nachpruefen laesst.
SOURCE_RANK = {
    "dokumentdatum": 5,
    "planindex": 4,
    "modell": 3,
    "dateiname": 2,
    "druckdatum": 1,
}

JAHR_MIN, JAHR_MAX = 1990, 2035

_DATUM = r"(\d{1,2})\.\s?(\d{1,2})\.\s?((?:19|20)\d{2})(?!\d)"

# \b vor jeder Beschriftung: "Datum" darf nicht in "Druckdatum" greifen.
_DOKUMENTDATUM = re.compile(
    r"\b(?:Rechnungsdatum|Angebotsdatum|Auftragsdatum|Belegdatum|"
    # Aufmassblaetter: "Freigegeben\ndurch\nE. Muminovic\nam\n16.12.2021" -
    # jedes Wort eine Zeile im Textlayer.
    r"Lieferdatum|Ausstellungsdatum|Datum|Stand|Freigegeben[\s\S]{0,40}?\bam)"
    r"\s*[:,.]?\s*" + _DATUM,
    re.IGNORECASE,
)
_DRUCKDATUM = re.compile(
    r"\b(?:Druckdatum|gedruckt am)\s*[:,.]?\s*" + _DATUM, re.IGNORECASE
)
# Briefdatum "Berlin, den 09.01.2026" (F-84, 2026-11-11): Ort, Komma, "den",
# Datum - die klassische Datumszeile eines Anschreibens. Gilt als
# dokumentdatum, aber erst NACH den ausdruecklich beschrifteten ("Datum:"),
# weil ein Anschreiben einem Dokument beiliegen kann (2.01: "Datum:
# 31.07.2023" im Dokument, "Berlin, den 08.09.2023" im Anschreiben).
_BRIEFDATUM = re.compile(
    r"\b[A-ZÄÖÜ][\wäöüß.\-]*(?: [\wäöüß.\-]+){0,2},[ \t]*den\s+" + _DATUM
)
# Fusszeile einer AVA-Software "21.12.2025 - Seite 60" (F-84): der Stand
# des Ausdrucks auf jeder Seite. Zaehlt wie ein Druckdatum - zuletzt.
_FUSSZEILE = re.compile(r"(?<![\d.])" + _DATUM + r"\s*[-–]\s*Seite\s+\d+")
# Planhistorie: der Kopf der Tabelle, dann die Zeilen darunter. Das
# neueste Datum ist der Stand des Plans.
# Ein blosses "Index" genuegt nicht - das Wort steht auch im LV-Text
# ("Schalldaemm-Index"). Verlangt wird der Tabellenkopf.
_PLANKOPF = re.compile(
    r"\bPLANHISTORIE\b|\bINDEX\b[\s\S]{0,40}?\bDATUM\b|\bDATUM\b[\s\S]{0,40}?\bINDEX\b",
    re.IGNORECASE,
)
_PLANZEILEN = 1500
_DATUM_FREI = re.compile(r"(?<![\d.])" + _DATUM)

_DATEINAME = re.compile(
    r"(?<!\d)((?:19|20)\d{2})[-_]?(0[1-9]|1[0-2])[-_]?(0[1-9]|[12]\d|3[01])(?!\d)"
)
# Bautagesberichte: "Bautagesbericht_SW20-007961_15.03.2022_1.pdf"
_DATEINAME_DE = re.compile(r"(?<![\d.])" + _DATUM)

_ISO = re.compile(r"^(?:19|20)\d{2}-\d{2}-\d{2}$")


def _iso(tag, monat, jahr):
    """ISO-Datum oder None, wenn es den Tag nicht gibt."""
    tag, monat, jahr = int(tag), int(monat), int(jahr)
    if not (1 <= tag <= 31 and 1 <= monat <= 12 and JAHR_MIN <= jahr <= JAHR_MAX):
        return None
    return f"{jahr:04d}-{monat:02d}-{tag:02d}"


def _haeufigstes(treffer):
    """Haeufigster Wert, bei Gleichstand der neueste. Fusszeilen wiederholen
    dasselbe Datum auf jeder Seite; ein Ausreisser soll nicht gewinnen."""
    if not treffer:
        return None
    zaehler = Counter(treffer)
    return max(zaehler, key=lambda d: (zaehler[d], d))


def _beschriftet(text, muster):
    """(datum, fundstelle) des haeufigsten beschrifteten Datums oder None."""
    treffer, belege = [], {}
    for m in muster.finditer(text):
        d = _iso(*m.groups()[-3:])
        if d:
            treffer.append(d)
            belege.setdefault(d, re.sub(r"\s+", " ", m.group(0)).strip())
    d = _haeufigstes(treffer)
    return (d, belege[d]) if d else None


def find_document_date(page_texts, filename=""):
    """
    Dokumentdatum aus dem Text aller Seiten und dem Dateinamen.

    Rueckgabe: (datum_iso, quelle, beleg) oder (None, None, None).
    beleg ist die Fundstelle, damit eine Entscheidung nachpruefbar bleibt.
    """
    text = "\n".join(t or "" for t in page_texts)

    gefunden = _beschriftet(text, _DOKUMENTDATUM) or _beschriftet(text, _BRIEFDATUM)
    if gefunden:
        return gefunden[0], "dokumentdatum", gefunden[1]

    plan = []
    for kopf in _PLANKOPF.finditer(text):
        fenster = text[kopf.end():kopf.end() + _PLANZEILEN]
        plan += [d for d in (_iso(*m.groups()) for m in _DATUM_FREI.finditer(fenster)) if d]
    if plan:
        d = max(plan)
        return d, "planindex", f"Planhistorie, neuester Eintrag {d}"

    im_namen = [
        (d, m.group(0)) for m in _DATEINAME.finditer(filename or "")
        if (d := _iso(m.group(3), m.group(2), m.group(1)))
    ] + [
        (d, m.group(0)) for m in _DATEINAME_DE.finditer(filename or "")
        if (d := _iso(*m.groups()))
    ]
    if im_namen:
        d, beleg = max(im_namen)
        return d, "dateiname", beleg

    gefunden = _beschriftet(text, _DRUCKDATUM) or _beschriftet(text, _FUSSZEILE)
    if gefunden:
        return gefunden[0], "druckdatum", gefunden[1]

    return None, None, None


def choose_date(regel, modell):
    """
    Waehlt zwischen dem Datum der Regel und dem der LLM-Klassifikation.

    regel:  (datum, quelle) aus find_document_date()
    modell: datum aus DocumentClassification.doc_date oder None

    Hoehere Quelle gewinnt (SOURCE_RANK). Rueckgabe: (datum, quelle).
    """
    kandidaten = []
    if regel and regel[0]:
        kandidaten.append(regel)
    if modell and _ISO.match(modell):
        kandidaten.append((modell, "modell"))
    if not kandidaten:
        return None, None
    return max(kandidaten, key=lambda k: SOURCE_RANK[k[1]])

