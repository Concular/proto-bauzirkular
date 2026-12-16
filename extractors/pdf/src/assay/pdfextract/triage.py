"""
Stufe 1 - Triage und Klassifikation.

Laeuft vollstaendig lokal und deterministisch. Kostet nichts und entscheidet,
welche Seiten ueberhaupt an ein Modell gehen. Das ist der groesste
Kostenhebel der Pipeline: es fallen Deckblaetter, AGB, Unterschriftsseiten
und Plaene heraus.

Gemessen am Bestand Input/project_1 (146 Dokumente, 580 Seiten) sind
das 36 % - deutlich weniger als die 50-80 %, die hier frueher als Erwartung
standen. Der Wert haengt am Bestand: dieser besteht zu einem grossen Teil aus
Leistungsverzeichnissen, bei denen fast jede Seite Positionen traegt. Ein
Bestand mit vielen Plaenen und Protokollen liegt hoeher.

Bewusste Grenze: Handschrift laesst sich lokal nicht zuverlaessig erkennen.
Die Triage entscheidet deshalb nur den ROUTING-Pfad (Textlayer vs. Vision).
Ob eine einzelne Position handschriftlich ist, meldet das Modell selbst
ueber ExtractedPosition.capturemode.
"""

import hashlib
import logging
import re
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Optional

import fitz  # PyMuPDF

from assay.pdfextract import config
from assay.pdfextract.document_date import find_document_date

logging.basicConfig(level=logging.INFO, format="%(message)s", stream=sys.stdout)


# --------------------------------------------------------------------
# Routing-Pfade
# --------------------------------------------------------------------
ROUTE_TEXT = "text"      # born-digital, Textlayer verwertbar
ROUTE_VISION = "vision"  # Scan oder handschriftverdaechtig
ROUTE_SKIP = "skip"      # irrelevant, wird nicht extrahiert


# --------------------------------------------------------------------
# Umlaute und ihre ASCII-Transliteration
# --------------------------------------------------------------------
# Eine Zeichenklasse wie [äa] trifft genau EIN Zeichen. Die im Bestand
# verbreitete Transliteration 'ae' faellt damit vollstaendig durch -
# dieselbe Falle, an der 'Aufmass' gescheitert ist (changes.log [7.4]),
# dort aber nur an einer einzigen Stelle behoben.
#
# Der Bestand mischt beide Schreibweisen unmittelbar nebeneinander:
# 'Aufmaß.pdf' und 'Aufmass_Treppenkerne.pdf' liegen im selben Ordner.
# Ein Muster, das nur eine der beiden kennt, ist deshalb immer falsch.
#
# Die Fragmente sind eine echte Obermenge der bisherigen Zeichenklassen:
# der Einzelbuchstabe bleibt enthalten, hinzu kommt nur die zweistellige
# Form. Neue Falschtreffer sind damit ausgeschlossen.
AE = r"(?:ä|ae|a)"
OE = r"(?:ö|oe|o)"
UE = r"(?:ü|ue|u)"
SS = r"(?:ß|ss)"

# Worttrenner in Datei- und Ordnernamen. Dieselbe Einsicht wie beim
# Lookahead oben, nur anders herum: wo im Fliesstext ein Leerzeichen steht,
# steht im Dateinamen ein Unterstrich oder Bindestrich
# ('Foermliche_Abnahme.pdf', 'Technisches-Datenblatt.pdf'). Ein \s+ laesst
# genau die durchfallen.
#
# Nur fuer Muster, die gegen Datei- oder Ordnernamen laufen. RE_NOISE
# arbeitet auf dem Seitentext und behaelt sein \s+ - dort gibt es keine
# Unterstriche, und die Klasse waere nur unnoetig weit.
TRENNER = r"[\s_-]+"


# --------------------------------------------------------------------
# Muster fuer die Seitenrelevanz
# --------------------------------------------------------------------

# Einheiten - staerkstes Positivsignal fuer eine Mengenaufstellung
RE_UNIT = re.compile(
    rf"(?<![A-Za-zÄÖÜäöü])(m²|m2|m³|m3|lfd\.?\s?m|lfm|St{UE}ck|Stck?\.?|psch|"
    r"pausch|kg|to|t\b|Ltr|l\b|h\b|Std)(?![A-Za-zÄÖÜäöü])",
    re.IGNORECASE,
)

# Ordnungszahl / Positionsnummer: 03.04.0020 oder 03 04 0020
RE_REFNO = re.compile(r"(?m)^\s*\d{1,3}[.\s]\d{1,3}[.\s]\d{1,4}\b")

# Spaltenueberschriften einer Mengenaufstellung
RE_TABLE_HEADER = re.compile(
    rf"(Menge|Einheit|\bME\b|Einzelpreis|\bEP\b|Gesamtbetrag|\bGP\b|"
    rf"Gesamtpreis|Positions?-?Nr|\bOZ\b|Aufma{SS}|Bezeichnung)",
    re.IGNORECASE,
)

# Baufachliche Begriffe
RE_TRADE = re.compile(
    rf"(Mauerarbeiten|Betonarbeiten|Trockenbau|Estrich|Putz|D{AE}mmung|"
    rf"D{AE}mmstoff|Fliesen|Bodenbelag|Tischler|Zimmer|Dachdeck|Klempner|"
    rf"Metallbau|Verglasung|Maler|Lackier|Abdichtung|Fenster|T{UE}r|"
    rf"W{AE}rmed{AE}mm|Gips|Beton|Ziegel|Holz|Stahl)",
    re.IGNORECASE,
)

