"""
Stellschrauben der Extraktion.

Nur Werte, die den kostenpflichtigen Teil betreffen. Alles, was erst beim
Import in die Datenbank entschieden wird (Review-Schwellen, Fuzzy-Matching),
liegt auf der Importseite im PDF-Abschnitt von core/config.py.

Alle Schwellenwerte hier sind begruendete Startwerte, keine Messergebnisse,
und muessen an echten Dokumenten kalibriert werden. Anbieter-/Modellwahl
liegt dagegen NICHT als Konstante hier, sondern in der Settings-Klasse
unten - siehe deren Docstring.

Der API-Schluessel steht NICHT in einer Konstante, sondern in core/.env,
extract/.env oder der Umgebung - er gehoert nicht in eine Datei, die in
die Versionsverwaltung geht.
"""

import os
from pathlib import Path

from pydantic_settings import BaseSettings, SettingsConfigDict

from assay.core.config import settings as core_settings

_PDFEXTRACT_DIR = Path(__file__).resolve().parent
_CORE_ENV = _PDFEXTRACT_DIR.parent / "core" / ".env"
_PDFEXTRACT_ENV = _PDFEXTRACT_DIR / ".env"


# --------------------------------------------------------------------
# Zugangsdaten aus core/.env und extract/.env
# --------------------------------------------------------------------

def _load_env(path):
    """
    Laedt eine .env-Datei in die Prozessumgebung, falls vorhanden.

    Bewusst eigene Dateien statt core/config.py's pydantic-settings:

      1. core/config.py liest core/.env mit extra="forbid". Ein
         zusaetzlicher Schluessel dort laesst jeden Einstiegspunkt mit
         einem ValidationError abbrechen - ein API-Schluessel gehoert
         also nicht in core/.env selbst.
      2. pydantic-settings exportiert nichts in os.environ - der Wert
         waere fuer die Modell-SDKs (google-genai, openai, ollama), die
         direkt aus os.environ lesen, unsichtbar.

    Bereits gesetzte Umgebungsvariablen gewinnen - eine Variable, die im
    Fenster gesetzt wurde, soll jede Datei uebersteuern. Zeilenformat:
    NAME=wert, '#' leitet einen Kommentar ein.
    """
    path = Path(path)
    if not path.exists():
        return {}

    geladen = {}
    for zeile in path.read_text(encoding="utf-8").splitlines():
        zeile = zeile.strip()
        if not zeile or zeile.startswith("#") or "=" not in zeile:
            continue

        name, _, wert = zeile.partition("=")
        name = name.strip()
        wert = wert.strip().strip('"').strip("'")
        if not name or name in os.environ:
            continue

        os.environ[name] = wert
        geladen[name] = wert

    return geladen


# Reihenfolge ist die PRIORITAET, nicht die Lesereihenfolge: extract/.env
# zuerst, damit sein Wert im "bereits gesetzt"-Vorrang oben gewinnt, dann
# core/.env (dieselben Zugangsdaten wie der Rest der Pipeline - core/.env
# ist die ordneruebergreifende Basis, siehe core/config.py).
ENV_LOADED = {}
for _pfad in (_PDFEXTRACT_ENV, _CORE_ENV):
    ENV_LOADED.update(_load_env(_pfad))


# --------------------------------------------------------------------
# Anbieter- und Modellwahl - geteilte Settings-Klasse
# --------------------------------------------------------------------

