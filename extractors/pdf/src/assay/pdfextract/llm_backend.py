"""
Stufe 2c - austauschbares Modell-Backend.

Die Extraktion haengt nicht an einem einzelnen Anbieter. Alle Backends
bekommen denselben LLMRequest und liefern dasselbe Pydantic-Ergebnis; was sich
unterscheidet, ist ausschliesslich die Uebersetzung in die jeweilige API.

  GeminiBackend     -> Google Gemini (Default).
                       Schluessel in GEMINI_API_KEY.
                       Paket: google-genai
  OpenAIBackend     -> OpenAI.
                       Schluessel in OPENAI_API_KEY.
                       Paket: openai
  OllamaBackend     -> lokales Modell ueber einen laufenden Ollama-Server.
                       Kein Schluessel noetig, dafuer `ollama serve`.
                       Paket: ollama
  ClaudeBackend     -> Claude API (Anthropic), seit 2026-12-10 wieder.
                       Schluessel in ANTHROPIC_API_KEY oder Anmeldung ueber
                       `ant auth login`. Paket: anthropic

Die SDKs werden erst im Konstruktor importiert. Ein Rechner, auf dem nur eines
der Pakete liegt, laeuft damit ohne ImportError durch - genauso wie
--triage-only ganz ohne Backend auskommt.

Vision (Seitenbilder) und Structured Outputs (Pydantic-Schema als Vertrag)
brauchen BEIDE Faehigkeiten vom jeweiligen Modell - das ist bei der Wahl
von OPENAI_MODEL/OLLAMA_MODEL zu beachten. gpt-4o-mini/gpt-5-mini koennen
beides. Bei Ollama haengt es am gewaehlten lokalen Modell: nur Modelle mit
Vision-Unterstuetzung (z.B. gemma3 ab 4B, llava, qwen2.5vl - NICHT jedes
Modell dieser Familien) verarbeiten die Seitenbilder ueberhaupt; ein reines
Textmodell liefert dann entweder einen API-Fehler oder ignoriert die Bilder
still. UNGEPRUEFT in dieser Codebase (kein lokaler Ollama-Server verfuegbar):
ob das in core/.env hinterlegte OLLAMA_MODEL Vision unterstuetzt. Vor dem
ersten Scan-Dokument mit BACKEND=ollama an einer Handvoll Seiten pruefen.

Unterschiede, die in den Zahlen sichtbar werden und beim Vergleich zweier
Laeufe zu beachten sind:

  Prompt-Caching   Gemini cacht den System-Prompt seit 2026-09-25
                   AUSDRUECKLICH: GeminiBackend._cached_system() legt ihn
                   einmal je (Modell, Prompt) als CachedContent an und
                   referenziert ihn danach nur noch. Anlass war eine Messung
                   - implizites Caching griff hier nicht, cache_read stand
                   ueber einen ganzen Vollauf auf 0, waehrend 68 % des
                   Inputs auf den 191-mal wiederholten System-Prompt
                   entfielen. OpenAI cacht weiterhin implizit und ohne
                   Zutun, sobald ein Praefix wiederholt auftritt. Einen
                   Schreibvorgang weist keiner der beiden aus,
                   usage['cache_write'] bleibt deshalb 0; cache_read zeigt
                   die gelesenen Cache-Token. Ollama kennt kein Caching
                   (lokal, keine Cloud-Abrechnung).

  Denk-Token       werden bei allen Cloud-Anbietern als Output abgerechnet.
                   Gemini weist sie getrennt als thoughts_token_count aus
                   (hier in 'output' eingerechnet, sonst waere die
                   Kostenzeile zu niedrig) und rechnet sie gegen
                   max_output_tokens - deshalb liegt MAX_TOKENS_EXTRACT fuer
                   Gemini hoeher. OpenAI weist sie bei der o-/gpt-5-Reihe
                   getrennt in completion_tokens_details.reasoning_tokens
                   aus, sonst gar nicht (kein Denkanteil).

  effort           gleiche Vokabeln bei allen Anbietern (low/medium/high),
                   bei Gemini als thinking_config.thinking_level, bei OpenAI
                   als reasoning_effort (nur o-/gpt-5-Reihe, sonst ignoriert),
                   bei Ollama als think.
"""

import base64
import hashlib
import logging
import threading
import time
from dataclasses import dataclass, field
from typing import List, Optional, Tuple, Type

from assay.pdfextract import config

logging.basicConfig(level=logging.INFO, format="%(message)s")


# ====================================================================
# Drosselung und Wiederholung
# ====================================================================

class QuotaAusgeschoepft(RuntimeError):
    """
    Kontingent aufgebraucht oder Modell nicht freigeschaltet.

    Abgegrenzt von einer voruebergehenden Drosselung: dieser Zustand heilt
    nicht durch Warten. Die Pipeline bricht daraufhin den GESAMTEN Lauf ab,
    statt fuer jedes weitere Dokument denselben Fehler zu erzeugen.
    """


# Wiederholbare HTTP-Zustaende: Drosselung und voruebergehende Serverfehler.
_RETRY_CODES = {429, 500, 502, 503, 504}

# Wiederholbare TRANSPORTfehler - die Verbindung kam nie bis zu einer
# HTTP-Antwort und traegt deshalb UEBERHAUPT KEINEN Status.
#
# Das war eine Luecke mit Folgen (changes.log [16.16.2]): ein
# "Server disconnected without sending a response" hat code=None, damit war
# "code not in _RETRY_CODES" wahr, und der Aufruf flog beim ERSTEN Versuch
# durch - MAX_RETRIES blieb ungenutzt. Genau das untergraebt die Annahme, auf
# der die Idempotenz ruht: die Schleife soll verhindern, dass ein Seitenpaket
# verlorengeht, und bei Netzwerkfehlern tat sie es nicht.
#
# Die Namen werden gesucht statt importiert, damit httpx keine harte
# Abhaengigkeit dieses Moduls wird; es kommt ohnehin mit beiden SDKs mit.
_RETRY_TRANSPORT = (
    "RemoteProtocolError",   # Verbindung mitten in der Antwort abgerissen
    "ConnectError",          # Verbindungsaufbau gescheitert
    "ConnectTimeout",
    "ReadTimeout",           # Antwort blieb aus
    "WriteTimeout",
    "PoolTimeout",
    "ReadError",
)