# Negativsignale - Seiten ohne Positionsdaten
RE_NOISE = re.compile(
    rf"(Allgemeine\s+Gesch{AE}ftsbedingungen|\bAGB\b|Inhaltsverzeichnis|"
    r"Datenschutz|Unterschrift\s+des|rechtsverbindlich\s+unterschrieben|"
    r"Bankverbindung|Handelsregister|Gerichtsstand|Widerrufsbelehrung)",
    re.IGNORECASE,
)

# Zahl mit deutscher Tausender-/Dezimaltrennung
RE_GERMAN_NUMBER = re.compile(r"\b\d{1,3}(?:\.\d{3})*,\d{2}\b")


# Einheit als eigenstaendiges Wort - fuer mengenzeilen_zaehlen().
# Eigenes Muster statt RE_UNIT: dort lautet die Frage "kommt auf der Seite
# eine Einheit vor", hier "traegt DIESE ZEILE eine Menge". Deshalb ohne die
# kurzen Formen 't', 'l' und 'h' - ein einzelnes 'h' im Fliesstext wuerde
# sonst jede Zeile mit einer Zahl zur Mengenzeile machen.
RE_UNIT_ZEILE = re.compile(
    rf"(?<![A-Za-zÄÖÜäöü])(m²|m2|m³|m3|lfd\.?\s?m|lfm|St{UE}ck|Stck?\.?|"
    r"psch|psl|pausch|kg|to|Std)(?![A-Za-zÄÖÜäöü])",
    re.IGNORECASE,
)


def mengenzeilen_zaehlen(text):
    """
    Zaehlt Zeilen, die eine Zahl UND eine Einheit tragen.

    Das beantwortet "steht auf dieser Seite eine Mengenaufstellung" - eine
    andere Frage als die von score_page(). Der Score summiert Einzelsignale
    ueber die ganze Seite und laesst sich damit von Masse beeindrucken: ein
    Grundrissplan mit 35.000 Zeichen Masskettem erreicht 9.0, ohne eine
    einzige Position zu tragen. Hier zaehlt nur, ob Zahl und Einheit in
    DERSELBEN ZEILE zusammenkommen - das tun sie auf einem Briefkopf, einem
    Formularkopf und einem Kalkulationsblatt nicht.

    Bewusst KEIN weiterer Punktezuschlag in score_page(): der Score bliebe
    dieselbe Groesse mit denselben Deckeln. Das Ergebnis ist ein eigenes
    Kriterium NEBEN dem Score, siehe analyse_document().
    """
    n = 0
    for zeile in text.split("\n"):
        zeile = zeile.strip()
        if not zeile or not RE_UNIT_ZEILE.search(zeile):
            continue
        # NICHT str.isdigit(): das ist fuer '²' und '³' True (Unicode fuehrt
        # Hochzahlen als Ziffern). Eine Zeile, die nur 'm²' enthaelt, galt
        # damit als Mengenzeile - beobachtet an NA9_Aufmass S3/S4, zwei
        # Formularkoepfen mit einer nackten Einheit in der Spaltenzeile.
        if any("0" <= c <= "9" for c in zeile):
            n += 1
    return n


# Ein Token, das nur aus einer Zahl besteht: 22, 14,441, 1.234,56, -220,5
RE_ZAHL_TOKEN = re.compile(
    r"^[-+]?\d{1,3}(?:[.\s]\d{3})*(?:,\d+)?$|^[-+]?\d+(?:[.,]\d+)?$"
)


def zahlen_token_zaehlen(text):
    """
    Zaehlt Token, die nur aus einer Zahl bestehen.

    ZWEITES Kriterium neben mengenzeilen_zaehlen(), weil dieses vom LAYOUT
    des Textlayers abhaengt: Gibt ein PDF seine Tabelle zeilenweise aus,
    stehen Menge und Einheit zusammen ("6,00 St") und die Mengenzeile
    greift. Gibt es sie ZELLENWEISE aus - jede Zelle auf eigener Zeile -,
    stehen sie nie zusammen, und die Mengenzeile findet nichts:

        09.01.09.0010          <- Ordnungszahl
        Parkett auf Hohlraumboden
        m2                     <- Einheit allein auf ihrer Zeile
        14,441                 <- Zahl allein auf ihrer Zeile

    Beobachtet an NA9_Aufmass_geschwaerzt.pdf, dem Anlassfall der ganzen
    Kalibrierung (doc.md Abschnitt 10). Dort tragen die Inhaltsseiten 144,
    97 und 22 Zahlen-Token, die sechs Formularkoepfe desselben Dokuments
    zwischen 2 und 9. Die Zahl der Token ist unabhaengig davon, wie der
    Textlayer die Tabelle zerlegt.
    """
    return sum(1 for t in text.split() if RE_ZAHL_TOKEN.match(t))


# Vierstufige Ordnungszahl, IRGENDWO auf der Seite: 09.01.09.0020
#
# Anders als RE_REFNO oben, das am Zeilenanfang verankert ist und drei
# Stufen genuegen laesst. Beides absichtlich:
#   RE_REFNO      soll Positionszeilen im Fliesstext erkennen und wird als
#                 Punktezuschlag gezaehlt, deshalb eng verankert.
#   RE_OZ_VIER    soll die Frage "ist das eine Positionsseite" beantworten,
#                 auch wenn die Ordnungszahl in einer Summenzeile steht
#                 ("Summe Position 09.01.09.0020"). Dafuer ist die vierte
#                 Stufe das Unterscheidungsmerkmal.
#
# Vier Stufen sind kein geratener Wert: dieselbe Grenze ist beim Import
# bereits gemessen und als refno_min_stufen=3 festgelegt (core/config.py,
# doc.md Abschnitt 2.5). Die Stufenverteilung am Bestand ist zweigipflig -
# 98 Positionen mit einer Stufe (blosse Zeilenzaehler aus Aufmassblaettern)
# gegen 334 mit vier (echte Ordnungszahlen aus LV, Nachtrag, Angebot),
# ohne Graubereich dazwischen.
RE_OZ_VIER = re.compile(r"\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,4}")


