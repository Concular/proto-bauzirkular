"""
Schema der Extraktion - zugleich der Vertrag zwischen extract/ und setup/.

Zwei Rollen:

  1. ExtractedPosition / ExtractionResult / DocumentClassification gehen als
     output_format an die API. Damit ist die Antwort schema-valide - kein
     Nachparsen von freiem Text, kein Reparieren von kaputtem JSON.

  2. DocumentArtifact beschreibt die JSON-Datei, die extract/ nach
     output/<sha256>.json schreibt und die setup/ spaeter einliest. Das ist
     das bezahlte Ergebnis: es ueberlebt jeden Datenbank-Neuaufbau und
     gehoert in die Versionsverwaltung.

setup/ importiert dieses Modul NICHT - die beiden Pakete sind bewusst
entkoppelt. Die Setup-Seite liest die JSON als einfache Dicts und prueft
schema_version, damit eine Vertragsaenderung auffaellt statt still falsch
zu laufen.

ExtractedPosition.page ist Pflichtfeld: die Citations-API liefert zwar
page_location, ist aber mit Structured Outputs unvereinbar (400). Die
Seitenzahl im Schema gibt dieselbe Provenienz ohne diesen Konflikt.
"""

from typing import Dict, List, Literal, Optional
from pydantic import BaseModel, Field


class RawAttribute(BaseModel):
    """
    Ein rohes Attribut einer Position - unbearbeitet, wie das Modell es
    liest. Keine SI-Konversion, kein Key-Aliasing, kein Aufspalten
    zusammengesetzter Masse ("20/50"): das leistet ausschliesslich die
    Nachbearbeitung in assay.analysis.agents.attribute_agent.AttributeAgent
    (_process_raw_attrs), egal ob die Rohattribute von hier oder von
    AttributeAgents eigenem LLM-Call stammen - exakt derselbe Code, exakt
    dieselbe Form. Deshalb bewusst nicht mehr als vier Felder.
    """

    key: str = Field(
        description=(
            "Attributname, klein geschrieben, deutsch. Feste Pflicht-Keys "
            "(siehe Anweisungen): bauteiltyp, material, hersteller, "
            "fabrikat, beim Einbauort raumnummer/raumbezeichnung/geschoss/"
            "bereich, sowie bei Aussagen zur Kreislauffaehigkeit "
            "wiederverwendung/demontierbarkeit/trennbarkeit/recycling/"
            "rezyklatanteil/zertifikat/epd - sonst frei benannt passend "
            "zum Inhalt."
        )
    )
    value: str = Field(
        description=(
            "Lesbare Kombination aus Zahl und Einheit bzw. Text, in der "
            "Schreibweise GENAU wie im Dokument (deutsches Komma bleibt "
            "deutsches Komma)."
        )
    )
    numeric: Optional[float] = Field(
        default=None,
        description="Zahlenwert GENAU wie im Dokument, keine Umrechnung. None bei reinem Textattribut.",
    )
    unit: Optional[str] = Field(
        default=None,
        description="Einheit GENAU wie im Dokument (mm, cm, m, kg, t, dB, ...). None wenn keine Einheit.",
    )