class Settings(BaseSettings):
    """
    pdfextract-EIGENE Kalibrierung - kein geteilter Wert.

    BACKEND/GEMINI_MODEL/OPENAI_MODEL/OLLAMA_MODEL/Embedding-Modelle stehen
    NICHT mehr hier: seit 2026-08-26 direkter Import von
    assay.core.config.settings (core_settings oben), wie in
    analysis/config.py. Zuvor deklarierte dieses Modul dieselben Felder
    nochmal, nur um core/.env darueber zu lesen und optional per
    extract/.env zu ueberschreiben - das erzeugte wiederholt die Frage, wo
    ein Modell nun eigentlich "definiert" sei. Preis der Vereinfachung:
    extract/.env kann BACKEND/Modellwahl nicht mehr NUR fuer pdfextract
    ueberschreiben, core/.env ist jetzt die einzige Stelle dafuer.

    Anthropic/Claude als Anbieter war vom 2026-08-26 bis 2026-12-10
    entfallen und ist seitdem wieder da (llm_backend.ClaudeBackend), mit
    denselben Feldern wie analysis/skills/claude_skill.py
    (ANTHROPIC_API_KEY, CLAUDE_MODEL, CLAUDE_MODEL_ADVANCED in core/.env).
    """

    effort_extract: str = "high"
    # Eigener Denkaufwand fuer den TEXTPFAD - siehe EFFORT_EXTRACT_TEXT
    # weiter unten fuer die Messung, die den getrennten Wert begruendet.
    effort_extract_text: str = "medium"
    ocr_backend: str = "vision"

    model_config = SettingsConfigDict(
        env_file=_PDFEXTRACT_ENV,
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()


# --------------------------------------------------------------------
# Ablage der Artefakte
# --------------------------------------------------------------------
# Ein JSON je PDF, benannt nach dem sha256 der Quelldatei. Diese Dateien
# sind das Ergebnis, fuer das bezahlt wurde und ueberleben jeden Datenbank-
# Neuaufbau - liegen aber unter data/ (gitignoriert), nicht im Programm
# selbst: bei vielen Bauprojekten waechst die Menge unbegrenzt, und eine
# Versionierung im Repo wuerde mit der Zeit immer groesser. Idempotenz
# kommt vom sha256-Dateinamen (siehe pipeline.py), nicht von Git.
# config.py liegt unter src/assay/pdfextract/ — drei Ebenen hoch zum
# Repo-Root, analog zu core/config.py._REPO_ROOT.
OUTPUT_DIR = Path(__file__).resolve().parent.parent.parent.parent / "data" / "pdf" / "output"

# 1.1: Dokumenttyp 'abnahme' ergaenzt (Literal in schema.py, Seed in
#      setup/db/init_db.py).
# 1.2: source.requests_total / requests_failed. Ohne sie laesst sich ein
#      vollstaendig extrahiertes Dokument nicht von einem unterscheiden,
#      dessen Seitenpakete teilweise an einer Ratenbegrenzung scheiterten.
# Beide Seiten sind angepasst; da noch keine Artefakte existierten, war
# kein --force noetig.
# 1.3: dimensions (laenge/breite/hoehe/dicke in mm) je Position. Bei
#      Stuecklisten ist qty eine Stueckzahl - ohne die Masse laesst sich
#      daraus keine Flaeche gewinnen.
# 1.7: leistungsart ERSETZT durch materialfluss (konsum | entsorgung |
#      neutral | unbekannt). Grund: leistungsart beschrieb, WIE die
#      Leistung formuliert ist ("Liefern und Montieren"), gebraucht
#      wird aber, WAS mit dem Material geschieht. Ausgewertet wurde
#      ohnehin nur der Wert "leistung"; die Unterscheidung produkt /
#      gemischt las niemand.
#      Die Einordnung wandert damit aus der Klassifizierung in die
#      Extraktion - dorthin, wo Dokumenttyp, Gewerk und Ueberschrift
#      noch sichtbar sind. Die Klassifizierung sieht nur Kurztext,
#      200 Zeichen Langtext und Menge; eine Abbruchposition unter der
#      Ueberschrift "Rueckbau" ist dort nicht mehr als solche zu
#      erkennen. Spart zugleich rund 197 Modellaufrufe je
#      Klassifizierungslauf (changes.log [1.23]).
#      ERFORDERT --force: die Artefakte in pdfextract/output/ tragen
#      1.6 und werden vom Import uebersprungen.
# 1.4: positionsart und leistungsart je Position.
#      positionsart trennt Grund- von Alternativ- und Bedarfspositionen. Eine
#      Alternativposition beschreibt dieselbe Leistung wie ihre Grundposition
#      in anderer Ausfuehrung; wer beide als verbaut zaehlt, verdoppelt - die
#      gleiche Fehlerklasse wie kumulative Abschlagsrechnungen (Regel 4).
#      leistungsart trennt Bauprodukte von reinen Dienstleistungen (Planung,
#      Stundenlohn, Baustelleneinrichtung). Bewusst als KLASSIFIKATION und
#      nicht als Filter im Prompt: extract/ kostet Geld und laeuft einmal,
#      setup/ ist kostenlos und wiederholbar. Ein Filter hier waere im
#      bezahlten Artefakt unwiderruflich und liesse sich nicht mehr belegen
#      (Regel 3). Ausgefiltert wird deshalb erst beim Import.
# Da pdfextract/output/ noch leer ist, war fuer 1.4 kein --force noetig.
#
# 1.5  bezugs_oz + bezugs_beleg je Position (changes.log [18]).
#      Anlass: der Zuschlag "Mehr-/Minderpreis Passelement, 38 St" gehoert zur
#      Glaswand "500 m2" und ist in deren Menge enthalten. Ohne den Bezug
#      laesst er sich weder zaehlen noch anhaengen - am Bestand trugen nur
#      7 von 51 Zuschlaegen einen erkennbaren Bezug, weil der Prompt ihn nie
#      abfragte (changes.log [17]).
#
#      bezugs_oz ist bewusst OPTIONAL geblieben, obwohl es fuer jede Position
#      mit positionsart != grund gefragt wird. Ein Pflichtfeld erzwaenge eine
#      Antwort auch dort, wo das Dokument nichts hergibt - und provozierte
#      damit genau die erfundenen Bezuege, die es verhindern soll. Ein
#      falscher Bezug ordnet eine Menge dem falschen Bauteil zu und ist
#      schaedlicher als gar keiner.
#
#      bezugs_beleg traegt das woertliche Zitat, aus dem der Bezug stammt.
#      Es ist der Pruefstein: setup/ sucht den Wortlaut im Dokument wieder
#      und verwirft den Bezug, wenn er sich dort nicht findet. Das Modell
#      schlaegt vor, die Pruefung ist deterministisch und kostenlos (Regel 6).
#
#      1.5 erfordert --force: die Artefakte in pdfextract/output/ tragen 1.4.
#
# 1.6  zirkularitaet: Liste von Aussagen zur Kreislauffaehigkeit, auf
#      DOKUMENTEBENE statt an einer Position (changes.log [20]).
#      Anlass: das Datenblatt "bo_db_nortec_sonic" nennt auf Seite 2
#      "Zirkularitaet: Grossteil der Komponenten wiederverwendbar/
#      aufbereitbar" - und die Seite wurde verworfen, weil sie keine Menge
#      traegt. Am Bestand gemessen betraf das 63 von 209 verworfenen Seiten
#      aus 48 Dokumenten: drei Viertel aller Seiten mit
#      Zirkularitaetsaussagen gingen verloren, in einem Vorhaben, dessen
#      Zweck die Zirkularitaetsbewertung ist.
#
#      Getrennt von ExtractedPosition, weil diese Angaben ein Produkt oder
#      eine Produktreihe beschreiben und keine Menge. Sie an eine Position
#      zu haengen erzwaenge eine Position, die es nicht gibt.
#
#      Das Feld 'einschraenkung' ist kein Beiwerk: "Cradle to Cradle auf
#      Anfrage" ist keine Zertifizierung, sondern ein Angebot. Ohne den
#      Vorbehalt liest sich beides gleich - dieselbe Fehlerklasse wie eine
#      Bedarfsposition, die als verbaut gezaehlt wird.
#
#      Das Modell liefert den BELEG, nicht die NOTE. Die Zieltabellen
#      (cpxreusability, cpxdeconstructability, cpxseparability,
#      cpxrecyclability, cpxpreuse) tragen Zahlen zwischen 0.0 und 1.0; aus
#      Verkaufsprosa eine solche Stufe abzuleiten waere eine Erfindung
#      (Regel 1). Die Einstufung nimmt ein Mensch vor.
#
# 1.8  product_name/manufacturer/dimensions (ExtractedPosition) entfallen,
#      ersetzt durch attributes: List[RawAttribute] ({key, value, numeric,
#      unit}) - dieselbe offene Form, mit der AttributeAgent (analysis/
#      agents/attribute_agent.py) fuer alle anderen Quellen (GAEB, ...)
#      bereits arbeitet. Anlass: fabrikat/hersteller/laenge/breite/hoehe/
#      dicke wurden bis dahin zweimal extrahiert - einmal hier in festen
#      Feldern, ein zweites Mal von AttributeAgent aus demselben Text per
#      eigenem LLM-Call. Beide Extraktionen liefen ausserdem auf einen
#      Datenbank-Endpunkt zu, der sie nie weiterverwendet hat: item hatte
#      nie eigene model/manufacturer/*_mm-Spalten.
#
# 1.9  zirkularitaet (Liste auf Dokumentebene, seit 1.6) entfaellt.
#      Aussagen zur Kreislauffaehigkeit werden jetzt wie jedes andere
#      Attribut behandelt: als Eintrag in ExtractedPosition.attributes,
#      mit der Kategorie (wiederverwendung, demontierbarkeit, ...) als
#      key. Die 1.6-Begruendung (Dokumentebene statt Position, weil eine
#      Aussage oft keine zugehoerige Menge hat) bleibt fachlich richtig -
#      an eine Position gehaengt ist sie trotzdem nuetzlicher als komplett
#      unverknuepft: item hatte nie eine Verbindung zu
#      zirkularitaets_aussage.bezug (freier Produktname-String, kein Fund
#      im Katalog), und keine Stelle im Code hat die Tabelle je gelesen.
#      Damit entfaellt auch die Wortlaut-Pruefung gegen den Seitentext
#      (bisher pipeline.py:_wortlaut_pruefen) - Attribute werden generell
#      nicht gegengeprueft, das gilt jetzt auch fuer Zirkularitaetsangaben.
#
# 2.0  ExtractedPosition-Feldnamen an die Postgres-Begriffe angeglichen:
#      source_kind -> capturemode, page_no -> page, positionsart ->
#      itemtype, materialfluss -> consum. Werte unveraendert (stimmten
#      schon vorher 1:1 mit den Katalog-Codes ueberein, ITEMTYPE_IDS/
#      CONSUM_IDS in core/db/pdf_schema.py) - reine Umbenennung, kein
#      inhaltlicher Umbau. Anlass: die Artefakt-Seite war seit den
#      DB-seitigen Umbenennungen vom 2026-08-25 zunehmend die einzige
#      Stelle, die noch die alten Begriffe trug.
#
# 2.1  ExtractedPosition.consum -> matflow (Katalog-Tabelle consum wurde
#      ebenfalls in matflow umbenannt, core/db/models/matflow.py - dabei
#      kam die bislang fehlende code-Spalte dazu, analog itemtype/
#      capturemode: MATFLOW_IDS ist seitdem ueber den kleingeschriebenen
#      Code indiziert statt ueber den grossgeschriebenen Klartextnamen).
#      Werte unveraendert.
#
# 2.2  ExtractedPosition.bezugs_oz -> related_refno, bezugs_beleg ->
#      related_refno_evidence (gleicher Anlass wie 2.0: an die Postgres-
#      Spalte extraction.related_refno/item.related_refno angeglichen, die
#      bezugs_oz seit jeher aufnimmt, siehe dbimport/services/pdf/
#      import_extraction.py:bezug_pruefen()). bezugs_beleg hatte dort nie
#      eine eigene Spalte - related_refno_evidence ist ein neuer, rein
#      englischer Name, kein Angleich an einen bestehenden Begriff.
#      PageRouting.page_no -> page (gleiche Angleichung wie 2.0 fuer
#      ExtractedPosition.page, war dabei uebersehen worden - PageRouting
#      wird nicht importiert, betrifft also nur die Artefakt-Datei selbst).
#      Werte unveraendert.
#
# 2.3  ExtractedPosition.heading/subheading neu (je Position, analog zu
#      GAEB parse_gaeb.py: Ebene 0 -> heading/Gewerk, Ebene 1+ ->
#      subheading/Untergewerk, mit " / " verkettet). Anlass: item.heading_id
#      zeigte fuer PDF-Quellen bislang praktisch immer auf denselben
#      generischen Platzhalter "PDF-Import" (dbimport/services/pdf/
#      resolve.py: winner_file.trade or trade_default, Parameter seit
#      2026-08-26 entfernt - heading_id bleibt jetzt NULL statt Platzhalter,
#      siehe resolve_project()-Docstring) - file.trade blieb
#      in 121 von 122 geprueften Dokumenten leer, weil die guenstige
#      Regex-Klassifikation gar kein Gewerk ermittelt und die
#      LLM-Zweitmeinung nur bei confidence<0.6 anspringt. Ursache war ein
#      strukturelles Fehlen von Rohmaterial: der Prompt wies Kapitel-/
#      Loskopfzeilen bislang als Rauschen ab (keine eigene Menge), ohne
#      ihren Text irgendwo festzuhalten.
#      Gilt NUR innerhalb des uebergebenen Seitenausschnitts (PAGES_PER_
#      REQUEST) - eine Ueberschrift auf einer frueheren Seite eines
#      anderen Requests desselben Dokuments wird nicht rueckwirkend
#      uebernommen. Dieselbe Grenze wie bei related_refno (auch dort gilt
#      nur der aktuelle Ausschnitt) - kein neuer Kompromiss, sondern
#      dieselbe bereits akzeptierte Einschraenkung auf ein weiteres Feld
#      angewendet.
#      ERFORDERT --force: die Artefakte in data/pdf/output/ tragen 2.2.
#
# 2.4  ExtractedPosition.kg/obd1 neu (je Position). Uebernehmen ab jetzt,
#      was bisher AUSSCHLIESSLICH ClassifierAgent.Runde 1 (pf_kg/pf_obd1,
#      analysis/agents/classifier_agent.py) per separatem, immer
#      unbedingt gestelltem Modellaufruf erfragt hat - anders als
#      itemtype/matflow (Schema 1.4/1.7), die diesen Weg schon lange
#      gehen. Gleicher Anlass wie dort: die Extraktion sieht Dokumenttyp,
#      Gewerk und (seit 2.3) heading/subheading, Runde 1 sieht nur
#      Kurztext + 200 Zeichen Langtext + Menge - fuer eine Bauteil-
#      Klassifikation (DIN276) und eine Materialkategorie (OBD1) ist das
#      ein echter Kontextverlust, kein reiner Kostenpunkt.
#      Runde 1 wird NICHT geloescht (Regel: konsequent bei allen vier
#      Feldern, aber ohne den Fallback fuer GAEB-Items zu verlieren, die
#      keine pdfextract-Stufe durchlaufen) - sie fragt weiterhin nach,
#      wenn kg/obd1 fehlen (GAEB) oder "unbekannt" liefern (dieselbe
#      Luecken-Philosophie wie bei itemtype, nicht wie bei matflow, wo
#      "unbekannt" abschliessend ist - bei kg/obd1 ist unklar genug, ob
#      Runde 1 mit anderem Kontext doch noch etwas findet, dass die
#      guenstigere Variante "nochmal fragen" vertretbar bleibt).
#      ERFORDERT --force: die Artefakte in data/pdf/output/ trugen 2.3 und
#      damit kein kg/obd1 - dbimport prueft schema_version auf EXAKTE
#      Gleichheit (import_extraction.py), ein blosses Fehlen der beiden
#      neuen Felder haette sie sonst komplett uebersprungen. Statt einer
#      teuren Neuextraktion mechanisch auf 2.4 migriert (analog 1.7->2.2,
#      2.2->2.3 in dieser Historie): kg="unbekannt"/obd1="unbekannt" fuer
#      jede bestehende Position ergaenzt - dieselbe Luecke, die Runde 1
#      fuer diese Items ohnehin weiter fuellen muss.
#
# 2.5  ExtractedPosition.kg (Einzelwert) -> kg_ranking (Liste, bis zu drei
#      Kostengruppen, wahrscheinlichste zuerst). Anlass: eine falsche
#      Top-1-Kostengruppe verschliesst ClassifierAgent.Runde 2 komplett
#      den Zugang zur richtigen Produktfamilie, weil der Produktfamilien-
#      Pool direkt an der Kostengruppe haengt (CatalogSkill.
#      load_productfamily_map()) - beobachtet an einer Wandbekleidungs-
#      Position, die faelschlich als Aussenwand (330) statt Innenwand
#      (340) eingeordnet wurde und dadurch nie eine passende
#      Produktfamilie sehen konnte. Eine Rangliste faengt das ab, wenn
#      die zweitbeste Vermutung stimmt. obd1 bleibt bewusst ein
#      Einzelwert (bereits ein einigermassen zuverlaessiger Filter, siehe
#      AMBIGUOUS_OBD1_NAMES fuer den Umgang mit den unscharfen
#      Kategorien) - fuer kg gibt es keinen aehnlichen Fallback.
#      Klassifikations-Nebenwirkung: ClassifierAgent.KG_TOP_N sank
#      passend von 4 auf 3, damit Runde 1 und pdfextract dieselbe
#      Granularitaet anbieten.
#      ERFORDERT --force: die Artefakte in data/pdf/output/ tragen 2.4 mit
#      dem alten Einzelwert-Feld "kg" - mechanisch auf 2.5 migriert
#      (analog 1.7->2.2->2.3->2.4 in dieser Historie): kg="X" wird zu
#      kg_ranking=["X"] (bzw. kg_ranking=[] bei kg="unbekannt"), das
#      Feld "kg" entfaellt aus dem JSON.
#
# 2.6  ExtractedPosition.obd1 (Einzelwert) -> obd1_ranking (Liste, bis zu
#      drei Materialkategorien, wahrscheinlichste zuerst). Zieht fuer das
#      Material nach, was 2.5 fuer die Kostengruppe getan hat - die dort
#      notierte Begruendung, obd1 sei "bereits ein einigermassen
#      zuverlaessiger Filter", gilt nur fuer die trennscharfen Kategorien.
#      Fuer die drei Sammelbecken "Komposite"/"Sonstige"/"End of Life"
#      liefert CatalogSkill.get_obd1_filter_id() bewusst None: der
#      Materialfilter auf den Produktpool faellt dann KOMPLETT weg, statt
#      ueber eine nicht trennscharfe Kategorie falsch auszuschliessen. Ein
#      Einzelwert hat dort keinen Ausweg, eine Rangliste schon - steht auf
#      Platz 2 eine trennscharfe Kategorie, bleibt der Filter erhalten.
#      Genau dieselbe Rettung wie bei kg_ranking in 2.5, nur greift sie
#      hier nicht bei einer falschen, sondern bei einer unscharfen Wahl.
#      "unbekannt" entfaellt aus der Werteliste: leere Liste ist die
#      Luecke, wie bei kg_ranking.
#      ERFORDERT --force: die Artefakte in data/pdf/output/ tragen bereits
#      das Feld obd1_ranking, aber durchgehend LEER - sie stammen vom
#      2026-08-20, also aus der Zeit vor 2.4, und wurden nur mechanisch
#      umbenannt. Es gibt dort keine kg/obd1-Daten, die sich migrieren
#      liessen; die Felder fuellt erst ein bezahlter Neulauf.
#      NACHGEZOGEN in ab6b384 ("Schema 2.6: Ranglisten statt Einzelwerte
#      fuer Kostengruppe und OBD1"), ohne erneute Extraktion und ohne
#      Schema-Bump - die Rangliste stand seit 2.6 schon im Artefakt,
#      importiert wurde nur Platz 1. Seitdem:
#        - Extraction.obdlevel1_ranking und Classification.
#          obdlevel1_ranking als ARRAY-Spalten, analog din276_ranking
#        - dbimport speichert die volle Liste und traegt sie mit derselben
#          Luecken-Logik wie din276_ranking weiter (resolve.py)
#        - ClassifierAgent._round1() liest die Rangliste aus der DB
#        - der eigentliche Gewinn: der Materialfilter laeuft ueber die
#          ganze Rangliste statt nur ueber Platz 1 (classifier_agent.py,
#          catalog.get_obd1_filter_id() je Eintrag). Ist Platz 1 eines der
#          Sammelbecken Komposite/Sonstige/End of Life, faellt der Filter
#          dadurch nicht mehr komplett weg.
# 2.7  Dokumentdatum fuer JEDES Dokument (F-71). Bis dahin setzte nur die
#      LLM-Klassifikation doc_date - 18 von 153 Dokumenten; die Regel-
#      Klassifikation suchte keines. Jetzt document_date.py in der Triage,
#      die Pipeline waehlt zwischen Regel und Modell (choose_date), und
#      DocumentArtifact.doc_date_source nennt die Quelle (dokumentdatum |
#      planindex | modell | dateiname | druckdatum). Rein additiv; die
#      2.6-Artefakte hebt backfill_document_date.py ohne Neulauf an.
# 2.8  Dublettenerkennung nach Inhalt (F-77): page_fingerprints je Seite und
#      duplicate_of (sha256, filename, relation, evidence). Rein additiv;
#      die 2.7-Artefakte hebt backfill_fingerprints.py ohne Neulauf an.
SCHEMA_VERSION = "2.8"


# --------------------------------------------------------------------
# Anbieter und Modelle
# --------------------------------------------------------------------
# 'gemini'    - Google Gemini, Schluessel in GOOGLE_API_KEY oder
#               GEMINI_API_KEY, Paket google-genai (Default)
# 'openai'    - OpenAI, Schluessel in OPENAI_API_KEY, Paket openai
# 'ollama'    - lokales Modell ueber einen laufenden Ollama-Server
#               (kein Schluessel), Paket ollama
# 'claude'    - Claude API, Schluessel in ANTHROPIC_API_KEY (oder Anmeldung
#               ueber `ant auth login`), Paket anthropic (seit 2026-12-10)
# Die Uebersetzung in die jeweilige API steht in llm_backend.py. Das
# Artefakt haelt in source.model fest, welches Modell tatsaechlich gelaufen
# ist - ein Wechsel bleibt damit nachtraeglich erkennbar.
#
# LLM_PROVIDER/MODEL_EXTRACT/MODEL_CLASSIFY kommen seit 2026-08-26 direkt aus
# core_settings (assay.core.config.settings) statt aus einer eigenen,
# hier redeklarierten Settings-Klasse - siehe deren Docstring oben. Bis dahin
# stand hier fest "gemini-3.5-flash-lite", eine fuer DIESE Stufe gemessene,
# aber von analysis/GEMINI_MODEL unabhaengige Wahl:
#
#   Am gesamten Bestand gegenuebergestellt:
#       gemini-3.6-flash        54 s je Request, 137 Ausgabe-Token/s,
#                               ~11 h Hochrechnung, ~12 Requests
#                               Tageskontingent im freien Zugang
#       gemini-3.5-flash-lite   19 s je Request, 297 Ausgabe-Token/s,
#                               49 min gemessen, >153 Requests
#   Der Faktor liegt bei rund drei, und das Tageskontingent von etwa 12
#   Requests macht 3.6-flash im freien Zugang ohnehin unbrauchbar: der
#   Bestand braucht 175. gemini-3.1-pro-preview waere fachlich die bessere
#   Wahl, ist im kostenlosen Kontingent aber nicht freigeschaltet (HTTP
#   429, "limit: 0").
#
# MODEL_EXTRACT verwendet seit 2026-08-26 gemini_model_advanced statt
# gemini_model, mit core/.env darauf auf gemini-3.5-flash-lite gesetzt -
# genau die historisch gemessene Wahl von oben, nur jetzt ueber die
# "Advanced"-Stufe statt ueber einen pdfextract-eigenen Override erreicht.
#
# Anlass ist ein MESSBEFUND, kein Vermuten (Regel 7): derselbe Testlauf
# ("Gastro teil 1.2.pdf") lieferte mit dem geteilten guenstigen Default
# gemini-2.5-flash-lite auf Seite 2 bei ALLEN neun Mengenpositionen einen
# einheitlichen Faktor von rund 2,44 gegenueber dem mit gemini-3.5-
# flash-lite erzeugten (und als richtig bestaetigten) Original - kein
# Rauschen, sondern ein systematischer Fehler. gemini-2.5-flash-lite
# unterstuetzt zudem kein thinking_config (siehe llm_backend.
# GeminiBackend.run(): faengt den 400-Fehler ab und wiederholt OHNE
# effort) - EFFORT_EXTRACT="high" griff dort faktisch nie, waehrend die
# Referenzdatei 6.794 Denk-Token auf genau diese Seite verwendet hat.
#
# classify bleibt bewusst auf gemini_model (guenstig): eine reine
# Zuordnungsaufgabe ohne das gemessene Mengenrisiko der Extraktion.
LLM_PROVIDER = core_settings.backend

_MODELS_BY_PROVIDER = {
    "gemini": {
        "extract": core_settings.gemini_model_advanced,
        "classify": core_settings.gemini_model,
        "compare": core_settings.gemini_model_compare,
    },
    "openai": {
        "extract": core_settings.openai_model,
        "classify": core_settings.openai_model,
        "compare": core_settings.openai_model_compare,
    },
    "ollama": {
        "extract": core_settings.ollama_model,
        "classify": core_settings.ollama_model,
        "compare": core_settings.ollama_model_compare,
    },
    # Wie bei Gemini: Extraktion auf der "Advanced"-Stufe, Zuordnung auf
    # der guenstigen. Eine eigene Vergleichsstufe gibt es fuer Claude nicht.
    "claude": {
        "extract": core_settings.claude_model_advanced,
        "classify": core_settings.claude_model,
        "compare": core_settings.claude_model_advanced,
    },
}

# Rueckfall auf gemini, falls BACKEND hier (noch) nicht unterstuetzt wird -
# llm_backend.get_backend() gibt bei einem unbekannten Provider ohnehin eine
# klare Fehlermeldung mit den verfuegbaren Namen, diese Zeile verhindert nur
# einen KeyError schon beim Modul-Import.
_MODEL_SET = _MODELS_BY_PROVIDER.get(LLM_PROVIDER, _MODELS_BY_PROVIDER["gemini"])
MODEL_EXTRACT = _MODEL_SET["extract"]
MODEL_CLASSIFY = _MODEL_SET["classify"]


def _reasoning_model(name: str) -> bool:
    """
    Modelle, bei denen Denk-Token gegen das Ausgabelimit zaehlen.

    Bei OpenAI betrifft das nur die o-/gpt-5-Reihe (reasoning_effort
    steuerbar) - gpt-4o-mini denkt nicht extra und zaehlt hier nicht mit.
    Dieselbe Unterscheidung trifft llm_backend.OpenAIBackend fuer
    reasoning_effort selbst; beide muessen bei einer neuen Modellreihe
    zusammen aktualisiert werden.
    """
    n = name.lower()
    return n.startswith(("o1", "o3", "o4", "gpt-5"))

# effort steuert Denktiefe und Token-Verbrauch. Gleiche Vokabeln bei allen
# Anbietern: bei Gemini thinking_config.thinking_level, bei OpenAI
# reasoning_effort (nur o-/gpt-5-Reihe, siehe _reasoning_model oben), bei
# Ollama think - und nicht von jedem Modell unterstuetzt (siehe
# llm_backend.GeminiBackend.run() fuer den Umgang mit einem Modell, das
# thinking_config ablehnt).
# 'high' ist der Default; bei sauberen Textlayer-Seiten reicht haeufig
# 'medium'. Vor einer Absenkung an eigenen Dokumenten pruefen.
EFFORT_EXTRACT = settings.effort_extract

# Getrennter Wert fuer den TEXTPFAD (build_text_request). EFFORT_EXTRACT
# oben gilt ab jetzt nur noch fuer den VISIONPFAD (build_image_request).
#
# Anlass ist eine MESSUNG vom 2026-09-21, nicht eine Vermutung: vier reine
# Textlayer-LVs (137 bzw. 132 Positionen) wurden je einmal mit 'high' und
# einmal mit 'medium' extrahiert und gegen die haendische Auslese
# (20260813_verification.xlsx, 130 zugeordnete Positionen) gescort:
#
#                     high        medium
#   Menge qty         97.4%       97.4%
#   Einheit qu        99.1%       99.1%
#   itemtype          82.9%       85.4%
#   matflow           96.1%       96.2%
#   GT gefunden         129         130
#   Denk-Token      152.649      73.977
#   Kosten           $0.653      $0.446
#
# 'medium' war in KEINER Disziplin schlechter, bei itemtype und bei den
# gefundenen Positionen sogar besser - bei 32 % geringeren Kosten und halb
# so vielen Denk-Token. Auf sauberem Textlayer liegt der Text dem Modell
# bereits vor; der hohe Denkaufwand zahlt sich dort nicht aus.
#
# 'low' am 2026-12-10 gemessen und verworfen (gemini-3.5-flash-lite, drei
# Textlayer-LVs aus projekt_01, je ein Lauf, data/pdf/_compare_schema_short):
#
#                     medium      low
#   Menge qty        100.0%      95.4%   (5 Fehler, Mengen in die
#   Einheit qu        98.2%      98.2%    Nachbarposition verrutscht, z.B.
#   itemtype          88.6%      80.7%    03.11.01.0070: 76,051 statt
#   matflow           93.0%      91.2%    196,538 m2)
#   Denk-Token       78.033          0
#   Kosten           $0.470     $0.289
#
# Bei 'low' denkt das Modell gar nicht mehr. Verrutschte Mengen
# verfaelschen die Tonnen direkt; 38 % Ersparnis wiegen das nicht auf.
#
# Der VISIONPFAD bleibt bewusst auf 'high' und ist von dieser Messung NICHT
# gedeckt: alle vier Testdokumente waren reiner Textlayer. Die Handschrift
# war der urspruengliche Grund fuer 'high' (siehe MODEL_EXTRACT-Kommentar
# oben zum thinking_config-Befund), und dafuer gibt es keine Gegenmessung.
# Wer den Visionpfad absenken will, misst ihn vorher an handschriftlichen
# Aufmassblaettern - nicht an LVs.
EFFORT_EXTRACT_TEXT = settings.effort_extract_text

# Obergrenze der Ausgabe. Bei Gemini und bei OpenAIs reasoning-Modellen
# zaehlen die Denk-Token gegen dieses Limit, sonst nicht - deshalb dort der
# hoehere Wert. Wird er zu knapp gesetzt, bricht der Aufruf mit MAX_TOKENS
# ab, bevor ueberhaupt JSON entsteht.
#
# 32000 -> 64000 am 2026-08-20: 'Tuerlistenauszug Nassraum' brach im
# Schema-1.7-Lauf genau so ab (zwei Vision-Seiten in EINEM Request, kein
# Artefakt geschrieben, das alte 1.6 blieb liegen). Beim Lauf davor ging
# dasselbe Dokument noch durch - der Denkanteil ist inzwischen auf 72 % der
# Ausgabe gestiegen (754.366 von 1.054.219 Token), damit war das Fenster zu
# klein. Der Wert ist eine OBERGRENZE, keine Vorgabe: er kostet nichts,
# solange er nicht ausgeschoepft wird.
#
# Claude (seit 2026-12-10): die Denk-Token zaehlen ebenfalls gegen
# max_tokens, deshalb derselbe hohe Wert. Das Backend streamt, damit eine
# lange Antwort nicht an der Zeitgrenze des SDK fuer einfache Aufrufe
# scheitert.
MAX_TOKENS_EXTRACT = (
    64000 if LLM_PROVIDER in ("gemini", "claude")
    or (LLM_PROVIDER == "openai" and _reasoning_model(MODEL_EXTRACT))
    else 16000
)
MAX_TOKENS_CLASSIFY = (
    4096 if LLM_PROVIDER in ("gemini", "claude")
    or (LLM_PROVIDER == "openai" and _reasoning_model(MODEL_CLASSIFY))
    else 1024
)

# --------------------------------------------------------------------
# Wiederholung bei Drosselung
# --------------------------------------------------------------------
# Ratenbegrenzungen (HTTP 429) sind im Normalbetrieb zu erwarten, besonders
# im kostenlosen Kontingent. Ohne Wiederholung geht dabei jedes betroffene
# Seitenpaket verloren - und ein Dokument bleibt halb extrahiert zurueck.
#
# Nicht wiederholt wird ein AUFGEBRAUCHTES TAGESKONTINGENT oder ein Modell
# ohne Zugriffsrecht (limit: 0). Beides heilt nicht durch Warten; dort wird
# der gesamte Lauf abgebrochen, statt 156-mal denselben Fehler zu erzeugen.
MAX_RETRIES = 4

# Grundwartezeit in Sekunden, verdoppelt sich je Versuch. Nennt die Antwort
# ein eigenes retryDelay, hat dieses Vorrang.
RETRY_BASE_DELAY = 2.0
RETRY_MAX_DELAY = 60.0


# --------------------------------------------------------------------
# Modellvergleich
# --------------------------------------------------------------------
# Gegenmodell fuer "run_extract.py --vergleich". Dieselben Seiten laufen
# durch beide Modelle, die Positionen werden gegenuebergestellt.
#
# Sinn: bevor ein guenstigeres Modell den ganzen Bestand extrahiert, an
# einer Handvoll handschriftlicher Aufmassblaetter MESSEN, ob es dieselben
# Mengen liest - statt es zu vermuten (Regel 7). Abweichende Mengen sind
# der Befund, auf den es ankommt; abweichende Langtexte sind normal.
#
# Steht auf dem GROESSEREN Modell, seit MODEL_EXTRACT flash-lite ist. Waeren
# beide gleich, maesse --vergleich nicht mehr Qualitaet, sondern nur noch die
# Streuung zwischen zwei Laeufen desselben Modells (changes.log [13.3]) - und
# der offene Punkt bei handschriftlichen Mengen bliebe unpruefbar. Beide
# gleichzusetzen ist weiterhin zulaessig und dann eine Streuungsmessung; das
# ist dann aber eine bewusste Wahl, kein Nebeneffekt.
#
# ACHTUNG Tageskontingent: gemini-3.6-flash war im freien Zugang nach rund
# 12 Requests erschoepft (changes.log [16.15]). Der Vergleich gehoert
# deshalb an eine STICHPROBE, nicht an den Bestand.
#
# Kommt seit 2026-08-26 aus core_settings.<anbieter>_model_compare (core/.env:
# GEMINI_MODEL_COMPARE/...) statt aus einem pdfextract-eigenen Feld - dieselbe
# Vereinfachung wie bei MODEL_EXTRACT/MODEL_CLASSIFY. Der Default dieser
# dritten Stufe entspricht ueberall gemini_model_advanced (kein ungefragter
# Kostensprung); nur core/.env setzt fuer dieses Projekt echt
# gemini-3.6-flash.
MODEL_COMPARE = _MODEL_SET["compare"]

# Ablage der Vergleichsergebnisse. Je Lauf ein Unterordner mit Zeitstempel,
# darin eine JSON je Dokument - geschrieben SOFORT nach jedem Dokument, nicht
# am Ende. Ein Lauf, der am Kontingent abbricht, behaelt so alles bereits
# Gemessene. Diese Dateien sind die Grundlage des haendischen Abgleichs mit
# den Original-PDF.
COMPARE_DIR = Path(__file__).parent / "vergleich_ergebnisse"


# Angenommener Output je Input-Token fuer die Kostenschaetzung im Dry Run.
#
# MESSUNG 1 (2026-08-06, changes.log [12]), 5 Dokumente / 26 Seiten,
# ueberwiegend Vision-Pfad, --vergleich, EFFORT_EXTRACT = "high":
#     gemini-3.6-flash        out/in = 0.90
#     gemini-3.5-flash-lite   out/in = 0.61
#
# MESSUNG 2 (2026-08-12, changes.log [16]), erster artefaktschreibender
# Lauf, 3 Dokumente / 17 Seiten, gemini-3.5-flash-lite:
#     LV, 15 Textseiten,  23 Positionen   in 37.698 / out 33.041 -> 0.88
#     Scan, 1 Visionseite, 3 Positionen   in  3.082 / out  4.204 -> 1.36
#     Aufmass, 1 Textseite, 28 Positionen in  2.563 / out  9.378 -> 3.66
#     ueber alle drei zusammen                                   -> 1.08
#
# Der entscheidende Befund: EIN Verhaeltnis kann es nicht geben. Der Input
# waechst mit der Seitenzahl, der Output mit der Zahl der POSITIONEN - und
# die ist vor dem Lauf unbekannt. Eine kurze, dicht gefuellte Aufmasstabelle
# erzeugt viermal so viel Output je Input wie ein langes LV mit viel
# Fliesstext. Der frueher hier stehende Einzelwert 0.90 wies fuer genau
# dieses Aufmass ein Viertel der tatsaechlichen Ausgabemenge aus.
#
# Deshalb steht hier jetzt ein Erwartungswert UND eine gemessene Spanne, und
# der Dry Run weist beides aus. Eine Schaetzung, die eine Genauigkeit
# vorgibt, die sie nicht hat, ist schlechter als eine ehrliche Spanne
# (Regel 7).
#
# 1.10 -> 0.55 am 2026-09-21. Der alte Wert stammte aus Laeufen mit
# EFFORT_EXTRACT="high" auf BEIDEN Pfaden. Seit dem Effort-Split (siehe
# EFFORT_EXTRACT_TEXT oben) laeuft der Textpfad auf 'medium' und denkt nur
# noch halb so viel - und die Denk-Token sind Ausgabe. Gemessen an ganzen
# Laeufen:
#
#   Altbestand, high, alter Prompt     out/in = 0.882
#   4 LVs, high, neuer Prompt          out/in = 0.722
#   4 LVs, medium, neuer Prompt        out/in = 0.455
#   Volllauf 156 Dokumente, Split      out/in = 0.566   <- massgeblich
#
# Der Volllauf ist die belastbarste Zahl: 148 Artefakte ueber alle
# Dokumenttypen und beide Pfade, nicht vier handverlesene LVs. Mit 1.10
# schaetzte der Dry Run 5.41 $ fuer einen Lauf, der 2.97 $ gekostet hat -
# eine Schaetzung, die um 80 % daneben liegt, laesst Leute einen Lauf
# unterlassen, den sie sich leisten koennen.
#
# Nachziehen, sobald sich EFFORT_EXTRACT_TEXT aendert: der Wert haengt
# direkt am Denkaufwand, nicht am Modell.
#
# Seit 2026-09-23 nach PFAD getrennt: der Textpfad denkt auf 'medium', der
# Visionpfad auf 'high' (siehe EFFORT_EXTRACT_TEXT), und Denk-Token sind
# Ausgabe. Gemessen an zwei Projekten, je Pfad:
#
#                       Dokumente   Input        out/in
#   projekt_01 Text        75       1.161.405     0.413
#   projekt_01 Vision      55         719.455     0.696
#   projekt_02 Text         1          23.314     1.978
#   projekt_02 Vision       4          61.092     0.882
#
# Der Visionpfad liegt stabil zwischen 0.70 und 0.88, ueber 59 Dokumente
# aus zwei Quellen - daher 0.75. Der Textpfad streut dagegen extrem, und
# zwar NICHT wegen des Pfads: die 1.978 stammen von einem einzigen
# Dokument (1.02.pdf, 95 Positionen auf 5 Seiten). Der Treiber ist die
# POSITIONSDICHTE, nicht der Pfad - genau der Befund, der weiter oben schon
# steht ("eine kurze, dicht gefuellte Aufmasstabelle erzeugt viermal so
# viel Output je Input wie ein langes LV mit viel Fliesstext"). Der
# Textwert richtet sich deshalb nach den 75 Dokumenten von projekt_01
# (0.413), leicht angehoben auf 0.45.
#
# Was der Split leistet und was nicht: Er faengt die systematische
# Differenz zwischen den Pfaden ab (Faktor ~1.8). Die Streuung durch die
# Positionsdichte faengt er NICHT - die bleibt der Grund fuer
# OUTPUT_RATIO_RANGE, und sie ist vor dem Lauf nicht vorhersagbar. Eine
# Schaetzung fuer einen sehr dichten Bestand wird weiterhin zu niedrig
# liegen; die Obergrenze der Spanne ist dort der ehrlichere Wert.
OUTPUT_RATIO_ESTIMATE = 0.45

# Visionpfad - siehe Messtabelle oben. Bildseiten liefern dem Modell keinen
# fertigen Text, die Erkennungsarbeit faellt als Denk-Token an, und der
# Visionpfad laeuft bewusst weiter auf 'high'.
OUTPUT_RATIO_ESTIMATE_VISION = 0.75

# Untere und obere Grenze der bisher gemessenen Verhaeltnisse. Keine
# Garantie, sondern die Bandbreite der bisherigen Laeufe - mit jedem
# weiteren Lauf nachziehen.
#
# Obergrenze 3.70 -> 2.20 am 2026-09-21: 3.70 stammt aus einer dicht
# gefuellten Aufmasstabelle unter 'high'. Sie bleibt moeglich, aber mit dem
# halbierten Denkanteil des Textpfads nicht mehr als Normalfall. Die
# Untergrenze bleibt bei 0.45 (gemessener medium-Lauf) statt 0.60.
OUTPUT_RATIO_RANGE = (0.45, 2.20)


# --------------------------------------------------------------------
# Triage
# --------------------------------------------------------------------
# Zeichen pro Seite im Textlayer. Darunter gilt eine Seite MIT Rasterbild
# als Scan. Ohne Rasterbild ist sie born-digital, egal wie kurz.
TEXTLAYER_MIN_CHARS = 200

# Darunter ist der Textlayer praktisch leer.
TEXTLAYER_EMPTY_CHARS = 50

# Relevanz-Score, ab dem eine Seite an die Extraktion geht.
PAGE_RELEVANCE_MIN = 2.0

# Zweiter Weg in die Extraktion, fuer Seiten unter PAGE_RELEVANCE_MIN.
#
# ZWEI Bedingungen, beide noetig:
#   1. Der Dokumenttyp traegt Mengen (MENGEN_DOCTYPES unten)
#   2. Die Seite traegt mindestens eine MENGENZEILE - eine Zeile mit Zahl
#      UND Einheit (MENGENZEILEN_MIN)
# Dazu weiterhin PAGE_RELEVANCE_MIN_MENGENTYP als Untergrenze, damit Plaene
# und leere Seiten (relevance 0.0) ausgeschlossen bleiben.
#
# Anlass (2026-09-28, doc.md Abschnitt 10): NA9_Aufmass_geschwaerzt.pdf, ein
# von Hand geprueftes Blatt mit 10 Seiten, ging mit EINER extrahierten Seite
# durch. Sieben Positionen aus der haendischen Auslese gingen still verloren
# (Parkett auf Hohlraumboden 357,863 m2, Entfall Linoleum -220,5 m2,
# Revisionsoeffnung 16 St). Keine Fehlermeldung, requests_failed=0.
#
# WARUM BEIDE BEDINGUNGEN, einzeln gemessen am Bestand:
#
#   nur Doctype              35 Seiten zurueck, davon 6 Formularkoepfe
#                            desselben Dokuments ("Datum: ... Geprueft AG:")
#                            und mehrere KALKULATIONSBLAETTER aus Nachtraegen.
#                            Letztere sind der Grund, warum ein Nachtrag
#                            48 statt 14 Positionen liefert (Abschnitt 9.6) -
#                            die Regel haette die Ueberextraktion verstaerkt.
#   nur Mengenzeile          58 Seiten zurueck, davon 46 Datenblaetter.
#                            Ein Datenblatt nennt "56 - 90 kg/m3" als
#                            Materialdichte, nicht als Menge.
#   beide zusammen            5 Seiten zurueck, davon alle drei Seiten von
#                            NA9, die Inhalt tragen, und keine der sechs, die
#                            keinen tragen. Kein Datenblatt, kein
#                            Kalkulationsblatt, kein Briefkopf.
#
# Der Doctype sagt "hier KOENNTEN Mengen stehen", die Mengenzeile sagt "auf
# DIESER Seite stehen welche". Keines der beiden Signale traegt allein.
#
# Warum nicht am Score selbst: score_page() zaehlt Signale mit Deckel und
# misst damit MENGE statt DICHTE - ein Grundrissplan mit 35.000 Zeichen
# Masskettem erreicht 9.0 ohne eine einzige Position. Zwei lexikalische
# Korrekturen wurden geprueft und verworfen (doc.md 10.3); beide trafen die
# nuetzlichen Seiten zuerst.
#
# Wer diese Werte aendert, misst vorher nach (Regel 7):
#     python scripts/messung.py --artefakte <Testordner>
PAGE_RELEVANCE_MIN_MENGENTYP = 0.5

# Die Seite traegt Mengen, wenn EINES von beiden zutrifft. Zwei Kriterien,
# weil das erste vom LAYOUT des Textlayers abhaengt und das zweite nicht:
#   MENGENZEILEN_MIN   Zeilen mit Zahl UND Einheit. Greift, wenn das PDF
#                      seine Tabelle zeilenweise ausgibt ("6,00 St").
#   ZAHLEN_TOKEN_MIN   Token, die nur aus einer Zahl bestehen. Greift auch
#                      bei ZELLENWEISER Ausgabe, wo Einheit und Zahl nie in
#                      derselben Zeile stehen - so liegt der Anlassfall
#                      NA9_Aufmass vor, dessen Inhaltsseiten 144/97/22
#                      Zahlen-Token tragen und dessen sechs Formularkoepfe
#                      2 bis 9.
# 20 ist der Wert, der an diesem Dokument beide Gruppen trennt, ohne ein
# einziges Datenblatt oder Kalkulationsblatt hereinzuholen. Er ist an EINEM
# Dokument kalibriert - siehe die Messvorschrift oben.
MENGENZEILEN_MIN = 1
ZAHLEN_TOKEN_MIN = 20
# VIERTES Kriterium, ebenfalls ohne Schwellenwert: die Seite traegt ein
# RASTERBILD (image_count > 0). Es belegt nicht, dass Mengen auf der Seite
# stehen, sondern dass der Textlayer die Seite moeglicherweise nicht
# wiedergibt - dann sagt ein niedriger Score nichts aus. Eine so
# zurueckgeholte Seite geht in den VISION-Pfad, nicht in den Textpfad
# (triage.analyse_document()).
#
# An der Pruefmenge aus den OCR-Doppeln gemessen (doc.md 11.4): Dieses
# Kriterium holt die letzten 35 der 48 belegt verlorenen Positionen zurueck,
# die die drei anderen nicht finden. Zusammen 48 von 48, 40 von 40 mit Menge.
# Kosten 23 zusaetzliche Seiten, rund 0,25 $ je Vollauf.
#
# Die Untergrenze PAGE_RELEVANCE_MIN_MENGENTYP = 0.5 ist hier entscheidend
# und nicht nur Formsache: An NV_NA3_ocr liegen die zu Recht verworfenen
# Seiten bei Score 0.0, die zu Unrecht verworfenen bei 1.4 bis 1.9
# (haendisch geprueft 2026-10-02). Ohne die Untergrenze waeren es 36 statt
# 23 Seiten, und die 13 zusaetzlichen tragen nach diesem Urteil nichts.
#
# Drittes Kriterium ohne eigenen Schwellenwert: eine VIERSTUFIGE
# Ordnungszahl irgendwo auf der Seite (triage.RE_OZ_VIER). Sie war an den
# haendisch geprueften Seiten das staerkste Einzelmerkmal - 9 von 12
# Treffern ohne einen Fehlalarm, waehrend Mengenzeile 3 und Zahlen-Token 4
# fanden. Kein Schalter dafuer: eine vierstufige Ordnungszahl ist keine
# Schwellenfrage, sondern ein Strukturmerkmal.

# Dokumenttypen, fuer die der zweite Weg gilt.
#
# Aufnahmekriterium: Das Dokument existiert, UM Mengen zu transportieren.
#
# 'angebot' und 'auftrag' sind bewusst NICHT dabei, obwohl sie Mengen tragen:
# Datenblaetter werden regelmaessig als 'angebot' klassifiziert (bestaetigt
# an bo_db_nortec_power--de.pdf, das keine Mengen enthaelt). Mit 'angebot' in
# der Liste kaemen 12 statt 5 Seiten zurueck, die sieben zusaetzlichen
# ueberwiegend aus solchen Fehlklassifikationen. Der Preis ist eine
# Angebotsseite mit einer einzigen Mengenzeile (03.10 Holztueren S29) -
# hinnehmbar, solange die Doctype-Erkennung Datenblaetter und Angebote
# verwechselt. Wird sie dort besser, gehoert 'angebot' wieder hinein.
#
# 'abschlagsrechnung' ist dabei und war entscheidend: NA9_Aufmass, der
# Anlassfall, wird als abschlagsrechnung gefuehrt, nicht als aufmass.
MENGEN_DOCTYPES = {
    "lv", "aufmass", "nachtrag", "abschlagsrechnung", "schlussrechnung",
}

# Verhaeltnis Vektorgrafik/Text, ab dem eine Seite als Plan gilt.
PLAN_DRAWING_RATIO = 40.0

# Schrift als Kurven (F-80, 2026-11-11): Eine "Plan"-Seite mit fast leerem
# Textlayer in einem Dokument mit Mengen geht nach Vision statt in den
# Verwurf - aber nur, wenn das Dokument auch Seiten mit Inhalt hat.
#
# Anlass: 4.03 (Projekt 05) S. 9-14 sind LV-Seiten, deren Schrift beim
# Export in Vektorpfade umgewandelt wurde - 1.485 bis 1.834 Pfade, 6 bis 25
# Zeichen (nur die roten Korrekturen "2400mm"). Die Plan-Erkennung warf sie
# weg, und mit ihnen alle 12 Positionen, die die Dublettenpruefung dort als
# 'gilt' fuehrt. Dieselbe Logik wie beim vierten Rueckholweg: der Textlayer
# gibt die Seite nicht wieder, also sagt er nichts ueber sie.
#
# 'angebot' gehoert hier dazu, anders als in MENGEN_DOCTYPES: 4.03 ist eine
# Angebotsaufforderung. Das Risiko dort (Datenblaetter als 'angebot')
# betrifft Textseiten; eine Zeichnung ohne Text in Vision kostet einen
# Bildaufruf und liefert dann nichts.
#
# Am Bestand (148 Dokumente) aendert die Regel keine einzige Route: die
# zwei Plan-Seiten mit wenig Text in Aufmassen ("Deckenspiegel_
# Bestellpositionen", "Ausschnitt Deckenspiegel") sind Einseiter ohne
# weitere Inhaltsseite.
PLAN_OHNE_TEXT_DOCTYPES = MENGEN_DOCTYPES | {"angebot"}
PLAN_OHNE_TEXT_MAX_ZEICHEN = 100

# OCR-Schicht ueber einem Scan (F-85, 2026-11-12): ist mehr als dieser
# Anteil des Textlayers einer Textseite unsichtbar (Darstellungsmodus 3),
# geht die Seite in Dokumenten aus PLAN_OHNE_TEXT_DOCTYPES nach Vision.
# Anlass: 4.01_ocr S. 9 - die OCR verlor alle Positionsnummern, die Menge
# "1" in vier Stueck-Zeilen und "m2" (als "m?"); das Bild zeigt alles.
# Gemessen am Bestand: genau 6 Textseiten betroffen, alle in 4.01/4.03
# (Projekt 05); die OCR-Fassungen in Projekt 03 tragen sichtbaren Text.
OCR_UNSICHTBAR_MIN = 0.9

# Anteil GEDREHTER Zeichen im Textlayer, ab dem eine Seite in den Vision-Pfad
# geht statt in den Textpfad.
#
# Anlass: "Tuerlistenauszug Nassraum.pdf" - 5.987 Zeichen, also winzig - brach
# in zwei aufeinanderfolgenden Vollaeufen mit finish_reason=MAX_TOKENS ab
# (changes.log [16.16.2], [18.3]). Ursache sind um 90 Grad gedrehte
# Spaltenkoepfe, die pdfplumber ZEICHENWEISE RUECKWAERTS ausliest: "rueT" fuer
# "Tuer", "remmunrueT" fuer "Tuernummer". Das Modell verbrauchte alle 32.000
# Token in Denkschritten an dieser unlesbaren Eingabe, bevor ein Zeichen JSON
# entstand. Im gerenderten Seitenbild stehen dieselben Koepfe korrekt gedreht
# und sind lesbar - die Seite gehoert also in den Vision-Pfad.
#
# GEMESSEN am gesamten Bestand (146 PDFs, 459 Seiten mit >= 50 Zeichen):
# die Verteilung ist zweigipflig, es gibt nichts dazwischen.
#     425 Seiten   exakt 0 %          unauffaellig
#      34 Seiten   3,9 % bis 100 %    gedrehter Text vorhanden
# Jeder Wert zwischen 0 und 3,9 % trennt die beiden Gruppen. 0.02 liegt
# mittig in dieser Luecke und ist damit gegen kleine Messabweichungen robust.
#
# Der Ertrag ist groesser als der eine Absturz: 20 der 34 betroffenen Seiten
# liefen bisher in den TEXTPFAD, einige zu ueber 99 % gedreht - deren Inhalt
# ging rueckwaerts ins Modell, ohne dass etwas abbrach. Das ist die
# gefaehrlichere Haelfte des Befunds, weil sie still bleibt.
#
# Wer diesen Wert aendert, misst vorher an eigenen Dokumenten nach (Regel 7):
#     _test/gedrehter_text.py Input
ROTATED_TEXT_MAX = 0.02

# Zahl verschiedener Zirkularitaetsbegriffe, ab der eine Seite unabhaengig
# von PAGE_RELEVANCE_MIN in die Extraktion geht.
#
# Bewusst KEIN Punktezuschlag auf den Relevanz-Score, sondern ein eigener
# Grund. Die betroffenen Seiten liegen zwischen 0.5 und 1.8; ein Zuschlag
# muesste so bemessen werden, dass er sie ueber 2.0 hebt, und dieser Wert
# waere geraten. Der Grund hier ist inhaltlich: eine Seite, die
# "Zirkularitaet: Grossteil der Komponenten wiederverwendbar" sagt, ist fuer
# dieses Vorhaben relevant, auch wenn sie keine einzige Menge nennt.
#
# ZWEI verschiedene Begriffe verlangt, nicht einer: ein einzelnes "recycelt"
# oder "DGNB" steht als Werbewort auf fast jedem Datenblatt. Zwei zusammen
# zeigen einen Abschnitt an, der die Eigenschaft tatsaechlich behandelt.
#
# Am Bestand gemessen (changes.log [20]): 63 zusaetzliche Seiten aus 48
# Dokumenten, rund 16 Requests mehr - etwa 10 % Mehrkosten.
CIRCULARITY_MIN_HITS = 2

# Confidence eines Dokumenttyps, der NUR aus dem Ordnerpfad stammt
# (z. B. ".../230728_Produktdatenblaetter/..." -> datenblatt).
#
# Der Pfad wird erst befragt, wenn Dateiname UND Dokumentkopf nichts
# hergeben - er ueberstimmt also nie eine Aussage aus dem Dokument selbst.
#
# 0.7 liegt bewusst UEBER der Schwelle 0.6, ab der eine LLM-Zweitmeinung
# eingeholt wird: ein eigens angelegter Ablageordner ist eine bewusste
# Einordnung durch einen Menschen. Wer die Zweitmeinung trotzdem behalten
# will, setzt den Wert unter 0.6 - dann kostet jedes so erkannte Dokument
# einen zusaetzlichen Klassifikationsaufruf, dafuer prueft das Modell nach.
# Startwert, kein Messergebnis (Regel 7).
DOCTYPE_PATH_CONFIDENCE = 0.7


# --------------------------------------------------------------------
# Seitenrendering (Vision-Pfad)
# --------------------------------------------------------------------
# 150 DPI ist der Kompromiss aus Lesbarkeit handschriftlicher Ziffern und
# Bildtokens. Darunter leidet genau das, was hier am kritischsten ist.
RENDER_DPI = 150

# Laengste Bildkante. Opus 5 verarbeitet bis 2576 px; Gemini zerlegt Bilder
# in Kacheln, dort wirkt die Kantenlaenge ueber die Kachelzahl auf die Kosten.
MAX_IMAGE_EDGE = 2200

# Nur Gemini: Detailgrad, mit dem Seitenbilder verarbeitet werden
# ('low' | 'medium' | 'high'). 'high' kostet die meisten Bildtokens und ist
# hier trotzdem der Startwert - handschriftliche Ziffern sind der kritischste
# Fall der ganzen Pipeline, und 1/7 oder 4/9 zu verwechseln ist teurer als
# das Bildbudget. Vor einer Absenkung an eigenen Aufmassblaettern pruefen.
GEMINI_MEDIA_RESOLUTION = "high"


# --------------------------------------------------------------------
# Seitenpakete
# --------------------------------------------------------------------
# Seiten pro API-Aufruf. Groessere Pakete amortisieren den System-Prompt
# besser, erhoehen aber das Risiko, dass Positionen am Paketrand
# zerschnitten werden.
PAGES_PER_REQUEST = 4

# Folgeseite als Lesehilfe (F-411, 2026-11-23): Jedes Paket bekommt die erste
# Seite des naechsten Pakets desselben Pfads mit, wenn sie unmittelbar folgt -
# markiert als KONTEXTSEITE, nur um die letzte Position zu vervollstaendigen.
# Anlass: Im LV steht die Menge am Ende des Beschreibungsblocks; endete ein
# Paket mitten in der Position, lag die Menge im naechsten Paket und der
# Prompt verlangte qty=null. Gemessen am Textlayer: an 12 von 64 pruefbaren
# Paketgrenzen fehlte so die Menge (03.11.01.0040 76,051 m2, 03.04.02.0120
# 184 m2 ...). Kosten: eine Seite mehr Eingabe je Paketgrenze, am Bestand
# ~0,09 $ auf ~2,2 $ fuer die 21 Bauunterlagen mit mehr als einem Paket.
KONTEXTSEITE = True

# --------------------------------------------------------------------
# Ausbeute-Nachfrage
# --------------------------------------------------------------------
# Eine Seite, die Mengen traegt und im Seitenpaket keine einzige Position
# geliefert hat, wird EINZELN erneut angefragt. Herkunft, Anlass und die
# Messung dazu stehen in pipeline.ausbeute_kandidaten() und doc.md
# Abschnitt 13.
#
# Kurz: PAGES_PER_REQUEST bestimmt mit, was das Modell liefert. Am Testlauf
# vom 02.10. fiel NV_NA12 S14 von 25 Positionen auf 0, nur weil sie ihren
# Einzelplatz im Paket verlor. Dieselbe Seite, dasselbe Modell, dieselbe
# Einstellung.
AUSBEUTE_NACHFRAGE = True

# Ab so vielen Mengenzeilen (Zeile mit Zahl UND Einheit, siehe
# triage.mengenzeilen_zaehlen) gilt eine Seite ohne Position als verdaechtig.
# 3 ist mit Abstand gewaehlt: der belegte Fall traegt 23 Mengenzeilen, und
# am Bestand aendert sich zwischen 2 und 8 nichts an der Trefferliste.
AUSBEUTE_MIN_MENGENZEILEN = 3

# Deckel je Dokument. Schuetzt gegen den Fall, dass ein ganzes Dokument
# systematisch leer zurueckkommt - dann ist eine Nachfrage je Seite nicht
# die Antwort, sondern ein Befund, der in die Warnungen gehoert.
AUSBEUTE_MAX_NACHFRAGEN = 3


# --------------------------------------------------------------------
# Dubletten
# --------------------------------------------------------------------
# Inhaltlich doppelte Dokumente erkennen - fingerprint.py fuer Verfahren
# und Messung, doc.md Abschnitt 11 fuer den Anlass.
#
# Kurz: Die Deduplizierung lief bis 2026-10-02 nur ueber den sha256 des
# Dateiinhalts. Eine OCR-Fassung hat zwangslaeufig einen anderen sha256 -
# im Bestand lagen fuenf Dokumente doppelt vor, zweimal bezahlt: 0,673 $
# von 3,287 $ eines Vollaufs, also 20 %.
DUBLETTEN_PRUEFEN = True

#
# Seit 2026-11-11 NACH INHALT, nie nach Dateiname (F-77, Entscheidung des
# Nutzers): Im Betrieb wird dasselbe Dokument unbeabsichtigt zweimal
# hochgeladen, unter beliebigem Namen und Monate auseinander. Verglichen
# wird deshalb auch gegen jedes frueher extrahierte Artefakt, nicht nur
# innerhalb eines Laufs. Verfahren und Messung: fingerprint.py.
#
# Zwei Befunde, zwei Folgen:
#   gleicher_inhalt  jede Seite per Textlayer gleich      -> NICHT erneut
#                    (sicher)                                extrahiert
#   andere_fassung   mindestens eine Seite nur per Bild   -> gemeldet und
#                    vergleichbar, z.B. Scan gegen OCR       extrahiert; im
#                    (vermutet)                              Import zaehlt je
#                                                            Gruppe eine
# Eine andere Fassung wird weiter extrahiert, weil nicht vorhersagbar ist,
# welche mehr liefert (Original 103 gegen OCR 95 im einen Fall, 1 gegen 8
# im anderen) - der Import waehlt danach, mit beiden Ergebnissen vor Augen.

# Identischen Inhalt nicht noch einmal bezahlt extrahieren. Es entsteht ein
# Artefakt ohne Positionen mit duplicate_of, damit das Dokument sichtbar
# bleibt und der naechste Lauf es nicht erneut prueft.
DUBLETTEN_INHALT_UEBERSPRINGEN = True

# Grobabdruck je Seite: Mittelwerte auf einem Raster (Breite x Hoehe), als
# Vorfilter. Bei 24x34 kostet er ~1 KB je Seite im Artefakt.
ABDRUCK_RASTER = (24, 34)
ABDRUCK_KANTE_PX = 300          # laengste Seitenkante beim Rendern
# Vorfilter: Korrelation der Grobabdruecke JEDER Seite. Gemessen am Bestand
# (2026-11-11, 48x68): die fuenf OCR-Paare >= 0,983, aber auch Planvarianten
# und Formulare bis 0,992 - der Vorfilter trennt nicht, er spart nur Arbeit.
ABDRUCK_MIN_KORRELATION = 0.90
# Ab so vielen Zeichen (nur Buchstaben/Ziffern) traegt eine Seite Text, und
# dann entscheidet der Text - und zwar streng gleich. Planvarianten F05/F13,
# Bautagesberichte und Paar 5 "Absorber" (446 gegen 448 Zeichen) liegen im
# Bild bei 0,07-0,2 % Abweichung und waeren ohne Text nicht zu trennen.
ABDRUCK_TEXT_MIN_ZEICHEN = 50
# Feinvergleich fuer Seiten ohne Text auf mindestens einer Seite: Anteil
# deutlich abweichender Bildpunkte bei 600 px, nach bester Verschiebung um
# bis zu 4 px. Gemessen: OCR-Paare Median 0, hoechste Einzelseite 1,89 %
# (NV_NA3 S. 2); naechste fremde Seite 3,73 % (zwei Abnahmeverlangen).
ABDRUCK_FEIN_KANTE_PX = 600
ABDRUCK_MAX_ABWEICHUNG_SEITE = 0.03
ABDRUCK_MAX_ABWEICHUNG_MEDIAN = 0.005
# Teilueberschneidung (nur Meldung): so viele Seiten mit gleichem Text und
# mindestens dieser Anteil des kleineren Dokuments.
TEILDUBLETTE_MIN_SEITEN = 2
TEILDUBLETTE_MIN_ANTEIL = 0.5


# --------------------------------------------------------------------
# Parallelbetrieb
# --------------------------------------------------------------------
# Wie viele DOKUMENTE gleichzeitig bearbeitet werden. 1 = wie bisher, streng
# nacheinander.
#
# WARUM AUF DOKUMENTEBENE und nicht innerhalb eines Dokuments: die Requests
# eines Dokuments bleiben so in ihrer Reihenfolge, positions behaelt seine
# Sortierung, und das Artefakt entsteht genau wie im seriellen Lauf. Es
# waere auch wenig gewonnen - 84 der 122 Artefakte des Laufs [20] brauchten
# nur EINEN Request und tragen zusammen die Haelfte der Ausgabemenge.
#
# GEMESSEN am Volllauf [20] (changes.log [22]): 175 Requests in 53 Minuten,
# also 3,3 Requests je Minute. Zu jedem Zeitpunkt war genau eine Anfrage
# unterwegs. Der Lauf ist ausgabegebunden - 1,13 Mio Ausgabe-Token bei rund
# 355 Token je Sekunde ergeben exakt die Laufzeit. Alles Lokale liegt
# darunter: die Triage ueber alle 146 PDFs braucht 36 Sekunden.
#
# DIE OBERGRENZE IST DAS MINUTENKONTINGENT DES ANBIETERS, nicht der Rechner
# - der Lauf wartet, er rechnet nicht. Bei 3,3 Requests/min ist Luft, wo
# genau die Grenze liegt, ist aber NICHT gemessen. Wer hochgeht, beobachtet
# das Protokoll: haeufige "Drosselung (HTTP 429) ... erneuter Versuch"
# heisst, dass der Wert zu hoch steht - dann wartet der Lauf mehr, als er
# gewinnt. mit_wiederholung() faengt das ab, ein aufgebrauchtes
# TAGESkontingent bricht weiterhin den ganzen Lauf ab.
#
# Am Ergebnis aendert Parallelbetrieb nichts: jeder Request ist zustandslos
# und kennt nur sein eigenes Seitenpaket. Beziehungen zwischen Dokumenten -
# dieselbe Ordnungszahl in zwei Belegen - werden ohnehin erst in Stufe 3
# hergestellt, deterministisch und aus der Datenbank (Regel 6).
#
# 4 -> 12 am 2026-09-25. Gemessen: ein Vollauf ueber 148 Dokumente brauchte
# bei 4 gleichzeitigen Dokumenten 13 Minuten fuer 191 Requests, also 14.8
# Requests/Minute. Der Lauf wartet dabei fast durchgehend auf Antworten -
# ein Extraktionsaufruf dauert rund 19 Sekunden, das Rendern einer Seite
# Millisekunden. Mehr Parallelitaet kostet daher nichts ausser
# Minutenkontingent.
#
# 12 ist ein START-, kein Messwert: wo die Grenze des Kontingents liegt, ist
# weiterhin nicht gemessen (siehe oben). Ins Protokoll schauen - haeufige
# "Drosselung (HTTP 429) ... erneuter Versuch" heisst, der Wert steht zu
# hoch, und der Lauf wartet dann mehr, als er gewinnt. Ueber --parallel je
# Lauf ueberschreibbar, ohne diese Datei anzufassen.
MAX_PARALLEL_DOKUMENTE = 12


# --------------------------------------------------------------------
# Context Caching des System-Prompts
# --------------------------------------------------------------------
# Lebensdauer des serverseitigen Caches (siehe llm_backend.GeminiBackend.
# _cached_system). Muss laenger sein als ein Lauf dauert, sonst faellt
# mitten im Bestand jeder weitere Request auf den ungecachten Pfad zurueck.
#
# 1800 s = 30 Minuten: der bisher laengste Vollauf lag bei 13 Minuten, mit
# hoeherer Parallelitaet wird er kuerzer. Der Puffer kostet fast nichts -
# abgerechnet wird die Speicherung nach Token und Zeit, und 6.598 Token fuer
# eine halbe Stunde liegen im Bereich von Zehntelcents. Zu KURZ waere
# dagegen teuer: jeder Request nach Ablauf zahlt den vollen Prompt.
CACHE_TTL_SEKUNDEN = 1800

# --------------------------------------------------------------------
# OCR-Backend
# --------------------------------------------------------------------
# 'vision' - Seitenbild direkt an das Modell aus LLM_PROVIDER, keine zweite
#            Cloud noetig (Default). Frueher 'claude' - der Name wird noch
#            akzeptiert, beschreibt seit dem Anbieterwechsel aber nicht mehr,
#            was tatsaechlich laeuft.
# 'azure'  - Azure Document Intelligence, Adapter in ocr_backend.py
OCR_BACKEND = settings.ocr_backend