# Vokabular der Zirkularitaet.
#
# Diese Seiten tragen KEINE Menge und bekommen von score_page() deshalb
# praktisch keine Punkte - score_page ist auf das Mengengeruest kalibriert,
# nicht auf das Bewertungsgeruest. Am Bestand gemessen (changes.log [20]):
# 63 der 209 verworfenen Seiten tragen mindestens zwei dieser Begriffe,
# verteilt auf 48 Dokumente. Nur 23 solcher Seiten gingen ueberhaupt in die
# Extraktion. Fuer ein Vorhaben, dessen Zweck die Zirkularitaetsbewertung
# ist, wurden damit drei Viertel der einschlaegigen Seiten weggeworfen.
#
# Bewusst eng gefasst: Fachbegriffe, Normen und Zertifikatsnamen. Kein
# "nachhaltig", "gruen", "umweltfreundlich" - solche Werbeworte stehen in
# jedem zweiten Datenblatt und wuerden die Triage wirkungslos machen.
RE_CIRCULARITY = re.compile(
    r"(zirkular|kreislauff{AE}hig|kreislaufwirtschaft|circular\s*economy|"
    r"cradle\s*to\s*cradle|\bC2C\b|"
    r"wiederverwend|wiederverwert|wiederaufbereit|aufbereitbar|"
    r"r{UE}ckbau|rueckbau|demontier|demontage|zerlegbar|"
    r"sortenrein|trennbarkeit|recycl|rezyklat|"
    r"umweltproduktdeklaration|\bEPD\b|EN\s*15804|ISO\s*1402[15]|"
    r"\bDGNB\b|\bLEED\b|\bBREEAM\b|urban\s*mining|\breuse\b)"
    .replace("{AE}", "(?:ä|ae)").replace("{UE}", "(?:ü|ue)"),
    re.IGNORECASE,
)


# --------------------------------------------------------------------
# Muster fuer die Dokumentklassifikation
# --------------------------------------------------------------------
# Reihenfolge ist bedeutsam: die erste Uebereinstimmung gewinnt, deshalb
# stehen spezifischere Muster vor allgemeineren (Schlussrechnung vor
# Abschlagsrechnung vor Rechnung).

DOCTYPE_PATTERNS = [
    ("bestandsdoku", re.compile(
        r"(Bestandsdokumentation|Revisionsunterlage|Bestandsplan|"
        r"Bestandsunterlage|As-?Built|Revisionsplan)", re.IGNORECASE)),

    # Vor schlussrechnung, weil ein Abnahmeprotokoll regelmaessig die
    # Schlussrechnung erwaehnt, aber nie umgekehrt. Bewusst nur
    # zusammengesetzte Begriffe: ein blosses "Abnahme" steht in fast jedem
    # Bauvertrag und wuerde massenhaft falsch greifen.
    ("abnahme", re.compile(
        rf"(Abnahmeprotokoll|Abnahmeverlangen|Abnahmebescheinigung|"
        rf"Abnahmeniederschrift|Abnahmebegehung|F{OE}rmliche{TRENNER}Abnahme|"
        rf"Teilabnahme)", re.IGNORECASE)),

    ("schlussrechnung", re.compile(
        r"(Schlussrechnung|Schluss-?Rechnung|Endabrechnung|Schlussz?ahlung)",
        re.IGNORECASE)),

    ("abschlagsrechnung", re.compile(
        r"(Abschlagsrechnung|\d{0,2}\.?\s*Abschlagszahlung|\bA[.\s]?R[.\s]?\s*Nr|"
        r"Teilrechnung|Zwischenrechnung)", re.IGNORECASE)),

    # Der Stamm muss beide Schreibweisen tragen: 'Aufmaß' und die
    # ASCII-Transliteration 'Aufmass' - siehe das Fragment SS oben.
    # Abschluss ueber Lookahead statt \b, weil auf den Stamm in Dateinamen
    # regelmaessig ein Unterstrich folgt ('Aufmass_Treppenkerne') - und der
    # ist ein Wortzeichen, an dem \b nicht greift.
    ("aufmass", re.compile(
        rf"(Aufma{SS}(?:blatt|protokoll|bl[.\s]|en|e)?"
        rf"(?![A-Za-zÄÖÜäöü])|Mengenermittlung)", re.IGNORECASE)),

    ("lieferschein", re.compile(
        r"(Lieferschein|Liefer-?Nr|Warenbegleitschein|Frachtbrief|"
        r"Wareneingangsschein)", re.IGNORECASE)),

    ("nachtrag", re.compile(
        r"(Nachtrag(sangebot|sauftrag)?|\bNA\s*Nr|Nachtragsvereinbarung|"
        r"Zusatzauftrag)", re.IGNORECASE)),

    ("auftrag", re.compile(
        rf"(Auftragsbest{AE}tigung|Auftragsschreiben|Bauauftrag|"
        rf"Auftragserteilung|Bestellung)", re.IGNORECASE)),

    # Abschluss ueber Lookahead statt \b - derselbe Grund wie bei 'aufmass'
    # oben: in Dateinamen folgt auf den Stamm regelmaessig ein Unterstrich
    # oder eine Jahreszahl ('Angebot_2024.pdf'), und beides sind Wortzeichen,
    # an denen \b nicht greift. 'Angebotsschreiben' und 'Angebotsaufforderung'
    # bleiben unbetroffen: der Lookahead sperrt das folgende 's', der erste
    # Zweig greift dort nicht, und die eigenen Muster gewinnen weiterhin.
    ("angebot", re.compile(
        r"(Angebot(?![A-Za-zÄÖÜäöü])|Angebotsschreiben|Angebots-?Nr|"
        r"Kostenangebot)",
        re.IGNORECASE)),

    ("lv", re.compile(
        r"(Leistungsverzeichnis|Leistungsbeschreibung|\bLV\b|"
        r"Ausschreibung|Vergabeunterlage|Angebotsaufforderung)", re.IGNORECASE)),

    ("datenblatt", re.compile(
        rf"(Technisches?{TRENNER}Datenblatt|Produktdatenblatt|"
        rf"Leistungserkl{AE}rung|Sicherheitsdatenblatt|\bEPD\b|"
        rf"Umweltproduktdeklaration|"
        rf"Allgemeine{TRENNER}bauaufsichtliche{TRENNER}Zulassung)",
        re.IGNORECASE)),
]