def _ist_transportfehler(exc) -> bool:
    """
    Ein Verbindungsproblem ohne HTTP-Status - wiederholbar.

    Geprueft wird die gesamte Ursachenkette: die SDKs verpacken httpx-Fehler
    haeufig in eigene Ausnahmen, und dann traegt erst __cause__ den Namen,
    an dem sich der Fall erkennen laesst.
    """
    gesehen = set()
    while exc is not None and id(exc) not in gesehen:
        gesehen.add(id(exc))
        if type(exc).__name__ in _RETRY_TRANSPORT:
            return True
        exc = getattr(exc, "__cause__", None) or getattr(exc, "__context__", None)
    return False


def _fehlerdetails(exc):
    """Das Fehler-JSON eines SDK-Fehlers, soweit vorhanden."""
    details = getattr(exc, "details", None)
    if isinstance(details, dict):
        return details.get("error", details)
    return {}


def _ist_endgueltig(exc) -> bool:
    """
    Unterscheidet ein aufgebrauchtes Kontingent von einer Drosselung.

    Zwei Signale, beide aus der Antwort selbst:

      "limit: 0"   das Modell ist fuer diesen Zugang gar nicht freigegeben -
                   typisch fuer ein Pro-Modell im kostenlosen Kontingent.
      ...PerDay    ein TAGESkontingent ist erschoepft. Die vom Server
                   genannte Wartezeit (oft ~50 s) bezieht sich dann auf das
                   Minutenfenster und fuehrt in die Irre.

    Ein reines Minutenkontingent gilt NICHT als endgueltig - das ist genau
    der Fall, fuer den die Wiederholung existiert.
    """
    fehler = _fehlerdetails(exc)
    nachricht = str(fehler.get("message", ""))

    if "limit: 0" in nachricht:
        return True

    for eintrag in fehler.get("details", []) or []:
        for verstoss in eintrag.get("violations", []) or []:
            if "PerDay" in str(verstoss.get("quotaId", "")):
                return True

    return False


def _wartezeit(exc, versuch: int) -> float:
    """
    Wartezeit vor dem naechsten Versuch.

    Die vom Server genannte Dauer hat Vorrang - sie kennt das Zeitfenster
    genauer als jede lokale Schaetzung. Sonst exponentiell.
    """
    for eintrag in _fehlerdetails(exc).get("details", []) or []:
        if str(eintrag.get("@type", "")).endswith("RetryInfo"):
            roh = str(eintrag.get("retryDelay", "")).rstrip("s")
            try:
                # eine Sekunde Zuschlag gegen Grenzfaelle am Fensterrand
                return min(float(roh) + 1.0, config.RETRY_MAX_DELAY)
            except ValueError:
                pass

    return min(config.RETRY_BASE_DELAY * (2 ** versuch), config.RETRY_MAX_DELAY)


def mit_wiederholung(funktion, beschreibung=""):
    """
    Fuehrt einen API-Aufruf aus und wiederholt ihn bei Drosselung.

    Ohne diese Schleife kostet jede Ratenbegrenzung ein Seitenpaket - und
    das betroffene Dokument bliebe unvollstaendig zurueck, ohne dass es
    jemandem auffiele.
    """
    for versuch in range(config.MAX_RETRIES + 1):
        try:
            return funktion()
        except Exception as exc:
            code = getattr(exc, "code", None)

            if code in _RETRY_CODES and _ist_endgueltig(exc):
                raise QuotaAusgeschoepft(
                    f"Kontingent aufgebraucht oder Modell nicht freigeschaltet "
                    f"({config.MODEL_EXTRACT}). Warten hilft hier nicht: "
                    f"{str(_fehlerdetails(exc).get('message', exc))[:300]}"
                ) from exc

            transport = code is None and _ist_transportfehler(exc)

            if (code not in _RETRY_CODES and not transport) or versuch == config.MAX_RETRIES:
                raise

            pause = _wartezeit(exc, versuch)
            if transport:
                logging.warning(
                    f"     🔌 Verbindungsfehler ({type(exc).__name__})"
                    f"{' bei ' + beschreibung if beschreibung else ''} - "
                    f"Versuch {versuch + 1}/{config.MAX_RETRIES}, "
                    f"warte {pause:.0f} s"
                )
                time.sleep(pause)
                continue

            logging.warning(
                f"     ⏳ Gedrosselt (HTTP {code})"
                f"{' bei ' + beschreibung if beschreibung else ''} - "
                f"Versuch {versuch + 1}/{config.MAX_RETRIES}, "
                f"warte {pause:.0f} s"
            )
            time.sleep(pause)


# ====================================================================
# Anbieterneutraler Request
# ====================================================================

@dataclass
class LLMRequest:
    """
    Beschreibung eines Aufrufs, unabhaengig vom Anbieter.

    Bilder und Seitenzahlen gehoeren zusammen: das Backend setzt vor jedes
    Bild die Marke "### SEITE n", damit das Modell page_no zuordnen kann.
    Der Prompt steht danach - die Anweisung nach dem Material zu lesen ist
    bei beiden Anbietern die verlaesslichere Reihenfolge.
    """

    prompt: str
    schema: Type
    model: str
    max_tokens: int
    system: Optional[str] = None
    effort: Optional[str] = None            # None = Modell-Default
    images: List[Tuple[bytes, str]] = field(default_factory=list)
    page_numbers: List[int] = field(default_factory=list)
    # Seite, die NUR als Lesehilfe mitgeht (F-411): die erste Seite des
    # naechsten Pakets, damit die letzte Position ihre Menge findet.
    context_page: Optional[int] = None

    @property
    def has_images(self) -> bool:
        return bool(self.images)

    def seitenmarke(self, idx: int) -> str:
        """Ueberschrift vor dem idx-ten Bild - die Kontextseite eigens markiert."""
        seite = self.page_of(idx)
        if self.context_page is not None and seite == self.context_page:
            return (f"### KONTEXTSEITE {seite} (nur zur Vervollstaendigung der "
                    f"letzten Position - keine neuen Positionen von dieser Seite)")
        return f"### SEITE {seite}"

    def page_of(self, idx: int) -> int:
        """Seitenzahl zum idx-ten Bild, 1-basiert als Rueckfallwert."""
        if idx < len(self.page_numbers):
            return self.page_numbers[idx]
        return idx + 1


def _strictify_schema(node):
    """
    Macht ein Pydantic-JSON-Schema fuer Structured Outputs tauglich.

    Sowohl OpenAI (strict=True) als auch das damalige Anthropic-Backend
    (bis 2026-08-26) verlangten additionalProperties=false und dass alle Properties
    in 'required' stehen - optionale Felder bleiben trotzdem zulaessig, weil
    Pydantic sie als anyOf mit null-Typ ausgibt. Modulfunktion statt Methode
    einer bestimmten Backend-Klasse, damit sie nicht an ein Backend gebunden
    bleibt, das es vielleicht gar nicht mehr gibt.
    """
    if isinstance(node, dict):
        if node.get("type") == "object" and "properties" in node:
            node["additionalProperties"] = False
            node["required"] = list(node["properties"].keys())

        for value in node.values():
            _strictify_schema(value)

    elif isinstance(node, list):
        for item in node:
            _strictify_schema(item)

    return node