class ExtractedPosition(BaseModel):
    """Eine Position aus einem Baudokument."""

    page: int = Field(
        description="Seitenzahl im uebergebenen Dokumentausschnitt, 1-basiert."
    )
    refno: Optional[str] = Field(
        default=None,
        description=(
            "Ordnungszahl / OZ / Positionsnummer, exakt wie im Dokument "
            "(z.B. '03.04.0020'). None, wenn keine vorhanden."
        ),
    )
    heading: Optional[str] = Field(
        default=None,
        description=(
            "Oberste Gliederungsebene, GENAU wie die Ueberschrift im Dokument "
            "(Regeln: Anweisungen, Feld heading). None ohne Gliederung."
        ),
    )
    subheading: Optional[str] = Field(
        default=None,
        description=(
            "Tiefere Gliederungsebene(n) unter heading, mit ' / ' verbunden "
            "(Regeln: Anweisungen, Feld subheading). Sonst None."
        ),
    )
    shorttext: str = Field(
        description="Kurztext / Positionsueberschrift, eine Zeile."
    )
    longtext: Optional[str] = Field(
        default=None,
        description=(
            "Langtext / vollstaendige Leistungsbeschreibung, wortgetreu "
            "uebernommen. Zeilenumbrueche als \\n. None, wenn nicht vorhanden."
        ),
    )
    qty: Optional[float] = Field(
        default=None,
        description=(
            "Menge als Zahl. Deutsche Schreibweise umrechnen: '1.240,50' "
            "wird zu 1240.50. None, wenn keine Menge angegeben ist."
        ),
    )
    qu: Optional[str] = Field(
        default=None,
        description="Einheit wie im Dokument (m, m2, m3, kg, St, psch, ...).",
    )
    attributes: List[RawAttribute] = Field(
        default_factory=list,
        description=(
            "Attribute dieser Position (Bauteiltyp, Material, Hersteller, "
            "Fabrikat, geometrische Masse, technische Kennwerte, Aussagen "
            "zur Kreislauffaehigkeit, ...). Nur was der Text tatsaechlich "
            "hergibt - siehe Anweisungen."
        ),
    )
    itemtype: Literal[
        "grund", "alternativ", "bedarf", "zuschlag", "unbekannt"
    ] = Field(
        default="unbekannt",
        description=(
            "Art der Position im Leistungsverzeichnis (Regeln: Anweisungen, "
            "Feld itemtype)."
        ),
    )
    matflow: Literal[
        "konsum", "entsorgung", "neutral", "unbekannt"
    ] = Field(
        default="unbekannt",
        description=(
            "Was mit dem Material dieser Position geschieht (Regeln: "
            "Anweisungen, Feld matflow). Nicht raten."
        ),
    )
    # kg/obd1 (Schema 2.4): uebernehmen ab jetzt, was bisher ausschliesslich
    # ClassifierAgent.Runde 1 (pf_kg/pf_obd1) per separatem Modellaufruf
    # erfragt hat - siehe pdfextract/config.py SCHEMA_VERSION-Kommentar fuer
    # den vollen Anlass (Extraktion sieht Dokumenttyp/Gewerk/Ueberschrift,
    # Runde 1 nur Kurztext+Menge). Runde 1 bleibt bestehen und fragt weiter
    # nach, wenn diese Felder fehlen (GAEB-Items haben keine pdfextract-
    # Stufe) oder 'unbekannt' liefern - dieselbe Luecken-Philosophie wie
    # bei itemtype.
    #
    # Codes/Namen sind hier bewusst hartcodiert, genau wie bei itemtype/
    # matflow oben - pdfextract braucht keine DB-Verbindung, um sein Schema
    # zu bauen. Massgebliche Quelle bleibt die Katalog-DB (Tabellen din276/
    # obdlevel1) - aendert sich die Liste dort, muss sie hier von Hand
    # nachgezogen werden (wie SCHEMA_VERSION selbst).
    #
    # kg_ranking (Schema 2.5, vorher kg als Einzelwert): eine falsche
    # Top-1-Kostengruppe verschliesst ClassifierAgent.Runde 2 komplett den
    # Zugang zur richtigen Produktfamilie (die Familien-Liste haengt direkt
    # an der Kostengruppe) - eine Rangliste faengt das ab, wenn die
    # zweitbeste Vermutung stimmt. Leere Liste statt 'unbekannt' als
    # Wert: dieselbe Luecken-Semantik, nur als Listenform - kein
    # Vergleich gegen einen Platzhalter-String noetig.
    kg_ranking: List[Literal[
        "310", "320", "330", "340", "350", "360", "380", "39123",
        "410", "420", "430", "440", "460", "470", "500", "600"
    ]] = Field(
        default_factory=list,
        max_length=3,
        description=(
            "Bis zu drei DIN-276-Kostengruppen, wahrscheinlichste zuerst "
            "(Regeln: Anweisungen, Feld kg_ranking). Leere Liste statt raten."
        ),
    )
    # obd1_ranking (Schema 2.6, vorher obd1 als Einzelwert): dieselbe
    # Umstellung wie kg -> kg_ranking in 2.5, nur eine Stufe spaeter und aus
    # einem eigenen Anlass. 2.5 hatte obd1 bewusst als Einzelwert belassen
    # ("bereits ein einigermassen zuverlaessiger Filter") - das stimmt
    # solange, wie die gewaehlte Kategorie trennscharf ist. Bei den drei
    # Sammelbecken 'Komposite'/'Sonstige'/'End of Life' ist sie es nicht:
    # CatalogSkill.get_obd1_filter_id() liefert fuer sie bewusst None, der
    # Materialfilter auf den Produktpool faellt also KOMPLETT weg statt
    # falsch zu filtern. Ein Einzelwert hat dort keinen Ausweg; eine
    # Rangliste schon, wenn auf Platz 2 eine trennscharfe Kategorie steht.
    # Leere Liste statt 'unbekannt' - dieselbe Luecken-Semantik wie bei
    # kg_ranking, kein Vergleich gegen einen Platzhalter-String noetig.
    obd1_ranking: List[Literal[
        "Mineralische Baustoffe", "Kunststoffe", "Holz",
        "Komponenten von Fenstern und Vorhangfassaden", "Gebaeudetechnik",
        "Daemmstoffe", "Metalle", "Komposite", "Sonstige", "End of Life",
        "Beschichtungen"
    ]] = Field(
        default_factory=list,
        max_length=3,
        description=(
            "Bis zu drei Oekobaudat-Materialkategorien, wahrscheinlichste "
            "zuerst (Regeln: Anweisungen, Feld obd1_ranking). Leere Liste statt "
            "raten."
        ),
    )
    related_refno: Optional[str] = Field(
        default=None,
        description=(
            "Ordnungszahl der Bezugsposition, wortgetreu (Regeln: "
            "Anweisungen, Feld related_refno). Im Zweifel null."
        ),
    )
    related_refno_evidence: Optional[str] = Field(
        default=None,
        description=(
            "Wortgetreues Zitat der Textstelle zu related_refno (Regeln: "
            "Anweisungen, Feld related_refno_evidence). null, wenn related_refno null ist."
        ),
    )
    capturemode: Literal["text", "ocr", "handwritten"] = Field(
        description=(
            "Herkunft DIESER Position. 'handwritten', sobald Menge oder Text "
            "handschriftlich ist - auch wenn der Rest der Seite gedruckt ist."
        )
    )
    confidence: float = Field(
        ge=0.0,
        le=1.0,
        description=(
            "Wie sicher ist die Extraktion dieser Position? Bei "
            "handschriftlichen oder mehrdeutigen Mengen niedrig ansetzen. "
            "Nicht beschoenigen - der Wert steuert die manuelle Pruefung."
        ),
    )
    note: Optional[str] = Field(
        default=None,
        description=(
            "Kurzer Hinweis bei Unklarheit (durchgestrichen, ueberschrieben, "
            "unleserlich, widerspruechlich). Sonst None."
        ),
    )


