"""
Stufe 2a - Born-digital-Pfad.

Holt Text und Tabellenstruktur verlustfrei aus dem Textlayer. Kostet nichts
und ist genauer als jedes Vision-Modell, weil die Zeichen exakt so vorliegen,
wie sie erzeugt wurden.

Das ersetzt das LLM nicht, es verbilligt es: pdfplumber liefert Text und
Zellkoordinaten, aber nicht die Zuordnung "das ist die Produktbezeichnung,
das ist die Menge, dieser Langtext gehoert zu dieser Position". Diese
semantische Zuordnung bleibt Aufgabe des Modells - es bekommt aber nur noch
Text statt Text+Bild und damit rund 1.000 statt 2.500 Token pro Seite.
"""

import logging

import pdfplumber

logging.basicConfig(level=logging.INFO, format="%(message)s")


# Tabellen mit weniger Zellen sind meist Layout-Raster, keine Datentabellen
MIN_TABLE_CELLS = 6

# Regel B (2026-12-15): eine Tabelle geht nur mit, wenn sie sauber erkannt
# ist. Mass ist der Anteil leerer Zellen, nachdem ganz leere Zeilen und
# Spalten weggelassen sind. Ab diesem Anteil hat pdfplumber den Fliesstext
# nur in ein Raster zerschnitten ("M | inderpreis"), und die Tabelle
# wiederholt den Text, der ohnehin mitgeht - nur schlechter lesbar.
#
# Gemessen an Seiten mit Textebene (lokal, ohne Modellaufruf):
#   drei LVs aus projekt_01      594 Tabellen, 499 ueber der Grenze (84 %)
#   Tuerliste, Aufmass,
#   13 Produktdatenblaetter       15 Tabellen, hoechster Anteil 0,19 -
#                                 alle bleiben
# Bei Listen traegt die Tabelle die Spaltenzuordnung (Breite, Hoehe,
# Anzahl), die im Fliesstext verloren geht - dort darf sie nicht wegfallen.
#
# Wirkung im Lauf (gemini-3.5-flash-lite, dieselben drei LVs, Ground Truth
# 20260813_verification.xlsx, data/pdf/_compare_schema_short):
#                  Deckung  qty    qu    itemtype matflow  Seitentext  Kosten
#   ohne Regel B   112/112  100   98,2   88,6     93,0     500.924 Z.  0,470 $
#   mit Regel B    111/112  100   98,2   89,4     93,8     204.426 Z.  0,442 $
#   03.04 erneut   112/112  100   98,2   88,6     92,1                 0,451 $
# Die eine fehlende Position (03.04.02.0130) stand vollstaendig im
# Fliesstext; im zweiten Lauf von 03.04 war sie da - Streuung des Modells,
# keine Folge der Regel.
MAX_LEERANTEIL = 0.5


def _clean_cell(value):
    if value is None:
        return ""
    return " ".join(str(value).split())


def _render_table(table):
    """
    Tabelle als Pipe-Tabelle ausgeben. Die Spaltenstruktur bleibt damit
    fuer das Modell sichtbar, ohne dass Koordinaten mitgeschickt werden.
    """
    rows = []
    for row in table:
        cells = [_clean_cell(c) for c in row]
        if not any(cells):
            continue
        rows.append(" | ".join(cells))

    if not rows:
        return ""

    return "\n".join(rows)


def _leeranteil(table):
    """Anteil leerer Zellen ohne ganz leere Zeilen und Spalten (Regel B)."""
    zeilen = [[_clean_cell(c) for c in row] for row in table]
    zeilen = [z for z in zeilen if any(z)]
    if not zeilen:
        return 1.0
    breite = max(len(z) for z in zeilen)
    zeilen = [z + [""] * (breite - len(z)) for z in zeilen]
    spalten = [j for j in range(breite) if any(z[j] for z in zeilen)]
    zellen = [z[j] for z in zeilen for j in spalten]
    return 1 - sum(1 for c in zellen if c) / len(zellen)


def extract_page_text(pdf_path, page_no):
    """
    Baut die Textrepraesentation einer einzelnen Seite (1-basiert).

    Tabellen werden separat als Pipe-Tabellen angehaengt, weil der reine
    Lesefluss von PyMuPDF Spaltenbezuege zerstoert - in einer
    Mengenaufstellung ist genau das die entscheidende Information.
    """
    with pdfplumber.open(pdf_path) as pdf:
        if page_no < 1 or page_no > len(pdf.pages):
            raise IndexError(f"Seite {page_no} existiert nicht in {pdf_path}")

        page = pdf.pages[page_no - 1]
        return _extract_from_plumber_page(page, page_no)


def _extract_from_plumber_page(page, page_no):
    parts = [f"### SEITE {page_no}"]

    raw_text = page.extract_text() or ""
    if raw_text.strip():
        parts.append(raw_text.strip())

    try:
        tables = page.extract_tables()
    except Exception as exc:
        logging.debug(f"    Tabellenerkennung Seite {page_no} fehlgeschlagen: {exc}")
        tables = []

    for i, table in enumerate(tables, start=1):
        n_cells = sum(1 for row in table for c in row if _clean_cell(c))
        if n_cells < MIN_TABLE_CELLS:
            continue
        if _leeranteil(table) >= MAX_LEERANTEIL:
            continue

        rendered = _render_table(table)
        if rendered:
            parts.append(f"\n--- Tabelle {i} auf Seite {page_no} ---\n{rendered}")

    return "\n".join(parts)


def extract_pages_text(pdf_path, page_numbers):
    """
    Textrepraesentation mehrerer Seiten in einem Rutsch.

    Oeffnet das PDF nur einmal - bei 40-seitigen Dokumenten macht das einen
    spuerbaren Unterschied gegenueber wiederholtem extract_page_text().

    Rueckgabe: dict {page_no: text}
    """
    result = {}
    wanted = set(page_numbers)

    if not wanted:
        return result

    with pdfplumber.open(pdf_path) as pdf:
        total = len(pdf.pages)

        for page_no in sorted(wanted):
            if page_no < 1 or page_no > total:
                logging.warning(f"    ⚠️ Seite {page_no} existiert nicht, uebersprungen")
                continue

            try:
                result[page_no] = _extract_from_plumber_page(
                    pdf.pages[page_no - 1], page_no
                )
            except Exception as exc:
                logging.warning(f"    ⚠️ Seite {page_no} nicht lesbar: {exc}")

    return result


def build_text_payload(pdf_path, page_numbers):
    """
    Fuegt mehrere Seiten zu einem Extraktions-Payload zusammen.

    Die Seitenmarker '### SEITE n' bleiben erhalten, damit das Modell
    page_no korrekt zurueckmelden kann - das ist die Provenienz, an der
    spaeter jede Position nachvollziehbar bleibt.
    """
    pages = extract_pages_text(pdf_path, page_numbers)
    if not pages:
        return ""

    return "\n\n".join(pages[n] for n in sorted(pages))