# ====================================================================
# Gemini
# ====================================================================

class GeminiBackend:
    """
    Google Gemini ueber client.models.generate_content.

    Structured Outputs laufen ueber response_schema: das Pydantic-Modell geht
    unveraendert hinein, das SDK uebersetzt es in das Schema-Subset der API.
    Optional-Felder werden zu nullable, Literal zu enum - beides ist im
    Projektschema geprueft. Ein eigener Schema-Umbau wie bei OpenAI
    (_strictify_schema()) entfaellt damit.

    temperature wird bewusst NICHT gesetzt. Google empfiehlt fuer die
    3er-Generation ausdruecklich den Default 1.0; ein abgesenkter Wert
    provoziert dort Wiederholschleifen. Die Reproduzierbarkeit kommt hier aus
    dem Schema und dem Prompt, nicht aus der Temperatur.
    """

    name = "gemini"
    # Erster Eintrag ist der, den ein Setup-Dialog setzen sollte. Das SDK
    # bevorzugt GOOGLE_API_KEY, wenn beide gesetzt sind.
    key_env_names = ("GEMINI_API_KEY")
    key_env = "GEMINI_API_KEY"
    package = "google-genai"

    # $ pro 1 Mio Token, Standard-Tier, Prompts <= 200k Token (Stand 2026-09).
    # Ueber 200k Kontext gelten hoehere Saetze - ein Seitenpaket dieser
    # Pipeline liegt weit darunter.
    PRICING = {
        "gemini-3.1-pro-preview": (2.00, 12.00),
        "gemini-3.6-flash": (0.75, 3.75),
        "gemini-3.5-flash": (1.50, 9.00),
        "gemini-3.1-flash-lite": (0.25, 1.50),
        "gemini-3.5-flash-lite": (0.30, 2.50),
        "gemini-2.5-pro": (1.25, 10.00),
        "gemini-2.5-flash": (0.30, 2.50),
        "gemini-2.5-flash-lite": (0.10, 0.40),
    }
    PRICING_DEFAULT = (2.00, 12.00)

    _EFFORT_LEVEL = {
        "minimal": "MINIMAL",
        "low": "LOW",
        "medium": "MEDIUM",
        "high": "HIGH",
    }

    # finish_reason-Werte, die eine Verweigerung oder Sperre bedeuten.
    _BLOCKED = {
        "SAFETY",
        "RECITATION",
        "BLOCKLIST",
        "PROHIBITED_CONTENT",
        "SPII",
        "LANGUAGE",
        "IMAGE_SAFETY",
        "IMAGE_PROHIBITED_CONTENT",
        "IMAGE_RECITATION",
    }

    def __init__(self):
        from google import genai
        from google.genai import types

        self._types = types
        self._client = genai.Client()

        # Context Caching des System-Prompts.
        #
        # Anlass (2026-09-25): Bei 191 Requests eines Vollaufs wurde derselbe
        # SYSTEM_PROMPT 191-mal mitgeschickt - 1.290.396 von 1.896.024
        # Input-Token, also 68 % des gesamten Inputs, nur um dem Modell
        # 191-mal dasselbe zu erklaeren. cache_read stand in allen Artefakten
        # auf 0: Googles automatisches Caching griff hier nicht.
        #
        # Explizit angelegt wird der Cache genau einmal je (Modell, Prompt)
        # und danach nur noch referenziert. Am Inhalt aendert sich NICHTS -
        # das Modell sieht denselben Prompt und antwortet gleich. Es ist
        # reine Abrechnung, der einzige Spar-Hebel ohne Qualitaetsrisiko.
        #
        # Der Schluessel enthaelt den Prompt-Hash: aendert sich der Prompt,
        # entsteht ein neuer Cache statt eines stillen Treffers auf den alten.
        #
        # Die Registry liegt auf der KLASSE, nicht auf der Instanz: pipeline.py
        # haelt je Arbeitsthread ein eigenes Backend (_thread_zustand.backend),
        # und eine Registry je Instanz haette denselben Prompt einmal pro
        # Thread angelegt - bei --parallel 12 also zwoelfmal. Der Cache-Name
        # gilt serverseitig fuer jeden Client desselben Schluessels.

    # --- Uebersetzung ------------------------------------------------

    def _contents(self, request: LLMRequest):
        types = self._types
        parts = []

        for idx, (data, media_type) in enumerate(request.images):
            parts.append(types.Part.from_text(text=request.seitenmarke(idx)))
            parts.append(types.Part.from_bytes(data=data, mime_type=media_type))

        parts.append(types.Part.from_text(text=request.prompt))
        return [types.Content(role="user", parts=parts)]

    # Geteilt ueber alle Instanzen - siehe __init__.
    _caches: dict = {}
    _cache_lock = threading.Lock()

    def _cached_system(self, model: str, system: str):
        """
        Legt den System-Prompt einmalig als CachedContent an und liefert
        seinen Namen. None, wenn Caching hier nicht moeglich ist.

        Scheitern ist ausdruecklich KEIN Fehler: Es gibt Mindestgroessen je
        Modell, nicht jedes Modell unterstuetzt Caching, und ein abgelaufener
        Cache ist normal. In all diesen Faellen laeuft der Aufruf wie vorher
        weiter - nur teurer. Ein fehlgeschlagener Spar-Versuch darf keinen
        bezahlten Lauf abbrechen.

        Der negative Fall wird ebenfalls gemerkt (None im dict), damit nicht
        bei jedem der ~190 Requests ein neuer Anlauf ans Netz geht.
        """
        schluessel = (model, hashlib.sha256(system.encode("utf-8")).hexdigest())

        with self._cache_lock:
            if schluessel in self._caches:
                return self._caches[schluessel]

            try:
                cache = self._client.caches.create(
                    model=model,
                    config=self._types.CreateCachedContentConfig(
                        system_instruction=system,
                        ttl=f"{config.CACHE_TTL_SEKUNDEN}s",
                        display_name="assay-pdfextract",
                    ),
                )
                self._caches[schluessel] = cache.name
                n = getattr(getattr(cache, "usage_metadata", None),
                            "total_token_count", None)
                logging.info(
                    f"     💾 System-Prompt gecacht ({n:,} Token, {model})"
                    if n else f"     💾 System-Prompt gecacht ({model})"
                )
            except Exception as exc:
                self._caches[schluessel] = None
                logging.warning(
                    f"     ⚠️ Caching nicht moeglich ({model}): "
                    f"{str(exc)[:120]} - Lauf geht ungecacht weiter"
                )

            return self._caches[schluessel]

    def _config(self, request: LLMRequest, force_no_effort: bool = False):
        types = self._types

        kwargs: dict = {
            "response_mime_type": "application/json",
            "response_schema": request.schema,
            "max_output_tokens": request.max_tokens,
        }

        if request.system:
            # cached_content und system_instruction schliessen einander aus -
            # die API lehnt beides gleichzeitig ab. Gelingt der Cache nicht,
            # faellt _cached_system() auf None zurueck und der Prompt geht
            # wie bisher ungecacht mit.
            cache_name = self._cached_system(request.model, request.system)
            if cache_name:
                kwargs["cached_content"] = cache_name
            else:
                kwargs["system_instruction"] = request.system

        if request.effort and not force_no_effort:
            level = self._EFFORT_LEVEL.get(request.effort.lower())
            if level:
                kwargs["thinking_config"] = types.ThinkingConfig(thinking_level=level)
            else:
                logging.warning(
                    f"     ⚠️ Unbekannter effort '{request.effort}' - "
                    f"Modell-Default wird verwendet."
                )

        # Bildaufloesung wirkt direkt auf die Bildtokens und damit auf die
        # Lesbarkeit handschriftlicher Ziffern. Nur bei Bildern setzen.
        if request.has_images:
            kwargs["media_resolution"] = (
                f"MEDIA_RESOLUTION_{config.GEMINI_MEDIA_RESOLUTION.upper()}"
            )

        return types.GenerateContentConfig(**kwargs)

    # --- Auswertung --------------------------------------------------

    def _parse(self, response, model_cls):
        """
        Validiert die Antwort gegen das Pydantic-Schema.

        Prueft zuerst Sperre und Abbruchgrund: bei blockierter Anfrage ist
        candidates leer, ein direkter Zugriff wuerde abstuerzen.
        """
        feedback = getattr(response, "prompt_feedback", None)
        block_reason = getattr(feedback, "block_reason", None)
        if block_reason:
            raise RuntimeError(
                f"Anfrage wurde blockiert (block_reason={block_reason}). "
                f"Dokument manuell pruefen."
            )

        candidates = response.candidates or []
        if not candidates:
            raise RuntimeError("Antwort enthielt keinen Kandidaten.")

        reason = candidates[0].finish_reason
        reason_name = getattr(reason, "name", None) or (str(reason) if reason else "")

        if reason_name == "MAX_TOKENS":
            raise RuntimeError(
                "Antwort wurde abgeschnitten (finish_reason=MAX_TOKENS). Bei "
                "Gemini zaehlen die Denk-Token gegen max_output_tokens: "
                "config.MAX_TOKENS_EXTRACT erhoehen, config.EFFORT_EXTRACT "
                "senken oder config.PAGES_PER_REQUEST verringern."
            )

        if reason_name in self._BLOCKED:
            raise RuntimeError(
                f"Anfrage wurde abgelehnt (finish_reason={reason_name}). "
                f"Dokument manuell pruefen."
            )

        text = response.text
        if not text:
            raise RuntimeError("Antwort enthielt keinen Textblock.")

        return model_cls.model_validate_json(text)

    def _usage(self, response):
        """
        Token-Verbrauch eines Aufrufs.

        thoughts_token_count gehoert in 'output': Denk-Token werden als Output
        abgerechnet. Ohne sie waere das Kostenprotokoll systematisch zu
        niedrig - bei effort=high um ein Vielfaches.

        Sie stehen ZUSAETZLICH getrennt in 'thinking', und das ist keine
        Buchhaltung, sondern die Messgroesse hinter EFFORT_EXTRACT: der Lauf
        ist ausgabegebunden, und am Bestand entfielen rund drei Viertel der
        Ausgabemenge auf das Denken (changes.log [22]). Solange die Zahl nur
        in 'output' aufgeht, laesst sich eine Absenkung des efforts nur
        schaetzen statt messen (Regel 7).

        'thinking' ist eine Teilmenge von 'output', kein Summand daneben.
        Wer beide addiert, zaehlt doppelt.
        """
        u = getattr(response, "usage_metadata", None)
        if u is None:
            return {"input": 0, "output": 0, "thinking": 0,
                    "cache_write": 0, "cache_read": 0}

        candidates = u.candidates_token_count or 0
        thoughts = u.thoughts_token_count or 0

        return {
            # enthaelt bei Gemini die gelesenen Cache-Token mit
            "input": u.prompt_token_count or 0,
            "output": candidates + thoughts,
            "thinking": thoughts,
            # Gemini cacht implizit - einen bezahlten Schreibvorgang gibt es nicht
            "cache_write": 0,
            "cache_read": u.cached_content_token_count or 0,
        }

    # --- Oeffentliche Schnittstelle ----------------------------------

    def run(self, request: LLMRequest):
        """Fuehrt einen Aufruf aus und liefert (Pydantic-Ergebnis, usage)."""
        seiten = request.page_numbers or []
        beschreibung = f"Seiten {seiten}" if seiten else request.model

        try:
            response = mit_wiederholung(
                lambda: self._client.models.generate_content(
                    model=request.model,
                    contents=self._contents(request),
                    config=self._config(request),
                ),
                beschreibung=beschreibung,
            )
        except Exception as exc:
            # Nicht jedes Gemini-Modell kennt thinking_config (z.B.
            # gemini-2.5-flash-lite) - die API sagt das explizit per 400
            # INVALID_ARGUMENT, statt den Parameter still zu ignorieren.
            # Ohne diesen Fang wuerde EFFORT_EXTRACT="high" (der Default)
            # jeden Request an einem solchen Modell zum Absturz bringen.
            if request.effort and "thinking" in str(getattr(exc, "message", "")).lower():
                logging.warning(
                    f"     ⚠️ Modell '{request.model}' unterstuetzt effort/"
                    f"thinking_level nicht - Wiederholung ohne. "
                    f"config.EFFORT_EXTRACT wirkt fuer dieses Modell nicht."
                )
                response = mit_wiederholung(
                    lambda: self._client.models.generate_content(
                        model=request.model,
                        contents=self._contents(request),
                        config=self._config(request, force_no_effort=True),
                    ),
                    beschreibung=beschreibung,
                )
            else:
                raise

        return self._parse(response, request.schema), self._usage(response)

    def count_input_tokens(self, request: LLMRequest) -> int:
        """
        Exakte Input-Token eines Requests. Kostenlos.

        Zaehlt keine Denk- und Ausgabetoken - die kennt erst der Lauf.

        Der System-Prompt wird als zusaetzlicher Textblock MITGEZAEHLT, statt
        ihn ueber CountTokensConfig.system_instruction zu uebergeben: dieser
        Parameter existiert nur in der Vertex-/Enterprise-Variante und wirft
        in der Developer-API (das ist der Fall bei einem Schluessel aus
        GOOGLE_API_KEY) einen ValueError. Beim eigentlichen Aufruf
        generate_content ist system_instruction dagegen in beiden Varianten
        zulaessig - nur das Zaehlen kennt ihn nicht.

        Der Unterschied betraegt die wenigen Token der Rollenmarkierung; die
        Schaetzung bleibt damit belastbar. Sie liegt eher minimal zu hoch als
        zu niedrig, was fuer eine Kostenschaetzung die richtige Richtung ist.
        """
        counted = mit_wiederholung(
            lambda: self._client.models.count_tokens(
                model=request.model,
                contents=self._count_contents(request),
            ),
            beschreibung="count_tokens",
        )
        return counted.total_tokens or 0

    def _count_contents(self, request: LLMRequest):
        """
        Inhalte fuer count_tokens: wie beim echten Aufruf, aber mit dem
        System-Prompt als vorangestelltem Textblock. Eigene Methode, damit
        sich die Zusammensetzung ohne Netzaufruf pruefen laesst.
        """
        types = self._types
        contents = self._contents(request)

        if request.system:
            return [
                types.Content(
                    role="user", parts=[types.Part.from_text(text=request.system)]
                )
            ] + contents

        return contents

    def pricing(self, model: str):
        return _pricing_lookup(type(self), model)


