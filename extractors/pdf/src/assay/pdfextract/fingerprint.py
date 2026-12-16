"""
Seitenabdruecke und Dublettenerkennung nach Inhalt (F-77).

ANLASS: Die Dublettenmeldung bis 2026-11-10 verlangte den gleichen
Dateistamm (Name ohne '_ocr', '(1)' ...) und verglich nur innerhalb eines
Laufs. Ein Dokument, das unter anderem Namen oder Monate spaeter noch
einmal hochgeladen wird, blieb unerkannt - und wurde doppelt bezahlt und
doppelt gezaehlt. Vorgabe des Nutzers (2026-11-11): die Pruefung darf nicht
am Namen haengen. Der Name kommt hier nicht vor.

VERFAHREN je Dokumentpaar mit gleicher Seitenzahl, Seite fuer Seite:

    1. Vorfilter  Grobabdruck (Mittelwerte auf 24x34), Korrelation >= 0,90.
                  Trennt nichts, spart nur Arbeit.
    2. Text       tragen BEIDE Seiten Text, muss er gleich sein (nur
                  Buchstaben und Ziffern, klein). Hier wird hart getrennt.
    3. Bild       fehlt einer Seite der Text (Scan), entscheidet der
                  Feinvergleich: Anteil abweichender Bildpunkte bei 600 px
                  nach bester Verschiebung um bis zu 4 px.

    Alle Seiten per Text gleich         -> 'gleicher_inhalt'  (sicher)
    mindestens eine Seite nur per Bild  -> 'andere_fassung'   (vermutet)

WARUM DER TEXT ENTSCHEIDET, WO ER DA IST - gemessen am Bestand (2026-11-11,
156 PDFs, 663 Seiten):

    Paar                                Bild-Korrelation  Pixel-Abweichung
    OCR-Paare (5)                       0,983 - 1,000     Median 0, max 1,89 %
    Plaene iCR ... F05 / F13            0,992             0,07 %
    Paar 5 Aufmass / Zusammenf. Absorber 0,989            0,20 %
    zwei Abnahmeverlangen (Scans)       0,951             3,73 %

Eine Planvariante oder ein Aufmass mit drei geaenderten Zahlen sieht im
Bild aus wie dasselbe Dokument. Am Text scheiden sie alle aus. Deshalb
bleibt ein reiner Bildtreffer eine VERMUTUNG: Zwei Scans desselben
Formulars, die sich nur in einer handschriftlichen Zahl unterscheiden,
wuerde auch der Feinvergleich zusammenlegen. Vermutungen werden gemeldet
und nicht uebersprungen.

Leere Seiten (kein Kontrast im Grobabdruck) gelten auf beiden Seiten als
gleich, zaehlen aber nicht als Beleg: ein Dokumentpaar aus lauter leeren
Seiten ist keine Dublette.

Der Grobabdruck und der Textabdruck stehen im Artefakt
(DocumentArtifact.page_fingerprints, Schema 2.8). Den Feinvergleich gibt es
nur mit beiden PDFs; fehlt eine, bleibt es beim Grobvergleich und der
Befund sagt das.
"""

from __future__ import annotations

import base64
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Iterable, List, Optional

import fitz  # PyMuPDF
import numpy as np

from assay.pdfextract import config

GLEICHER_INHALT = "gleicher_inhalt"
ANDERE_FASSUNG = "andere_fassung"

# Standardabweichung der Rastermittel (0..255), unter der eine Seite als
# leer gilt. Eine Textseite liegt bei 20-60, ein leerer Scan mit Rauschen
# unter 2.
_LEER_STREUUNG = 2.0
# Grauwertabstand (0..1), ab dem ein Bildpunkt als abweichend zaehlt.
_PIXEL_SCHWELLE = 0.35
_MAX_VERSCHIEBUNG = 4


def _text_normalisieren(text: str) -> str:
    return re.sub(r"[^0-9a-zäöüß]", "", (text or "").lower())