class ExtractionResult(BaseModel):
    """Ergebnis eines Extraktionsaufrufs ueber ein Seitenpaket."""

    positions: List[ExtractedPosition] = Field(
        description=(
            "Alle Positionen im uebergebenen Ausschnitt. Leere Liste, wenn "
            "der Ausschnitt keine Bauprodukt-Positionen enthaelt."
        )
    )
    document_total: Optional[float] = Field(
        default=None,
        description=(
            "Ausgewiesene Gesamt- oder Endsumme, falls auf diesen Seiten "
            "vorhanden. Dient dem Summenabgleich. Sonst None."
        ),
    )


class DocumentClassification(BaseModel):
    """Ergebnis der Dokumentklassifikation (Stufe 1)."""

    doctype_code: Literal[
        "bestandsdoku",
        "schlussrechnung",
        "abnahme",
        "aufmass",
        "abschlagsrechnung",
        "lieferschein",
        "nachtrag",
        "auftrag",
        "angebot",
        "lv",
        "datenblatt",
        "unbekannt",
    ] = Field(description="Dokumenttyp gemaess Hierarchie.")

    doc_date: Optional[str] = Field(
        default=None,
        description=(
            "Datum, an dem das Dokument ausgestellt wurde bzw. dessen Stand "
            "(Rechnungs-, Angebots-, Protokolldatum, 'Stand', neuester "
            "Planindex), als ISO-8601 (YYYY-MM-DD). Ein Druckdatum nur, wenn "
            "kein anderes Datum dasteht. Keine Fristen, Termine oder "
            "Normjahre aus dem Text. None, wenn keines erkennbar."
        ),
    )
    project_no: Optional[str] = Field(
        default=None,
        description="Projekt-, Bauvorhaben- oder Auftragsnummer. Sonst None.",
    )
    project_name: Optional[str] = Field(
        default=None,
        description="Bezeichnung des Bauvorhabens. Sonst None.",
    )
    trade: Optional[str] = Field(
        default=None,
        description="Gewerk (z.B. 'Trockenbauarbeiten'). Sonst None.",
    )
    party: Optional[str] = Field(
        default=None,
        description="Ausstellendes Unternehmen (Bieter, Lieferant, Auftragnehmer).",
    )
    invoice_no: Optional[str] = Field(
        default=None,
        description=(
            "Rechnungsnummer bzw. Nummer der Abschlagsrechnung. Entscheidend, "
            "um kumulierte Abschlagsrechnungen korrekt zu ordnen."
        ),
    )
    confidence: float = Field(
        ge=0.0, le=1.0, description="Sicherheit der Typzuordnung."
    )