# ====================================================================
# OpenAI
# ====================================================================

class OpenAIBackend:
    """
    OpenAI ueber client.chat.completions.create.

    Structured Outputs laufen ueber response_format={"type": "json_schema",
    ...}, strict=True. Die API verlangt dafuer additionalProperties=false
    und alle Felder in required - siehe _strictify_schema() im Modulkopf.

    reasoning_effort wird NUR bei der o-/gpt-5-Modellreihe gesetzt (siehe
    config._reasoning_model): gpt-4o-mini kennt den Parameter nicht und
    wuerde mit einem Fehler abbrechen. temperature bleibt aus demselben
    Grund wie bei Gemini unveraendert - die Reihe akzeptiert dort ohnehin
    nur den Default 1.0.
    """

    name = "openai"
    key_env_names = ("OPENAI_API_KEY",)
    key_env = "OPENAI_API_KEY"
    package = "openai"

    # $ pro 1 Mio Token, Stand 2026-08. Nur Modelle mit belegtem Preis stehen
    # hier - ein fehlender Eintrag (z.B. gpt-5-mini) faellt bewusst NICHT auf
    # eine geratene Zahl zurueck, sondern auf PRICING_DEFAULT mit Warnung
    # (siehe _pricing_lookup): eine erfundene Zahl waere eine Kostenschaetzung,
    # die falsch sein kann, ohne dass es auffiele (Regel 7).
    PRICING = {
        "gpt-4o-mini": (0.15, 0.60),
    }
    PRICING_DEFAULT = (0.15, 0.60)

    # Modelle, die reasoning_effort verstehen. Bei einer neuen Reihe hier UND
    # in config._reasoning_model nachziehen.
    _REASONING_PREFIXES = ("o1", "o3", "o4", "gpt-5")
    _EFFORT_LEVELS = {"minimal", "low", "medium", "high"}

    # Grobe Naeherung fuer eine Seite im Vision-Pfad bei "high" Detailgrad -
    # OpenAI zaehlt Bildtoken nach einem Kachel-Schema, das von den
    # tatsaechlichen Pixelmassen abhaengt, die request.images (bytes,
    # media_type) nicht mitfuehrt. UNGEMESSEN, wie OUTPUT_RATIO_ESTIMATE eine
    # bewusste, klar benannte Schaetzung statt einer vorgetaeuschten Genauigkeit.
    _IMAGE_TOKENS_ESTIMATE = 1100

    def __init__(self):
        import openai

        self._openai = openai
        self._client = openai.OpenAI()

    def _is_reasoning_model(self, model: str) -> bool:
        return model.lower().startswith(self._REASONING_PREFIXES)

    # --- Uebersetzung ------------------------------------------------

    def _messages(self, request: LLMRequest) -> list:
        content: List[dict] = []

        for idx, (data, media_type) in enumerate(request.images):
            content.append({"type": "text", "text": request.seitenmarke(idx)})
            b64 = base64.standard_b64encode(data).decode("utf-8")
            content.append({
                "type": "image_url",
                "image_url": {"url": f"data:{media_type};base64,{b64}", "detail": "high"},
            })

        content.append({"type": "text", "text": request.prompt})

        messages = []
        if request.system:
            messages.append({"role": "system", "content": request.system})
        messages.append({"role": "user", "content": content})
        return messages

    def _params(self, request: LLMRequest) -> dict:
        schema = _strictify_schema(request.schema.model_json_schema())

        params: dict = {
            "model": request.model,
            "messages": self._messages(request),
            "max_completion_tokens": request.max_tokens,
            "response_format": {
                "type": "json_schema",
                "json_schema": {
                    "name": request.schema.__name__,
                    "strict": True,
                    "schema": schema,
                },
            },
        }

        if request.effort and self._is_reasoning_model(request.model):
            level = request.effort.lower()
            if level in self._EFFORT_LEVELS:
                params["reasoning_effort"] = level
            else:
                logging.warning(
                    f"     ⚠️ Unbekannter effort '{request.effort}' - "
                    f"Modell-Default wird verwendet."
                )

        return params

    # --- Auswertung --------------------------------------------------

    def _parse(self, response, model_cls):
        choice = response.choices[0]
        finish = choice.finish_reason

        if finish == "length":
            raise RuntimeError(
                "Antwort wurde abgeschnitten (finish_reason=length). "
                "config.MAX_TOKENS_EXTRACT erhoehen, config.EFFORT_EXTRACT "
                "senken oder config.PAGES_PER_REQUEST verringern."
            )

        if finish == "content_filter":
            raise RuntimeError(
                "Anfrage wurde durch den Content-Filter abgelehnt "
                "(finish_reason=content_filter). Dokument manuell pruefen."
            )

        text = choice.message.content
        if not text:
            raise RuntimeError("Antwort enthielt keinen Textblock.")

        return model_cls.model_validate_json(text)

    def _usage(self, response):
        u = response.usage

        reasoning = 0
        details = getattr(u, "completion_tokens_details", None)
        if details is not None:
            reasoning = getattr(details, "reasoning_tokens", 0) or 0

        cached = 0
        prompt_details = getattr(u, "prompt_tokens_details", None)
        if prompt_details is not None:
            cached = getattr(prompt_details, "cached_tokens", 0) or 0

        return {
            # completion_tokens enthaelt Denk-Token bereits mit (analog Gemini)
            "input": u.prompt_tokens,
            "output": u.completion_tokens,
            "thinking": reasoning,
            # OpenAI cacht implizit wie Gemini - kein separater Schreibvorgang
            "cache_write": 0,
            "cache_read": cached,
        }

    # --- Oeffentliche Schnittstelle ----------------------------------

    def _call(self, params: dict):
        try:
            return self._client.chat.completions.create(**params)
        except self._openai.APIStatusError as exc:
            # exc.code ist bei OpenAI ein String aus dem Fehler-JSON
            # ("rate_limit_exceeded", ...), mit_wiederholung() erwartet
            # dagegen den HTTP-Status wie bei den anderen Backends.
            exc.code = exc.status_code
            raise

    def run(self, request: LLMRequest):
        params = self._params(request)
        seiten = request.page_numbers or []

        response = mit_wiederholung(
            lambda: self._call(params),
            beschreibung=f"Seiten {seiten}" if seiten else request.model,
        )
        return self._parse(response, request.schema), self._usage(response)

    def count_input_tokens(self, request: LLMRequest) -> int:
        """
        Naeherung der Input-Token, kostenlos.

        Text ueber tiktoken exakt (o200k_base, wenn das Modell selbst nicht
        bekannt ist), Bilder ueber _IMAGE_TOKENS_ESTIMATE je Seite - siehe
        dessen Docstring zur Unsicherheit.
        """
        text = request.prompt + (request.system or "")

        try:
            import tiktoken
            try:
                enc = tiktoken.encoding_for_model(request.model)
            except KeyError:
                enc = tiktoken.get_encoding("o200k_base")
            text_tokens = len(enc.encode(text))
        except ImportError:
            # ~4 Zeichen/Token, OpenAIs eigene Faustregel - ohne tiktoken
            # (pip install tiktoken) bleibt es bei dieser Naeherung.
            text_tokens = len(text) // 4

        return text_tokens + len(request.images) * self._IMAGE_TOKENS_ESTIMATE

    def pricing(self, model: str):
        return _pricing_lookup(type(self), model)