def _graubild(page, kante_px: int) -> np.ndarray:
    """Seite als Graustufen 0..1, laengste Kante kante_px, immer hochkant."""
    z = kante_px / max(page.rect.width, page.rect.height)
    pix = page.get_pixmap(matrix=fitz.Matrix(z, z), colorspace=fitz.csGRAY,
                          alpha=False)
    a = np.frombuffer(pix.samples, dtype=np.uint8)
    a = a.reshape(pix.height, pix.stride)[:, :pix.width].astype(np.float32)
    if a.shape[1] > a.shape[0]:
        a = a.T[::-1]
    return a / 255.0


def _raster(a: np.ndarray, breite: int, hoehe: int) -> np.ndarray:
    h, w = a.shape
    ys = np.linspace(0, h, hoehe + 1).astype(int)
    xs = np.linspace(0, w, breite + 1).astype(int)
    summe = np.add.reduceat(np.add.reduceat(a, ys[:-1], 0), xs[:-1], 1)
    return summe / np.outer(np.diff(ys), np.diff(xs))


def page_fingerprints(pdf_path) -> List[dict]:
    """
    Abdruck je Seite, als Dicts im Format von schema.PageFingerprint.

    Kostet rund 25 ms je Seite (Bestand: 663 Seiten in 16 s).
    """
    breite, hoehe = config.ABDRUCK_RASTER
    out = []
    with fitz.open(pdf_path) as doc:
        for page in doc:
            r = _raster(_graubild(page, config.ABDRUCK_KANTE_PX), breite, hoehe)
            werte = np.clip(np.rint(r * 255), 0, 255).astype(np.uint8)
            text = _text_normalisieren(page.get_text())
            out.append({
                "thumb": base64.b64encode(werte.tobytes()).decode("ascii"),
                "text_sha1": (hashlib.sha1(text.encode("utf-8")).hexdigest()
                              if len(text) >= config.ABDRUCK_TEXT_MIN_ZEICHEN
                              else None),
                "text_chars": len(text),
                "blank": bool(werte.std() < _LEER_STREUUNG),
            })
    return out


def _vektor(fp: dict) -> np.ndarray:
    v = np.frombuffer(base64.b64decode(fp["thumb"]), dtype=np.uint8)
    v = v.astype(np.float32)
    v -= v.mean()
    n = np.linalg.norm(v)
    return v / n if n > 0 else v


def _weich(a: np.ndarray) -> np.ndarray:
    """3x3-Mittel, gegen Kompressions- und Rasterrauschen."""
    p = np.pad(a, 1, mode="edge")
    return sum(p[dy:dy + a.shape[0], dx:dx + a.shape[1]]
               for dy in range(3) for dx in range(3)) / 9.0


def bild_abweichung(pdf_a, seite_a: int, pdf_b, seite_b: int) -> float:
    """
    Anteil deutlich abweichender Bildpunkte zweier Seiten (0..1), nach der
    besten Verschiebung um bis zu 4 px. Seitennummern ab 0.
    """
    with fitz.open(pdf_a) as da, fitz.open(pdf_b) as db:
        a = _graubild(da[seite_a], config.ABDRUCK_FEIN_KANTE_PX)
        b = _graubild(db[seite_b], config.ABDRUCK_FEIN_KANTE_PX)
    h, w = min(a.shape[0], b.shape[0]), min(a.shape[1], b.shape[1])
    a, b = _weich(a[:h, :w]), _weich(b[:h, :w])
    s = _MAX_VERSCHIEBUNG
    beste = 1.0
    for dy in range(-s, s + 1):
        for dx in range(-s, s + 1):
            A = a[max(0, dy):h + min(0, dy), max(0, dx):w + min(0, dx)]
            B = b[max(0, -dy):h + min(0, -dy), max(0, -dx):w + min(0, -dx)]
            beste = min(beste, float((np.abs(A - B) > _PIXEL_SCHWELLE).mean()))
            if beste == 0.0:
                return 0.0
    return beste


@dataclass
class Befund:
    relation: str            # GLEICHER_INHALT | ANDERE_FASSUNG
    evidence: str            # fuer Log und Artefakt