# --------------------------------------------------------------------
# Dokumenttyp aus dem Ablagepfad
# --------------------------------------------------------------------
# Zweite, schwaechere Quelle: der Ordner, in dem ein Dokument liegt. Sie
# wird erst befragt, wenn Dateiname UND Dokumentkopf nichts hergeben - der
# Pfad ueberstimmt also nie eine Aussage aus dem Dokument selbst.
#
# Begruendung: ein Ordner "230728_Produktdatenblaetter" ist eine bewusste
# Einordnung durch einen Menschen und damit ein belastbares Signal. Am
# Bestand Input/project_1 waren 85 von 146 Dokumenten 'unbekannt',
# obwohl der Ablageordner den Typ eindeutig benennt. 'unbekannt' hat rank 0
# und verliert damit jeden Hierarchiekonflikt in der Aufloesung - ein still
# falsches Ergebnis, keine fehlende Angabe.
#
# Die Muster werden je Pfadsegment geprueft, vom TIEFSTEN Ordner nach oben.
# So schlaegt ".../01 Auftragsunterlagen/1.5-Abnahme" korrekt auf 'abnahme'
# an und nicht auf 'auftrag'.
PATH_PATTERNS = [
    ("abnahme", re.compile(r"Abnahme", re.IGNORECASE)),

    ("datenblatt", re.compile(
        rf"(Produktdatenbl|Datenbl{AE}tter|Datenblatt|Produktinformation|"
        rf"Technische{TRENNER}Unterlagen|Leistungserkl{AE}rung)",
        re.IGNORECASE)),

    ("aufmass", re.compile(
        rf"(Aufma{SS}|Massenermittlung|Mengenermittlung|Aufmasse)",
        re.IGNORECASE)),

    ("nachtrag", re.compile(rf"Nachtr{AE}g", re.IGNORECASE)),

    # Vor 'auftrag': "1.4-Auftragsunterlagen_LVs aufgeteilt" ist ein
    # LV-Ordner, kein Auftragsordner.
    ("lv", re.compile(r"(Leistungsverzeichnis|\bLVs?\b)", re.IGNORECASE)),

    # Lookahead statt \b, siehe DOCTYPE_PATTERNS: 'Angebote_2024' als Ordner.
    ("angebot", re.compile(r"Angebote?(?![A-Za-zÄÖÜäöü])", re.IGNORECASE)),

    ("auftrag", re.compile(r"(Auftragsunterlage|Auftrag)", re.IGNORECASE)),

    ("lieferschein", re.compile(r"Lieferschein", re.IGNORECASE)),
]


# Dokumenttypen mit hoher Wahrscheinlichkeit fuer handschriftliche Eintraege.
# Loest bei Rasterinhalt den Vision-Pfad aus, auch wenn ein Textlayer da ist
# (gedrucktes Formular, handschriftlich ausgefuellt).
#
# 'abnahme' gehoert dazu: Abnahmeprotokolle sind gedruckte Formulare, deren
# Maengel- und Mengenspalten handschriftlich ausgefuellt werden.
HANDWRITING_PRONE = {"aufmass", "lieferschein", "bestandsdoku", "abnahme"}


# --------------------------------------------------------------------
# Datenstrukturen
# --------------------------------------------------------------------

@dataclass
class PageInfo:
    page_no: int                 # 1-basiert
    char_count: int
    word_count: int
    drawing_count: int
    image_count: int
    is_scan: bool
    is_plan: bool
    rotated_ratio: float         # Anteil um 90 Grad gedrehter Zeichen
    relevance: float
    # Zwei vom Score unabhaengige Kriterien fuer die Rueckholung in
    # analyse_document() - siehe mengenzeilen_zaehlen() und
    # zahlen_token_zaehlen() fuer die Arbeitsteilung zwischen beiden.
    mengenzeilen: int
    zahlen_token: int
    hat_ordnungszahl: bool
    route: str
    reasons: list = field(default_factory=list)
    text: str = ""
    # Anteil UNSICHTBARER Zeichen (Darstellungsmodus 3) - die typische
    # OCR-Schicht ueber einem Seitenbild (F-85), siehe unsichtbar_anteil().
    invisible_ratio: float = 0.0


@dataclass
class DocumentInfo:
    path: Path
    sha256: str
    page_count: int
    pages: list                  # list[PageInfo]
    doctype_code: str
    doctype_confidence: float
    classify_evidence: str       # welches Muster gegriffen hat
    # Dokumentdatum aus document_date.find_document_date() - fuer JEDES
    # Dokument, nicht nur fuer die mit LLM-Klassifikation (F-71).
    doc_date: Optional[str] = None
    doc_date_source: Optional[str] = None
    doc_date_evidence: Optional[str] = None

    @property
    def pages_to_extract(self):
        return [p for p in self.pages if p.route != ROUTE_SKIP]

    @property
    def needs_llm_classification(self):
        return self.doctype_confidence < 0.6