# ====================================================================
# Ollama (lokal)
# ====================================================================

class OllamaBackend:
    """
    Lokales Modell ueber einen laufenden Ollama-Server (client.chat).

    Kostenlos, deshalb PRICING = (0.0, 0.0) fest statt einer Preistabelle -
    es gibt hier nichts zu verwechseln.

    format=<JSON-Schema> ist Ollamas natives Structured-Output-Feature
    (kein eigener Schema-Umbau noetig wie bei OpenAI). Kleinere
    lokale Modelle halten sich daran unzuverlaessiger als die Cloud-Anbieter;
    _parse() faengt deshalb zusaetzlich Markdown-umschlossenes JSON ab, bevor
    es endgueltig scheitert.

    Vision: request.images geht als rohe Bytes in Message.images - siehe
    Modul-Docstring zur UNGEPRUEFTEN Vision-Faehigkeit des konfigurierten
    Modells.
    """

    name = "ollama"
    key_env_names = ()
    key_env = "kein Schluessel noetig (lokaler Ollama-Server, `ollama serve`)"
    package = "ollama"

    PRICING = {}
    PRICING_DEFAULT = (0.0, 0.0)

    # Ollamas think-Parameter kennt dieselben Stufen wie thinking_config bei
    # Gemini, aber kein 'minimal' - dort faellt effort="minimal" auf 'low'.
    _THINK_LEVELS = {"low": "low", "medium": "medium", "high": "high", "minimal": "low"}

    def __init__(self):
        import ollama

        self._ollama = ollama
        self._client = ollama.Client()

    # --- Uebersetzung ------------------------------------------------

    def _messages(self, request: LLMRequest) -> list:
        seiten_text = "\n".join(
            request.seitenmarke(idx) for idx in range(len(request.images))
        )
        user_text = f"{seiten_text}\n\n{request.prompt}" if seiten_text else request.prompt

        user_msg: dict = {"role": "user", "content": user_text}
        if request.images:
            user_msg["images"] = [data for data, _media_type in request.images]

        messages = []
        if request.system:
            messages.append({"role": "system", "content": request.system})
        messages.append(user_msg)
        return messages

    def _params(self, request: LLMRequest) -> dict:
        params: dict = {
            "model": request.model,
            "messages": self._messages(request),
            "format": request.schema.model_json_schema(),
            "options": {"num_predict": request.max_tokens},
        }

        if request.effort:
            level = self._THINK_LEVELS.get(request.effort.lower())
            if level:
                params["think"] = level
            else:
                logging.warning(
                    f"     ⚠️ Unbekannter effort '{request.effort}' - "
                    f"Modell-Default wird verwendet."
                )

        return params

    # --- Auswertung --------------------------------------------------

    def _parse(self, response, model_cls):
        if response.done_reason == "length":
            raise RuntimeError(
                "Antwort wurde abgeschnitten (done_reason=length). "
                "config.MAX_TOKENS_EXTRACT erhoehen oder "
                "config.PAGES_PER_REQUEST verringern."
            )

        text = response.message.content
        if not text:
            raise RuntimeError("Antwort enthielt keinen Textblock.")

        try:
            return model_cls.model_validate_json(text)
        except Exception:
            pass

        # Kleinere Modelle haengen gelegentlich Markdown-Zaeune oder Fliesstext
        # um das JSON, obwohl format=<schema> gesetzt war.
        import re
        match = re.search(r"\{[\s\S]*\}", text)
        if not match:
            raise RuntimeError(
                "Antwort enthielt kein auswertbares JSON (auch nicht in "
                "einem Markdown-Block)."
            )
        return model_cls.model_validate_json(match.group(0))

    def _usage(self, response):
        return {
            "input": response.prompt_eval_count or 0,
            "output": response.eval_count or 0,
            # Ollama trennt Denk-Content in message.thinking, aber ohne
            # eigene Tokenzahl - hier ungemessen.
            "thinking": 0,
            "cache_write": 0,
            "cache_read": 0,
        }

    # --- Oeffentliche Schnittstelle ----------------------------------

    def _call(self, params: dict):
        try:
            return self._client.chat(**params)
        except self._ollama.ResponseError as exc:
            exc.code = exc.status_code
            raise

    def run(self, request: LLMRequest):
        params = self._params(request)
        seiten = request.page_numbers or []

        response = mit_wiederholung(
            lambda: self._call(params),
            beschreibung=f"Seiten {seiten}" if seiten else request.model,
        )
        return self._parse(response, request.schema), self._usage(response)

    def count_input_tokens(self, request: LLMRequest) -> int:
        """
        Naeherung, kostenlos ohnehin: Ollama bietet keine count_tokens-
        Schnittstelle. ~4 Zeichen/Token, kein Bildaufschlag - anders als bei
        OpenAI/Gemini nicht kalibriert, aber bei PRICING=(0.0, 0.0) wirkt sich
        die Ungenauigkeit auf keine Kostenzahl aus.
        """
        text = request.prompt + (request.system or "")
        return len(text) // 4

    def pricing(self, model: str):
        return self.PRICING_DEFAULT