# ====================================================================
# Artefakt - der Vertrag zwischen extract/ und setup/
# ====================================================================

class SourceInfo(BaseModel):
    """Herkunft des Artefakts. sha256 ist der Idempotenz-Schluessel."""

    filename: str
    relative_path: str
    sha256: str
    page_count: int
    pages_extracted: int
    pages_skipped: int
    extracted_at: str            # ISO-8601
    model: str
    ocr_backend: str

    # Wie viele Seitenpakete geplant waren und wie viele davon scheiterten.
    # Ohne diese beiden Zahlen liesse sich ein VOLLSTAENDIG extrahiertes
    # Dokument nicht von einem unterscheiden, bei dem die Haelfte der Pakete
    # an einer Ratenbegrenzung haengengeblieben ist - beide haetten eine
    # Positionsliste und einen sha256, und der naechste Lauf wuerde beide
    # ueberspringen. Genau so entstuenden stille Mengenluecken.
    requests_total: int = 0
    requests_failed: int = 0

    @property
    def is_complete(self) -> bool:
        return self.requests_failed == 0


class PageRouting(BaseModel):
    """Triage-Entscheidung je Seite. Macht nachvollziehbar, warum eine
    Seite verworfen oder in den teuren Pfad geschickt wurde."""

    page: int
    route: str                   # text | vision | skip
    relevance: float
    char_count: int
    image_count: int
    reasons: List[str] = []


class PageFingerprint(BaseModel):
    """Abdruck einer Seite fuer die Dublettenerkennung (Schema 2.8,
    fingerprint.py). Klein genug fuer das Artefakt: ~1 KB je Seite."""

    thumb: str                   # base64, Grauwerte auf ABDRUCK_RASTER
    text_sha1: Optional[str] = None   # None: Seite traegt keinen Text
    text_chars: int = 0
    blank: bool = False


class DuplicateLink(BaseModel):
    """Dieses Dokument ist inhaltlich ein frueher bekanntes (Schema 2.8)."""

    sha256: str                  # das andere Dokument
    filename: str
    relation: Literal["gleicher_inhalt", "andere_fassung"]
    evidence: str


class DocumentArtifact(BaseModel):
    """
    Eine JSON-Datei je PDF unter data/pdf/output/<sha256>.json.

    Enthaelt alles, was setup/ braucht, um File- und Extraction-Zeilen
    aufzubauen - ohne dass ein einziger API-Aufruf wiederholt werden muss.
    """

    schema_version: str
    source: SourceInfo
    classification: DocumentClassification
    classification_source: str   # 'regex' | 'llm'
    # Woher classification.doc_date stammt (Schema 2.7): 'dokumentdatum' |
    # 'planindex' | 'modell' | 'dateiname' | 'druckdatum' | None. Steht
    # hier und nicht in DocumentClassification, weil jene Klasse zugleich
    # das Antwortschema des Modells ist - das Modell soll die Quelle nicht
    # erfinden. Rangfolge und Begruendung: document_date.py.
    doc_date_source: Optional[str] = None
    routing: List[PageRouting]
    positions: List[ExtractedPosition]
    document_totals: List[float] = []
    usage: Dict[str, int] = {}
    warnings: List[str] = []
    # Schema 2.8 (F-77): Seitenabdruecke fuer den Abgleich mit spaeteren
    # Uploads, und der Verweis, falls dieses Dokument schon bekannt war.
    # 'gleicher_inhalt' -> positions ist leer, es wurde nicht extrahiert.
    # 'andere_fassung'  -> extrahiert; der Import zaehlt je Gruppe eine.
    page_fingerprints: List[PageFingerprint] = []
    duplicate_of: Optional[DuplicateLink] = None