# --------------------------------------------------------------------
# Hash
# --------------------------------------------------------------------

def file_sha256(path):
    """Idempotenz-Schluessel. Eine Datei wird nie zweimal an die API geschickt."""
    h = hashlib.sha256()
    with open(path, "rb") as fh:
        for chunk in iter(lambda: fh.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


# --------------------------------------------------------------------
# Seitenanalyse
# --------------------------------------------------------------------

def unsichtbar_anteil(page):
    """
    Anteil der Zeichen im Darstellungsmodus 3 (unsichtbar), 0.0 bis 1.0.

    So legen OCR-Programme ihren Textlayer ueber ein Seitenbild: man kann ihn
    markieren und durchsuchen, sehen kann man nur das Bild. Ob dieser Text
    die Seite vollstaendig wiedergibt, weiss lokal niemand - 4.01_ocr S. 9
    verlor Positionsnummern, die Menge "1" und "m2" (F-85).
    """
    n = unsichtbar = 0
    try:
        for span in page.get_texttrace():
            k = len(span.get("chars", ()))
            n += k
            if span.get("type") == 3:
                unsichtbar += k
    except Exception:
        return 0.0
    return unsichtbar / n if n else 0.0


def rotated_ratio(page):
    """
    Anteil der Zeichen, die NICHT waagerecht stehen.

    PyMuPDF liefert je Textzeile einen Richtungsvektor: (1,0) ist normal,
    (0,-1) ist um 90 Grad gedreht. Gedrehte Zeilen werden von den
    Textextraktoren zeichenweise rueckwaerts ausgelesen ("remmunrueT" statt
    "Tuernummer") - im gerenderten Bild stehen sie dagegen richtig.

    Das ist die einzige lokal und kostenlos pruefbare Eigenschaft, die den
    Fall aus changes.log [16.16.2] von einer normalen Seite trennt.

    Rueckgabe: 0.0 bis 1.0. Seiten mit sehr wenig Text liefern 0.0 - dort
    waere der Anteil statistisch bedeutungslos, und ueber das Routing
    entscheiden ohnehin die Zeichenschwellen.
    """
    try:
        daten = page.get_text("dict")
    except Exception:
        return 0.0

    gesamt = gedreht = 0
    for block in daten.get("blocks", []):
        for line in block.get("lines", []):
            n = sum(len(span.get("text", "")) for span in line.get("spans", []))
            gesamt += n
            if tuple(line.get("dir", (1, 0))) != (1, 0):
                gedreht += n

    if gesamt < config.TEXTLAYER_EMPTY_CHARS:
        return 0.0
    return gedreht / gesamt


def score_page(text, drawing_count, image_count):
    """
    Relevanz-Score einer Seite. Positiv sind Signale einer Mengenaufstellung,
    negativ sind Boilerplate-Seiten.

    Rueckgabe: (score, gruende)
    """
    score = 0.0
    reasons = []

    n_units = len(RE_UNIT.findall(text))
    if n_units:
        gain = min(n_units * 0.5, 3.0)
        score += gain
        reasons.append(f"Einheiten x{n_units} (+{gain:.1f})")

    n_ref = len(RE_REFNO.findall(text))
    if n_ref:
        gain = min(n_ref * 0.6, 3.0)
        score += gain
        reasons.append(f"OZ-Muster x{n_ref} (+{gain:.1f})")

    n_hdr = len(set(RE_TABLE_HEADER.findall(text)))
    if n_hdr:
        gain = min(n_hdr * 0.7, 2.5)
        score += gain
        reasons.append(f"Tabellenkopf x{n_hdr} (+{gain:.1f})")

    n_num = len(RE_GERMAN_NUMBER.findall(text))
    if n_num:
        gain = min(n_num * 0.2, 1.5)
        score += gain
        reasons.append(f"Betragszahlen x{n_num} (+{gain:.1f})")

    if RE_TRADE.search(text):
        score += 0.8
        reasons.append("Gewerkebegriff (+0.8)")

    n_noise = len(RE_NOISE.findall(text))
    if n_noise:
        loss = n_noise * 2.0
        score -= loss
        reasons.append(f"Boilerplate x{n_noise} (-{loss:.1f})")

    return score, reasons


def analyse_document(pdf_path):
    """
    Oeffnet das PDF und klassifiziert jede Seite.

    Seiten ohne verwertbaren Textlayer bekommen automatisch relevance=None-
    Ersatz: sie koennen lokal nicht bewertet werden und gehen deshalb
    vorsichtshalber in den Vision-Pfad, sofern sie kein Plan sind.
    """
    pdf_path = Path(pdf_path)
    doc = fitz.open(pdf_path)

    pages = []
    full_text_parts = []

    try:
        for idx in range(doc.page_count):
            page = doc[idx]
            text = page.get_text("text") or ""
            char_count = len(text.strip())
            word_count = len(text.split())

            try:
                drawing_count = len(page.get_drawings())
            except Exception:
                drawing_count = 0

            try:
                image_count = len(page.get_images(full=True))
            except Exception:
                image_count = 0

            # Entscheidende Invariante: eine GESCANNTE Seite enthaelt immer
            # ein Rasterbild. Ohne Rasterbild ist die Seite born-digital,
            # auch wenn sie wenig Text traegt. Die Zeichenschwelle allein
            # wuerde kurze, aber vollstaendige Tabellenseiten faelschlich
            # in den teuren Vision-Pfad schicken.
            has_raster = image_count > 0
            is_scan = has_raster and char_count < config.TEXTLAYER_MIN_CHARS

            # Plan: sehr viel Vektorgrafik im Verhaeltnis zum Text. NICHT auf
            # Scans anwenden: eine gescannte Seite ohne Textlayer hat
            # word_count=0, und drawing_count/max(word_count,1) waere dann
            # einfach drawing_count selbst - jedes Scanner-/PDF-Rauschen
            # jenseits von 300 Pfaden gilt sonst faelschlich als Plan und wird
            # mit relevance=0.0 endgueltig verworfen (beobachtet an
            # "LV - Kopie.pdf": 3 Seiten, 0 Zeichen Text, ueber 1700 Pfade
            # Scan-Rauschen, faelschlich als Plan verworfen statt nach Vision
            # geroutet - 5 echte Positionen verloren). Ein echter Plan ist
            # KEIN Scan im obigen Sinn (er hat entweder gar kein Rasterbild
            # oder genug Text fuer einen brauchbaren Textlayer).
            ratio = drawing_count / max(word_count, 1)
            is_plan = (
                not is_scan
                and drawing_count > 300
                and ratio > config.PLAN_DRAWING_RATIO
            )

            reasons = []

            if is_plan:
                route = ROUTE_SKIP
                relevance = 0.0
                reasons.append(f"Plan erkannt ({drawing_count} Pfade, ratio {ratio:.0f})")

            elif char_count < config.TEXTLAYER_EMPTY_CHARS:
                if not has_raster:
                    # Weder Text noch Bild - leere Seite
                    route = ROUTE_SKIP
                    relevance = 0.0
                    reasons.append(f"leere Seite ({char_count} Zeichen, kein Bild)")
                else:
                    # Scan ohne OCR-Layer - lokal nicht bewertbar, Vision entscheidet
                    route = ROUTE_VISION
                    relevance = config.PAGE_RELEVANCE_MIN
                    reasons.append(
                        f"Scan ohne Textlayer ({char_count} Zeichen, "
                        f"{image_count} Bild(er)) -> Vision"
                    )

            else:
                relevance, reasons = score_page(text, drawing_count, image_count)

                # Zirkularitaetsaussagen tragen keine Menge und erreichen die
                # Relevanzschwelle deshalb nie - sie sind aber der Zweck des
                # Vorhabens. Eigener Grund statt Punktezuschlag: die
                # Begruendung ist inhaltlich, nicht numerisch.
                zirkular = len({t.lower() for t in RE_CIRCULARITY.findall(text)})

                if relevance < config.PAGE_RELEVANCE_MIN and zirkular >= config.CIRCULARITY_MIN_HITS:
                    route = ROUTE_TEXT
                    reasons.append(
                        f"{zirkular} Zirkularitaetsbegriffe - relevant trotz "
                        f"Score {relevance:.1f} (keine Menge, aber Eigenschaft)"
                    )
                elif relevance < config.PAGE_RELEVANCE_MIN:
                    route = ROUTE_SKIP
                elif is_scan:
                    route = ROUTE_VISION
                    reasons.append(
                        f"duenner Textlayer ueber Rasterbild ({char_count} Zeichen, "
                        f"{image_count} Bild(er)) -> Vision"
                    )
                else:
                    route = ROUTE_TEXT

            # Gedrehter Text schlaegt die Textentscheidung - aber NUR sie.
            # Eine bereits verworfene Seite bleibt verworfen: gedreht heisst
            # nicht relevant, und eine irrelevante Seite im Vision-Pfad kostet
            # Geld ohne Gegenwert. Eine bereits nach Vision geroutete Seite
            # ist ohnehin am Ziel.
            gedreht = rotated_ratio(page)
            if route == ROUTE_TEXT and gedreht > config.ROTATED_TEXT_MAX:
                route = ROUTE_VISION
                reasons.append(
                    f"{gedreht:.0%} gedrehter Text im Layer - wird rueckwaerts "
                    f"ausgelesen, deshalb Vision statt Text"
                )

            pages.append(
                PageInfo(
                    page_no=idx + 1,
                    char_count=char_count,
                    word_count=word_count,
                    drawing_count=drawing_count,
                    image_count=image_count,
                    is_scan=is_scan,
                    is_plan=is_plan,
                    rotated_ratio=round(gedreht, 3),
                    relevance=round(relevance, 2),
                    mengenzeilen=mengenzeilen_zaehlen(text),
                    zahlen_token=zahlen_token_zaehlen(text),
                    hat_ordnungszahl=bool(RE_OZ_VIER.search(text)),
                    route=route,
                    reasons=reasons,
                    text=text,
                    invisible_ratio=(round(unsichtbar_anteil(page), 3)
                                     if char_count else 0.0),
                )
            )

            if idx < 3:
                full_text_parts.append(text)

    finally:
        doc.close()

    doctype_code, doctype_conf, evidence = classify_doctype(
        "\n".join(full_text_parts), pdf_path.name, pdf_path
    )

    # Mengentragende Dokumenttypen: niedrigere Relevanzschwelle, siehe
    # config.PAGE_RELEVANCE_MIN_MENGENTYP fuer den Anlass. Hier und nicht in
    # der Seitenschleife, weil der Dokumenttyp erst jetzt feststeht - und
    # zwar aus Dokumentkopf UND Dateiname UND Pfad, nicht nur aus dem Pfad.
    #
    # Betroffen sind ausschliesslich Seiten, die an der Relevanzschwelle
    # gescheitert sind. Plaene und leere Seiten tragen relevance=0.0 und
    # liegen damit auch unter der niedrigen Schwelle - die Abfrage auf
    # is_plan steht trotzdem da, damit die Absicht lesbar bleibt und ein
    # spaeter geaenderter Schwellenwert sie nicht versehentlich einfaengt.
    #
    # MUSS VOR dem HANDWRITING_PRONE-Block stehen: eine hier
    # zurueckgeholte Seite mit Rasterinhalt gehoert in den Vision-Pfad, und
    # genau das entscheidet der Block darunter.
    if doctype_code in config.MENGEN_DOCTYPES:
        zurueckgeholt = 0
        for p in pages:
            # Drei Wege, weil jeder fuer sich Luecken hat - gemessen an den
            # 15 haendisch geprueften Seiten (doc.md 10.6): Mengenzeile
            # allein fand 3 von 12, Zahlen-Token allein 4 von 12, die
            # vierstufige Ordnungszahl 9 von 12. Zusammen 12 von 12, ohne
            # Fehlalarm auf den drei geprueften Seiten ohne Menge.
            inhalt_belegt = (
                p.hat_ordnungszahl
                or p.mengenzeilen >= config.MENGENZEILEN_MIN
                or p.zahlen_token >= config.ZAHLEN_TOKEN_MIN
            )

            # VIERTER Weg, inhaltlich anders als die drei oben: Die traegt
            # jeweils den Nachweis, dass auf der Seite Mengen STEHEN. Dieser
            # hier traegt den Nachweis, dass der Textlayer die Seite
            # moeglicherweise NICHT WIEDERGIBT - dann sagt ein niedriger
            # Score nichts ueber die Seite aus.
            #
            # Anlass (doc.md 11.2): NV_NA3_ocr S9 traegt 426 Zeichen ueber
            # einem Rasterbild. Die OCR hat die Spaltenkoepfe erfasst
            # ("Menge", "Einh.", "Einzelpreis") und keinen einzigen Wert -
            # die 11 Positionen, die die Fassung OHNE Textlayer auf
            # derselben Seite liefert, stehen nur im Bild. Der Score ist
            # fuer diesen Textlayer zu Recht niedrig; falsch ist, die Seite
            # deshalb zu verwerfen.
            #
            # Liegt ein Rasterbild vor, ist "niedriger Score" lokal nicht
            # von "Textlayer verfehlt die Seite" zu unterscheiden. Die
            # billige Auflesung des Zweifels ist Vision.
            #
            # TEXTLAYER_MIN_CHARS fangt das nicht ab: 426 Zeichen gelten als
            # brauchbarer Textlayer, die Seite ist damit kein is_scan.
            textlayer_unklar = p.image_count > 0

            if (p.route != ROUTE_SKIP or p.is_plan
                    or p.relevance < config.PAGE_RELEVANCE_MIN_MENGENTYP
                    or not (inhalt_belegt or textlayer_unklar)):
                continue

            # Wer NUR wegen des Rasterbildes zurueckkommt, darf nicht in den
            # Textpfad: dort bekaeme das Modell genau die Zeichen, die die
            # Seite verfehlen. Steht der Inhalt dagegen im Textlayer (OZ,
            # Mengenzeile, Zahlen), ist der Textpfad richtig und guenstiger -
            # so liegt NA9_Aufmass, dessen Mengen woertlich im Layer stehen.
            if p.is_scan or not inhalt_belegt:
                p.route = ROUTE_VISION
            else:
                p.route = ROUTE_TEXT
            grund = (f"{p.mengenzeilen} Mengenzeile(n) / {p.zahlen_token} "
                     f"Zahlen-Token / OZ {'ja' if p.hat_ordnungszahl else 'nein'}"
                     if inhalt_belegt else
                     f"{p.image_count} Rasterbild(er), Textlayer "
                     f"({p.char_count} Zeichen) nicht belastbar")
            p.reasons.append(
                f"Doctype '{doctype_code}' traegt Mengen, {grund} - "
                f"zurueckgeholt trotz Score {p.relevance:.1f}"
            )
            # Die Pruefung auf gedrehten Text faellt in der Seitenschleife
            # nur fuer Seiten an, die dort im Textpfad landen - eine hier
            # zurueckgeholte Seite hat sie nie durchlaufen und braucht sie
            # genauso: rueckwaerts ausgelesener Text bricht nicht ab, er
            # kommt still falsch an.
            if (p.route == ROUTE_TEXT
                    and p.rotated_ratio > config.ROTATED_TEXT_MAX):
                p.route = ROUTE_VISION
                p.reasons.append(
                    f"{p.rotated_ratio:.0%} gedrehter Text im Layer - wird "
                    f"rueckwaerts ausgelesen, deshalb Vision statt Text"
                )
            zurueckgeholt += 1
        if zurueckgeholt:
            logging.info(
                f"    Mengentyp '{doctype_code}': {zurueckgeholt} Seite(n) "
                f"unter Score {config.PAGE_RELEVANCE_MIN} zurueckgeholt - "
                f"{pdf_path.name}"
            )

    # Schrift als Kurven (F-80): eine "Plan"-Seite ohne brauchbaren
    # Textlayer in einem Dokument, das auch Inhaltsseiten hat, geht nach
    # Vision - Begruendung und Messung bei config.PLAN_OHNE_TEXT_DOCTYPES.
    if (doctype_code in config.PLAN_OHNE_TEXT_DOCTYPES
            and any(p.route != ROUTE_SKIP and not p.is_plan for p in pages)):
        for p in pages:
            if (p.is_plan and p.route == ROUTE_SKIP
                    and p.char_count < config.PLAN_OHNE_TEXT_MAX_ZEICHEN):
                p.route = ROUTE_VISION
                p.reasons.append(
                    f"Doctype '{doctype_code}': 'Plan' mit nur {p.char_count} "
                    f"Zeichen neben Inhaltsseiten - Schrift vermutlich als "
                    f"Kurven, Vision entscheidet"
                )

    # OCR-Schicht ueber einem Scan (F-85): in Dokumenten mit Mengen geht eine
    # Textseite, deren Text fast ganz unsichtbar ist, nach Vision - das Modell
    # soll das Bild lesen, nicht die lueckenhafte OCR. Messung bei
    # config.OCR_UNSICHTBAR_MIN.
    if doctype_code in config.PLAN_OHNE_TEXT_DOCTYPES:
        for p in pages:
            if (p.route == ROUTE_TEXT
                    and p.invisible_ratio > config.OCR_UNSICHTBAR_MIN):
                p.route = ROUTE_VISION
                p.reasons.append(
                    f"{p.invisible_ratio:.0%} unsichtbarer OCR-Text ueber "
                    f"Seitenbild - Vision liest das Bild statt der OCR"
                )

    # Handschriftverdaechtige Dokumenttypen: Seiten mit Rasterinhalt in den
    # Vision-Pfad ziehen, auch wenn ein Textlayer vorhanden ist. Typischer
    # Fall: gedrucktes Aufmassformular, handschriftlich ausgefuellt.
    if doctype_code in HANDWRITING_PRONE:
        for p in pages:
            if p.route == ROUTE_TEXT and p.image_count > 0:
                p.route = ROUTE_VISION
                p.reasons.append(
                    f"Doctype '{doctype_code}' + Rasterinhalt -> Vision (Handschriftverdacht)"
                )

    doc_date, doc_date_source, doc_date_evidence = find_document_date(
        [p.text for p in pages], pdf_path.name
    )

    info = DocumentInfo(
        path=pdf_path,
        sha256=file_sha256(pdf_path),
        page_count=len(pages),
        pages=pages,
        doctype_code=doctype_code,
        doctype_confidence=doctype_conf,
        classify_evidence=evidence,
        doc_date=doc_date,
        doc_date_source=doc_date_source,
        doc_date_evidence=doc_date_evidence,
    )

    _log_summary(info)
    return info


# --------------------------------------------------------------------
# Dokumentklassifikation
# --------------------------------------------------------------------

def classify_from_path(path):
    """
    Bestimmt den Dokumenttyp aus den Ordnernamen oberhalb der Datei.

    Zweite Quelle, bewusst nachrangig: sie wird nur befragt, wenn Dateiname
    und Dokumentkopf nichts hergeben. Geprueft wird vom TIEFSTEN Ordner nach
    oben, damit der spezifischste Ordner gewinnt ("1.5-Abnahme" schlaegt
    "01 Auftragsunterlagen").

    Der Dateiname selbst bleibt aussen vor - er ist bereits in
    classify_doctype() ausgewertet worden.

    Rueckgabe: (code, confidence, evidence) oder (None, 0.0, "")
    """
    if path is None:
        return None, 0.0, ""

    ordner = list(Path(path).parent.parts)

    for segment in reversed(ordner):
        for code, pattern in PATH_PATTERNS:
            match = pattern.search(segment)
            if match:
                return (
                    code,
                    config.DOCTYPE_PATH_CONFIDENCE,
                    f"Ordner '{segment}' ({match.group(0)})",
                )

    return None, 0.0, ""


def classify_doctype(head_text, filename="", path=None):
    """
    Bestimmt den Dokumenttyp aus Dokumentkopf, Dateiname und Ablagepfad.

    Rein regelbasiert. Ist das Ergebnis unsicher (confidence < 0.6), holt
    pipeline.py eine LLM-Zweitmeinung ein.

    Reihenfolge der Quellen, absteigend nach Verlaesslichkeit:
      1. Dokumentkopf + Dateiname   0.95
      2. nur Dokumentkopf           0.85
      3. nur Dateiname              0.55
      4. nur Ablagepfad             config.DOCTYPE_PATH_CONFIDENCE

    Der Pfad kommt zuletzt und ueberstimmt damit nie eine Aussage aus dem
    Dokument selbst - auch dann nicht, wenn er sicherer waere.

    Rueckgabe: (code, confidence, evidence)
    """
    haystack = f"{filename}\n{head_text}"

    for code, pattern in DOCTYPE_PATTERNS:
        match = pattern.search(haystack)
        if not match:
            continue

        hit = match.group(0)

        # Treffer im Dateinamen sind schwaecher als im Dokumentkopf
        in_filename = bool(pattern.search(filename))
        in_body = bool(pattern.search(head_text))

        if in_body and in_filename:
            confidence = 0.95
        elif in_body:
            confidence = 0.85
        else:
            confidence = 0.55

        return code, confidence, hit

    code, confidence, evidence = classify_from_path(path)
    if code:
        return code, confidence, evidence

    return "unbekannt", 0.0, ""


# --------------------------------------------------------------------
# Logging
# --------------------------------------------------------------------

def _log_summary(info):
    n_text = sum(1 for p in info.pages if p.route == ROUTE_TEXT)
    n_vision = sum(1 for p in info.pages if p.route == ROUTE_VISION)
    n_skip = sum(1 for p in info.pages if p.route == ROUTE_SKIP)
    kept = n_text + n_vision
    pct = (n_skip / info.page_count * 100) if info.page_count else 0

    logging.info(
        f"  📄 {info.path.name}: {info.page_count} S. → "
        f"{n_text} Text, {n_vision} Vision, {n_skip} verworfen ({pct:.0f} %) | "
        f"Typ '{info.doctype_code}' (conf {info.doctype_confidence:.2f})"
    )
    if kept == 0:
        logging.warning(f"  ⚠️  {info.path.name}: keine relevanten Seiten gefunden")