# ====================================================================
# Claude (Anthropic)
# ====================================================================

class ClaudeBackend:
    """
    Claude API ueber client.messages.stream (seit 2026-12-10).

    Anlass: Das Willkommensguthaben neuer Google-Konten bezahlt seit dem
    16.11.2026 keine Gemini-Aufrufe mehr (siehe analysis/skills/
    claude_skill.py), und der neue Prototyp sieht Claude als ersten
    Anbieter vor. Modellwahl, Schluessel und Preise sind dieselben wie dort.

    Structured Outputs laufen ueber output_format=<Pydantic-Modell>. Das SDK
    baut daraus das JSON-Schema fuer output_config.format und laesst dabei
    weg, was die API nicht kennt (Laengen-, Zahlengrenzen); geprueft wird das
    dann hier beim model_validate_json. Ein eigener Umbau wie
    _strictify_schema() entfaellt.

    Gestreamt wird, weil MAX_TOKENS_EXTRACT bei 64000 liegt: ohne Streaming
    lehnt das SDK so grosse Antworten wegen seiner Zeitgrenze ab.

    Denken: adaptiv, die Tiefe kommt aus effort (output_config.effort). Ein
    Abschalten lehnen Opus 5.5 und Sonnet 5.5 ohnehin ab; fuer die Extraktion
    ist es auch nicht gewollt (siehe EFFORT_EXTRACT in config.py).
    Denk-Token stecken in output_tokens, getrennt weist die API sie nicht
    aus - usage['thinking'] bleibt deshalb 0.

    Der Systemprompt ist mit cache_control markiert. Er ist bei jedem
    Seitenpaket gleich, ab dem zweiten Paket kostet er nur ein Zehntel.

    Bei Opus 5.5, Sonnet 5.5 und Fable 5.x springt auf eine Verweigerung
    (stop_reason refusal) serverseitig ein Ersatzmodell ein
    (fallbacks="default"). Haiku kennt das nicht; dort bricht das Paket mit
    einer klaren Meldung ab.

    Kein temperature: ab API-Version 2026-10-21 lehnen alle Modelle andere
    Werte als den Standard ab.
    """

    name = "claude"
    key_env_names = ("ANTHROPIC_API_KEY",)
    key_env = "ANTHROPIC_API_KEY (oder `ant auth login`)"
    package = "anthropic"

    # $ pro 1 Mio Token, Stand 2026-12 (gleich ClaudeSkill.PRICE_PER_TOKEN).
    # Cache schreiben 1,25 x, Cache lesen 0,1 x Eingabe - die Schaetzung
    # rechnet bewusst ohne Cache-Rabatt, sie bleibt damit eine Obergrenze.
    PRICING = {
        "claude-haiku-5-5": (0.10, 0.50),
        "claude-sonnet-5-5": (2.00, 10.00),
        "claude-opus-5-5": (4.00, 20.00),
    }
    PRICING_DEFAULT = (4.00, 20.00)

    _EFFORT_LEVELS = {"minimal": "low", "low": "low", "medium": "medium",
                      "high": "high", "xhigh": "xhigh", "max": "max"}

    # Modelle mit serverseitigem Ersatz bei einer Verweigerung.
    _FALLBACK_PREFIXES = ("claude-opus-5-5", "claude-sonnet-5-5", "claude-fable-5")
    _FALLBACK_BETA = "server-side-fallback-2026-07-01"

    # Naeherung, nur wenn count_tokens nicht erreichbar ist: ein Seitenbild
    # in voller Aufloesung. UNGEMESSEN, wie bei OpenAI eine benannte Schaetzung.
    _IMAGE_TOKENS_ESTIMATE = 1600

    def __init__(self):
        import anthropic
        from assay.core.config import settings as core_settings

        self._anthropic = anthropic
        key = None
        if core_settings.anthropic_api_key:
            key = core_settings.anthropic_api_key.get_secret_value() or None
        # Ohne Schluessel in core/.env sucht das SDK selbst: ANTHROPIC_API_KEY
        # in der Umgebung, dann die Anmeldung aus `ant auth login`.
        self._client = (anthropic.Anthropic(api_key=key, max_retries=config.MAX_RETRIES)
                        if key else anthropic.Anthropic(max_retries=config.MAX_RETRIES))

    # --- Uebersetzung ------------------------------------------------

    def _content(self, request: LLMRequest) -> list:
        content: List[dict] = []
        for idx, (data, media_type) in enumerate(request.images):
            content.append({"type": "text", "text": request.seitenmarke(idx)})
            content.append({
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": media_type,
                    "data": base64.standard_b64encode(data).decode("utf-8"),
                },
            })
        content.append({"type": "text", "text": request.prompt})
        return content

    def _system(self, request: LLMRequest):
        if not request.system:
            return None
        return [{"type": "text", "text": request.system,
                 "cache_control": {"type": "ephemeral"}}]

    def _params(self, request: LLMRequest) -> dict:
        params: dict = {
            "model": request.model,
            "max_tokens": request.max_tokens,
            "messages": [{"role": "user", "content": self._content(request)}],
            "thinking": {"type": "adaptive"},
            "output_format": request.schema,
        }
        system = self._system(request)
        if system:
            params["system"] = system

        if request.effort:
            level = self._EFFORT_LEVELS.get(request.effort.lower())
            if level:
                params["output_config"] = {"effort": level}
            else:
                logging.warning(
                    f"     ⚠️ Unbekannter effort '{request.effort}' - "
                    f"Modell-Default wird verwendet."
                )
        return params

    def _mit_ersatzmodell(self, model: str) -> bool:
        return model.lower().startswith(self._FALLBACK_PREFIXES)

    # --- Auswertung --------------------------------------------------

    def _parse(self, response, model_cls):
        grund = response.stop_reason

        if grund == "max_tokens":
            raise RuntimeError(
                "Antwort wurde abgeschnitten (stop_reason=max_tokens). "
                "config.MAX_TOKENS_EXTRACT erhoehen, config.EFFORT_EXTRACT "
                "senken oder config.PAGES_PER_REQUEST verringern."
            )

        if grund == "refusal":
            details = getattr(response, "stop_details", None)
            kategorie = getattr(details, "category", None) if details else None
            raise RuntimeError(
                f"Anfrage wurde vom Modell abgelehnt (stop_reason=refusal, "
                f"Kategorie {kategorie}). Dokument manuell pruefen."
            )

        text = "".join(b.text for b in response.content
                       if getattr(b, "type", "") == "text")
        if not text:
            raise RuntimeError("Antwort enthielt keinen Textblock.")

        return model_cls.model_validate_json(text)

    def _usage(self, response):
        u = response.usage
        neu = getattr(u, "input_tokens", 0) or 0
        geschrieben = getattr(u, "cache_creation_input_tokens", 0) or 0
        gelesen = getattr(u, "cache_read_input_tokens", 0) or 0
        return {
            # 'input' enthaelt wie bei Gemini die Cache-Token mit
            "input": neu + geschrieben + gelesen,
            # output_tokens enthaelt die Denk-Token bereits
            "output": getattr(u, "output_tokens", 0) or 0,
            "thinking": 0,
            "cache_write": geschrieben,
            "cache_read": gelesen,
        }

    # --- Oeffentliche Schnittstelle ----------------------------------

    def _call(self, params: dict):
        try:
            if self._mit_ersatzmodell(params["model"]):
                with self._client.beta.messages.stream(
                    **params, betas=[self._FALLBACK_BETA], fallbacks="default"
                ) as stream:
                    return stream.get_final_message()
            with self._client.messages.stream(**params) as stream:
                return stream.get_final_message()
        except self._anthropic.BadRequestError as exc:
            # Leeres Guthaben meldet die API als 400 - Warten hilft nicht,
            # der ganze Lauf soll stehen bleiben (wie bei Gemini "limit: 0").
            if "credit balance" in str(exc).lower():
                raise QuotaAusgeschoepft(
                    f"Guthaben der Claude API aufgebraucht ({params['model']}): "
                    f"{str(exc)[:300]}"
                ) from exc
            raise

    def run(self, request: LLMRequest):
        params = self._params(request)
        seiten = request.page_numbers or []

        # Drosselung und Serverfehler wiederholt schon das SDK
        # (max_retries=config.MAX_RETRIES, mit retry-after). mit_wiederholung
        # faengt darueber hinaus nur abgerissene Verbindungen.
        response = mit_wiederholung(
            lambda: self._call(params),
            beschreibung=f"Seiten {seiten}" if seiten else request.model,
        )
        return self._parse(response, request.schema), self._usage(response)

    def count_input_tokens(self, request: LLMRequest) -> int:
        """
        Input-Token ueber count_tokens - kostenlos, braucht aber Zugang und
        Netz. Ohne beides: ~3 Zeichen/Token (Claude zaehlt deutschen Text in
        mehr Token als Gemini) und _IMAGE_TOKENS_ESTIMATE je Seitenbild.
        """
        try:
            kwargs: dict = {
                "model": request.model,
                "messages": [{"role": "user", "content": self._content(request)}],
            }
            system = self._system(request)
            if system:
                kwargs["system"] = system
            return self._client.messages.count_tokens(**kwargs).input_tokens
        except Exception as exc:
            logging.warning(
                f"     ⚠️ count_tokens nicht erreichbar ({type(exc).__name__}) - "
                f"grobe Naeherung statt Zaehlung."
            )
            text = request.prompt + (request.system or "")
            return len(text) // 3 + len(request.images) * self._IMAGE_TOKENS_ESTIMATE

    def pricing(self, model: str):
        return _pricing_lookup(type(self), model)