def vergleiche(fp_a: List[dict], fp_b: List[dict],
               pdf_a=None, pdf_b=None) -> Optional[Befund]:
    """
    Sind zwei Dokumente inhaltlich dasselbe? None, wenn nicht.

    pdf_a / pdf_b werden nur fuer Seiten ohne Text auf einer Seite gebraucht
    (Feinvergleich). Fehlen sie, entscheidet dort der Grobabdruck allein,
    und das steht im Befund.
    """
    if not fp_a or len(fp_a) != len(fp_b):
        return None

    bildseiten = []
    belegt = 0
    for i, (x, y) in enumerate(zip(fp_a, fp_b)):
        if x.get("blank") and y.get("blank"):
            continue
        if x.get("blank") != y.get("blank"):
            return None
        if float(_vektor(x) @ _vektor(y)) < config.ABDRUCK_MIN_KORRELATION:
            return None
        if x.get("text_sha1") and y.get("text_sha1"):
            if x["text_sha1"] != y["text_sha1"]:
                return None
            belegt += 1
        else:
            bildseiten.append(i)

    if belegt == 0 and not bildseiten:
        return None                     # nur leere Seiten
    n = len(fp_a)
    if not bildseiten:
        return Befund(GLEICHER_INHALT,
                      f"{belegt} von {n} Seiten mit gleichem Text")

    pdfs_da = (pdf_a is not None and pdf_b is not None
               and Path(pdf_a).exists() and Path(pdf_b).exists())
    if not pdfs_da:
        return Befund(ANDERE_FASSUNG,
                      f"{belegt} von {n} Seiten mit gleichem Text, "
                      f"{len(bildseiten)} nur im Grobabdruck aehnlich "
                      f"(PDF fuer den Feinvergleich fehlt)")

    abw = []
    for i in bildseiten:
        d = bild_abweichung(pdf_a, i, pdf_b, i)
        if d > config.ABDRUCK_MAX_ABWEICHUNG_SEITE:
            return None
        abw.append(d)
    if float(np.median(abw)) > config.ABDRUCK_MAX_ABWEICHUNG_MEDIAN:
        return None
    return Befund(ANDERE_FASSUNG,
                  f"{belegt} von {n} Seiten mit gleichem Text, "
                  f"{len(bildseiten)} im Bild gleich (hoechste Abweichung "
                  f"{max(abw):.2%})")


def teilueberschneidung(fp_a: List[dict], fp_b: List[dict]) -> int:
    """
    Seiten von A, deren Text auch in B steht - fuer die Meldung "Seiten aus
    X stecken in Y" (Sammel-PDF, Auszug). Nur Textseiten; zaehlt 0, wenn
    die Schwellen TEILDUBLETTE_* nicht erreicht sind.
    """
    ta = [p["text_sha1"] for p in fp_a if p.get("text_sha1")]
    tb = {p["text_sha1"] for p in fp_b if p.get("text_sha1")}
    gemeinsam = sum(1 for t in ta if t in tb)
    kleiner = min(len(fp_a), len(fp_b))
    if (gemeinsam < config.TEILDUBLETTE_MIN_SEITEN or not kleiner
            or gemeinsam / kleiner < config.TEILDUBLETTE_MIN_ANTEIL):
        return 0
    return gemeinsam


@dataclass
class Eintrag:
    """Ein Dokument fuer den Abgleich: neu im Lauf oder aus dem Bestand."""
    sha256: str
    filename: str
    fingerprints: List[dict]
    pdf: Optional[Path] = None


def suche_vorlage(neu: Eintrag, kandidaten: Iterable[Eintrag]):
    """
    Erster Kandidat, der inhaltlich dasselbe Dokument ist, mit Befund.
    'gleicher_inhalt' schlaegt 'andere_fassung': ein sicherer Treffer
    weiter hinten wird einem vermuteten vorne vorgezogen.

    Rueckgabe: (Eintrag, Befund) oder (None, None).
    """
    vermutet = (None, None)
    for k in kandidaten:
        if k.sha256 == neu.sha256 or len(k.fingerprints) != len(neu.fingerprints):
            continue
        b = vergleiche(neu.fingerprints, k.fingerprints, neu.pdf, k.pdf)
        if b is None:
            continue
        if b.relation == GLEICHER_INHALT:
            return k, b
        if vermutet[0] is None:
            vermutet = (k, b)
    return vermutet
