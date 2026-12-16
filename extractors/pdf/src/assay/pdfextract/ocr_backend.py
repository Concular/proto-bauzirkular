"""
Stufe 2b - OCR-Backend fuer gescannte und handschriftverdaechtige Seiten.

Austauschbar. Beide Backends liefern in dieselbe Extraktion (extract_llm),
nur in unterschiedlicher Form:

  VisionBackend   -> gibt das gerenderte Seitenbild zurueck. Das Modell aus
                     config.LLM_PROVIDER sieht die Seite und liest Druck und
                     Handschrift in einem Schritt. Kein zweiter Cloud-Vendor,
                     funktioniert ab dem ersten Tag.

  AzureDIBackend  -> gibt bereits erkannten Text zurueck. Spart Bildtokens,
                     kostet dafuer einen zweiten Vendor mit eigenem Account,
                     SDK und DSGVO-Pruefung.

Dieses Backend ist unabhaengig vom Modellanbieter: es entscheidet nur,
WORAUS der Seiteninhalt gewonnen wird (Bild oder fremd-OCR), nicht, WELCHES
Modell ihn anschliessend liest.

Wirtschaftlichkeit (Stand der Kalkulation, an eigenen Dokumenten pruefen):
  Modell(Bild+Text)         ~ $0,0060 / Scanseite (gerechnet mit Opus 5)
  Azure DI + Modell(Text)   ~ $0,0035 / Scanseite
Bei ~280 Scanseiten pro Projekt sind das ~$0,70 Unterschied. Der Wechsel
lohnt sich ab etwa 50.000 Seiten. Mit einem guenstigeren Extraktionsmodell
verschiebt sich die Schwelle weiter nach hinten - die Rechnung ist vor einer
Entscheidung mit den Preisen aus llm_backend.PRICING neu aufzustellen.
AWS Textract scheidet aus: die Handschrifterkennung unterstuetzt nur Englisch.
"""

import logging

import fitz  # PyMuPDF

from assay.pdfextract import config

logging.basicConfig(level=logging.INFO, format="%(message)s")


# Rueckgabearten eines Backends
CONTENT_TEXT = "text"
CONTENT_IMAGE = "image"


# --------------------------------------------------------------------
# Seitenrendering
# --------------------------------------------------------------------

def render_page_png(pdf_path, page_no, dpi=None, max_edge=None):
    """
    Rendert eine Seite (1-basiert) als PNG.

    dpi und max_edge steuern direkt die Bildtokens. 150 DPI ist der
    Kompromiss aus Lesbarkeit handschriftlicher Zahlen und Kosten -
    darunter leidet genau das, was hier am kritischsten ist.
    """
    dpi = dpi or config.RENDER_DPI
    max_edge = max_edge or config.MAX_IMAGE_EDGE

    doc = fitz.open(pdf_path)
    try:
        page = doc[page_no - 1]
        zoom = dpi / 72.0
        pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), alpha=False)

        # Auf maximale Kantenlaenge herunterskalieren
        longest = max(pix.width, pix.height)
        if longest > max_edge:
            shrink = max_edge / longest
            pix = page.get_pixmap(
                matrix=fitz.Matrix(zoom * shrink, zoom * shrink), alpha=False
            )

        return pix.tobytes("png")
    finally:
        doc.close()


def extract_page_slice(pdf_path, page_numbers, out_path):
    """
    Schreibt ausgewaehlte Seiten in ein neues PDF.

    Das ist der Schritt, der die Triage ueberhaupt erst wirksam macht:
    wer das Original-PDF an die API schickt, zahlt alle Seiten, egal wie
    gut vorher gefiltert wurde.
    """
    src = fitz.open(pdf_path)
    dst = fitz.open()
    try:
        for page_no in sorted(page_numbers):
            dst.insert_pdf(src, from_page=page_no - 1, to_page=page_no - 1)
        dst.save(out_path)
        return out_path
    finally:
        dst.close()
        src.close()


# --------------------------------------------------------------------
# Backends
# --------------------------------------------------------------------

class VisionBackend:
    """
    Default. Kein separater OCR-Schritt - die Seite geht als Bild direkt
    in die Extraktion, das Modell erledigt Erkennung und semantische
    Zuordnung in einem Aufruf.
    """

    name = "vision"

    def page_content(self, pdf_path, page_no):
        png = render_page_png(pdf_path, page_no)
        return CONTENT_IMAGE, png, "image/png"


class AzureDIBackend:
    """
    Azure Document Intelligence.

    Nicht implementiert - bewusst als Steckplatz belassen, bis das Volumen
    den zweiten Vendor rechtfertigt. Zur Umsetzung:

        pip install azure-ai-documentintelligence

        from azure.ai.documentintelligence import DocumentIntelligenceClient
        from azure.core.credentials import AzureKeyCredential

        client = DocumentIntelligenceClient(endpoint, AzureKeyCredential(key))
        poller = client.begin_analyze_document(
            "prebuilt-layout",              # 'prebuilt-read' reicht fuer
            body=png_bytes,                 # reine Handschrift und ist
            output_content_format="markdown",  # deutlich guenstiger
        )
        result = poller.result()
        return CONTENT_TEXT, result.content, None

    'prebuilt-layout' liefert Markdown mit erhaltener Tabellenstruktur und
    ist damit der bessere Input fuer das Modell als roher Text.
    Deutsche Handschrift wird von Azure DI unterstuetzt.
    """

    name = "azure"

    def __init__(self, endpoint=None, key=None):
        self.endpoint = endpoint
        self.key = key

    def page_content(self, pdf_path, page_no):
        raise NotImplementedError(
            "Azure-DI-Backend ist nicht implementiert. "
            "config.OCR_BACKEND auf 'vision' setzen oder den Adapter in "
            "extract/ocr_backend.py:AzureDIBackend ausfuellen."
        )


_BACKENDS = {
    "vision": VisionBackend,
    # Altname aus der Zeit, als die Vision fest an Claude hing. Bleibt
    # gueltig, damit aeltere Konfigurationen und Notizen weiter laufen.
    "claude": VisionBackend,
    "azure": AzureDIBackend,
}


def get_backend(name=None):
    """Liefert das konfigurierte OCR-Backend."""
    name = name or config.OCR_BACKEND

    if name not in _BACKENDS:
        raise ValueError(
            f"Unbekanntes OCR-Backend '{name}'. "
            f"Verfuegbar: {', '.join(sorted(_BACKENDS))}"
        )

    return _BACKENDS[name]()