# ====================================================================
# Auswahl
# ====================================================================

def _pricing_lookup(backend_cls, model: str):
    """
    Preis je 1 Mio Token fuer ein Modell.

    Ein unbekanntes Modell darf nicht still auf den Standardwert fallen: die
    Kostenschaetzung waere dann falsch, ohne dass es jemand bemerkt. Der
    haeufigste Fall ist eine geaenderte Preview-ID.
    """
    price = backend_cls.PRICING.get(model)
    if price is None:
        logging.warning(
            f"⚠️ Kein Preis fuer Modell '{model}' hinterlegt - die Schaetzung "
            f"rechnet ersatzweise mit {backend_cls.PRICING_DEFAULT[0]}/"
            f"{backend_cls.PRICING_DEFAULT[1]} $ je Mio Token. Preis in "
            f"llm_backend.{backend_cls.__name__}.PRICING ergaenzen."
        )
        return backend_cls.PRICING_DEFAULT
    return price


_BACKENDS = {
    "gemini": GeminiBackend,
    "openai": OpenAIBackend,
    "ollama": OllamaBackend,
    "claude": ClaudeBackend,
}


def get_backend(name: Optional[str] = None):
    """
    Liefert das konfigurierte Modell-Backend.

    Fehlt das SDK, wird der Installationsbefehl genannt statt eines nackten
    ImportError - der haeufigste Fehler beim Wechsel des Anbieters.
    """
    name = (name or config.LLM_PROVIDER).lower()

    if name not in _BACKENDS:
        raise ValueError(
            f"Unbekannter LLM-Anbieter '{name}'. "
            f"Verfuegbar: {', '.join(sorted(_BACKENDS))}"
        )

    cls = _BACKENDS[name]
    try:
        return cls()
    except ImportError as exc:
        raise RuntimeError(
            f"Das SDK fuer '{name}' fehlt ({exc}). "
            f"Installation: pip install {cls.package}"
        ) from exc


def pricing_table(name: Optional[str] = None) -> dict:
    """Preistabelle eines Anbieters, ohne dass ein Client erzeugt wird."""
    name = (name or config.LLM_PROVIDER).lower()
    return dict(_BACKENDS[name].PRICING)


def key_env_of(name: Optional[str] = None) -> str:
    """
    Umgebungsvariable mit dem Schluessel als Fliesstext - fuer Hinweise, ohne
    dass ein Client erzeugt (und damit ein Schluessel verlangt) wird.
    """
    name = (name or config.LLM_PROVIDER).lower()
    cls = _BACKENDS.get(name)
    return cls.key_env if cls else "API-Schluessel"


