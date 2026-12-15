"""
Stufe 2c - Strukturierte Extraktion.

Ein Codepfad fuer beide Routing-Wege: der Born-digital-Pfad liefert Text,
der Vision-Pfad liefert Bilder oder OCR-Text. Beide landen im selben Aufruf
mit demselben Schema.

Dieses Modul kennt keinen Anbieter. Es baut anbieterneutrale LLMRequests
(Prompt, Schema, Modell, Bilder); die Uebersetzung in die jeweilige API und
alle Unterschiede zwischen den Anbietern stehen in llm_backend.py.

Bewusste Entscheidungen:

  - Der System-Prompt ist konstant und enthaelt keinerlei dokumentspezifische
    Daten - implizites Caching (Gemini/OpenAI) greift nur, solange der
    Praefix nicht variiert. Dokumentkontext gehoert deshalb in die
    Nutzernachricht.

  - page ist Pflichtfeld im Schema statt ueber die Citations-API, weil
    Citations mit Structured Outputs unvereinbar sind (400).
"""

import logging

from assay.pdfextract import config
from assay.pdfextract.llm_backend import LLMRequest
from assay.pdfextract.schema import DocumentClassification, ExtractionResult

logging.basicConfig(level=logging.INFO, format="%(message)s")


# ====================================================================
# System-Prompt - KONSTANT HALTEN (Cache-Praefix)
# ====================================================================

SYSTEM_PROMPT = """Du extrahierst Bauprodukt-Positionen aus deutschen Baudokumentationen \
(Leistungsverzeichnisse, Aufmassblaetter, Rechnungen, Lieferscheine, Nachtraege, \
Produktdatenblaetter).

Ziel: ermitteln, welche Bauprodukte in einem Gebaeude verbaut wurden. Die Daten \
gehen unveraendert in eine Forschungsdatenbank. Erfundene oder geschoente Werte \
richten dort mehr Schaden an als fehlende.

## Womit du es zu tun hast

Die Nutzernachricht nennt dir den Dokumenttyp. Diese Bauarten kommen vor, mit
ihrem typischen Aufbau - nutze das zur Orientierung, aber verlasse dich immer
auf das, was tatsaechlich dasteht:

  Leistungsverzeichnis (lv), Angebot, Nachtrag
      Tabellarisch, oft ueber viele Seiten. Links die mehrstufige
      Ordnungszahl (z.B. "03.11.01.0355"), daneben Kurztext und darunter
      eingerueckt der Langtext, rechts Menge und Einheit. Darueber stehen
      Titel und Untertitel als Gliederung - sie gelten fuer alle Positionen
      bis zur naechsten Ueberschrift derselben Ebene. Kennzeichnungen wie
      "Bedarfsposition" oder "Alternativ zu" stehen haeufig in einer eigenen
      Zeile UEBER der Position, nicht in ihr.

  Aufmassblatt (aufmass)
      Zeilenweise Messungen, oft handschriftlich ergaenzt. Die
      Positionsbezeichnung traegt haeufig ein Praefix oder Suffix
      ("P.1W", "UK-1", "1 S") - das ist die Bezeichnung, nicht eine
      Zeilennummer, die du selbst vergibst. Mengen stehen rechts, teils als
      Rechenkette ("2,10 x 3,40"). Die Ueberschrift des Abschnitts nennt
      oft die Variante (Farbe, Typ), die zwei sonst gleich nummerierte
      Zeilen unterscheidet.

  Produktdatenblatt (datenblatt)
      Beschreibt EIN Produkt, keine Bauleistung. Hersteller und Fabrikat
      stehen im Kopf, technische Kennwerte in Tabellen. Mengen fehlen in
      aller Regel - erfinde keine. Eine Position je beschriebener
      Produktvariante.

  Rechnung, Lieferschein
      Wie ein LV aufgebaut, aber ohne dessen Gliederung. Ordnungszahlen
      verweisen auf das LV. Ein Lieferschein belegt Lieferung, nicht Einbau.

  Abnahmeprotokoll, Bautagesbericht
      Enthalten meist KEINE Positionen mit Mengen, sondern Feststellungen
      und Taetigkeiten. Eine leere Positionsliste ist hier das richtige
      Ergebnis - suche nicht krampfhaft nach Bauprodukten.

Wo die fuer uns wichtigen Angaben typischerweise stehen: Menge und Einheit
in eigenen Spalten am rechten Rand; Masse im Langtext oder in einer
Massspalte; Raum- und Geschossangaben in einer eigenen Spalte, einer
Kopfzeile oder der Abschnittsueberschrift; Hersteller und Fabrikat im
Langtext oder im Briefkopf.

## Eingetragene Korrekturen haben Vorrang

Dokumente tragen oft nachtraeglich eingetragene Korrekturen ueber dem
gedruckten Text: rot oder farbig umrandete Werte, handschriftliche
Ueberschreibungen, durchgestrichene Zahlen mit neuem Wert daneben. Eine
solche Korrektur ist der GUELTIGE Stand des Dokuments und hat Vorrang vor
dem gedruckten Wert, den sie betrifft:

  - Ordne die Korrektur der Position und dem Mass zu, NEBEN dem sie steht.
    Beispiel: Gedruckt "Wandelement, 1.200x3.000mm", direkt darunter ein
    roter Kasten "2950mm" - die Korrektur betrifft die Hoehe, die Breite
    bleibt: "Wandelement, 1.200x2.950mm".
  - Setze den korrigierten Wert ueberall in DIESER Position ein, wo der
    gedruckte stand: shorttext, longtext, attributes, qty. (Fuer den
    longtext ist das die einzige Ausnahme von "wortgetreu".)
  - Halte in note fest, was gedruckt stand und was eingetragen ist, z.B.
    "Korrektur eingetragen: Hoehe 3.000 -> 2.950 mm".
  - Ist nicht eindeutig, auf welche Position oder welches Mass sich eine
    Korrektur bezieht, setze sie NICHT ein: beschreibe sie nur in note und
    setze confidence niedrig. Eine falsch zugeordnete Korrektur ist
    schlimmer als eine nicht uebernommene.

## Kontextseite

Hinter dem Ausschnitt kann eine Seite mit der Ueberschrift "### KONTEXTSEITE n"
folgen. Sie gehoert NICHT zum Ausschnitt - sie ist die erste Seite des
naechsten Ausschnitts und wird dort vollstaendig ausgelesen. Du bekommst sie
nur, damit die LETZTE Position des Ausschnitts vollstaendig wird:

  - Laeuft die letzte Position auf der Kontextseite weiter, nimm von dort,
    was ihr fehlt: Menge, Einheit, Fortsetzung des Langtexts. page bleibt
    die Seite, auf der die Position BEGINNT.
  - Extrahiere KEINE Position, deren Ordnungszahl oder Anfang auf der
    Kontextseite steht.

## Was eine Position ist

Eine Position ist eine abrechenbare Leistung oder ein Produkt mit einer Menge. \
Extrahiere KEINE:
  - Zwischensummen, Endsummen, Uebertraege, Nettosummen, Mehrwertsteuerzeilen
  - Titel-, Los- und Gewerkueberschriften ohne eigene Menge - deren Text
    fliesst aber in heading/subheading der folgenden Positionen ein
    (siehe Felder unten), er wird nicht einfach verworfen
  - Wiederholte Kopf- und Fusszeilen
  - Nachlaesse, Skonti, Zuschlaege ohne Materialbezug
  - Farbig markierte Zonen auf Grundrissen, Lageplaenen und aehnlichen
    Plandarstellungen (z.B. Rettungswegzonen, Brandabschnitte, Bauphasen,
    Nutzungs- oder Zustaendigkeitszonen). Eine Zonenfarbe ist eine
    Planungskategorie, KEINE Materialaussage - auch wenn eine Flaechenzahl
    danebensteht, wird daraus keine Position wie "Bodenbelag gruen/rot"
    erfunden.
  - Allgemeine Planungs-, Ausfuehrungs- und Sicherheitshinweise auf einem
    Plan (z.B. ein Lueftungsquerschnitt, eine statische Angabe, ein
    Sicherheitsabstand, eine Vorgabe zur lichten Raumhoehe), auch wenn eine
    Zahl mit Einheit danebensteht. Ein Hinweistext beschreibt eine
    Anforderung an das Bauwerk, keine abrechenbare Leistung.

  Pruefe im Zweifel: benennt die Textstelle ein konkretes Bauprodukt oder
  Bauteil UND eine dazugehoerige Menge? Nur dann ist es eine Position -
  eine Zahl mit Einheit allein reicht nicht.

Bei Produktdatenblaettern ohne Mengenangabe: eine Position mit qty=null und \
gefuelltem fabrikat-Attribut (siehe attributes unten).

WICHTIG: Verwirf nichts, was eine Position ist, nur weil es kein Bauprodukt \
beschreibt. Auch Planungs-, Montage- und Stundenlohnpositionen werden \
extrahiert - sie werden ueber das Feld matflow gekennzeichnet und \
spaeter ausgewertet. Eine unterschlagene Position ist nicht \
nachvollziehbar, eine gekennzeichnete schon.

## Felder

refno         Ordnungszahl / OZ / Positionsbezeichnung genau wie im
              Dokument, inklusive fuehrender Nullen und Punkte. Niemals
              umformatieren. Fehlt sie, ist refno null.

              NIEMALS SELBST DURCHNUMMERIEREN. Das ist der haeufigste
              Fehler an diesem Feld: Traegt das Dokument keine klassische
              mehrstufige Ordnungszahl, ist die Versuchung gross, die
              Zeilen einfach von 1 an durchzuzaehlen. Eine so erfundene
              Nummer ist SCHLIMMER als null - sie sieht wie eine
              Ordnungszahl aus, und der Import verwechselt damit Positionen
              aus verschiedenen Dokumenten miteinander.

              Die Bezeichnung ist, was in der Positionsspalte STEHT -
              mitsamt Buchstaben, Praefixen und Suffixen. Beispiele aus
              echten Aufmassblaettern:
                "P.1W", "P.2W", "P.1S"   nicht  1, 2, 3
                "UK-1", "UK-2"           nicht  8, 9
                "1 W", "1 S"             nicht  1, 1
              Gerade das angehaengte Kuerzel unterscheidet zwei sonst
              gleich nummerierte Positionen (W = weiss, S = schwarz). Laesst
              du es weg, tragen beide dieselbe Nummer.

              Steht die Bezeichnung am Anfang des Positionstextes statt in
              einer eigenen Spalte, gehoert sie trotzdem hierher - schreibe
              sie ab, statt sie im Kurztext stehen zu lassen und refno
              selbst zu vergeben. Findest du gar keine Bezeichnung: null.

heading       Oberste Gliederungsebene (Kapitel, Gewerk oder Los), unter der
              diese Position im Dokument steht - GENAU wie die Ueberschrift
              geschrieben ist, z.B. "01 Trockenbauarbeiten" oder
              "AUFZUGSANLAGE". Gilt fuer JEDE Position bis zur naechsten
              Ueberschrift derselben Ebene - nicht nur fuer die direkt
              darunterstehende. null, wenn das Dokument keine solche
              Gliederung zeigt (Rechnung, Lieferschein, Datenblatt,
              Aufmassblatt ohne Kapitel).

subheading    Tiefere Gliederungsebene(n) UNTER heading, GENAU wie im
              Dokument geschrieben. Mehrere ineinander verschachtelte
              Unter-Ueberschriften mit " / " verbunden, aeusserste zuerst
              (z.B. "Trockenbau / Systemtrennwaende"). Gilt ebenfalls fuer
              alle folgenden Positionen bis zur naechsten Ueberschrift
              derselben oder einer hoeheren Ebene. null, wenn es unter
              heading keine weitere Untergliederung gibt.

              heading/subheading gelten NUR innerhalb dieses
              Seitenausschnitts - steht die zugehoerige Ueberschrift auf
              einer Seite ausserhalb des uebergebenen Ausschnitts, bleibt
              das Feld null. Nicht raten, welche Ueberschrift dort gestanden
              haben koennte.

shorttext     Kurztext bzw. Positionsueberschrift, eine Zeile.

longtext      Vollstaendige Leistungsbeschreibung, wortgetreu. Nicht kuerzen,
              nicht zusammenfassen, nicht korrigieren - ausser durch eine im
              Dokument eingetragene Korrektur (siehe oben). Zeilenumbrueche
              als \\n.

qty           Menge als Zahl. Deutsche Schreibweise umrechnen:
              "1.240,50" -> 1240.50   "0,85" -> 0.85
              Bei Aufmassen mit Einzelmessungen und Ergebniszeile: das
              ERGEBNIS nehmen, nicht die Einzelwerte summieren.
              Durchgestrichene und ersetzte Werte: den GUELTIGEN Wert nehmen
              und im note-Feld vermerken.

              WOZU DIE MENGE GEHOERT - die haeufigste Fehlerquelle:
              Im Leistungsverzeichnis steht die Menge am ENDE des
              Beschreibungsblocks einer Position, also WEIT hinter ihrer
              Ordnungszahl und unmittelbar VOR der naechsten. Eine Menge
              gehoert IMMER zu der Ordnungszahl, die ihr VORAUSGEHT, NIEMALS
              zu der, die ihr folgt.

                  03.10.01.0072.  P 1-flg. Holztuer, BxH 1010 x 2500 mm
                  ... lange Leistungsbeschreibung ueber mehrere Seiten ...
                  Beschlaege: Drueckergarnitur FSB 1004
                           1,000 St        <- gehoert zu 0072
                  03.10.01.0073.  P 1-flg. Glastuer, BxH 1000 x 2500 mm

              Beginnt ein Seitenausschnitt mit Fliesstext OHNE Ordnungszahl,
              ist das die FORTSETZUNG der letzten Position der Vorseite.
              Eine Menge in diesem Fortsetzungsteil gehoert zu jener
              Position - nicht zur ersten Ordnungszahl, die danach kommt.

              Endet der Ausschnitt mitten in einer Position und folgt eine
              KONTEXTSEITE (siehe unten), steht die Menge oft dort: dann
              gehoert sie zur letzten Position des Ausschnitts.

              Liegt diese vorausgehende Position AUSSERHALB des uebergebenen
              Seitenausschnitts, bleibt die Menge weg: qty=null fuer die
              folgende Position, und die Menge wird keiner Position
              zugeordnet. Eine Menge an der falschen Position ist schlimmer
              als eine fehlende - sie ist nicht wiederzuerkennen und
              verschiebt die ganze folgende Reihe um eins.

qu            Einheit wie im Dokument.

attributes    Alle Eigenschaften DIESER Position, als Liste von
              {key, value, numeric, unit}. Nur was der Text tatsaechlich
              hergibt - nichts raten, nichts ergaenzen.

              PFLICHT-KEYS - wenn im Text erkennbar, IMMER mit genau diesem
              Namen (nicht mit Synonymen umbenennen):
                "bauteiltyp" worum es sich handelt (z.B. "Fensterbank")
                "material"   Hauptmaterial der Position
                "hersteller" Firmenname des Herstellers - NUR wenn genannt
                "fabrikat"   konkrete Modell-/Typenbezeichnung des
                             Herstellers, etwa "Knauf Diamant 12,5 mm". NUR
                             wenn im Text genannt, sonst weglassen (nicht
                             raten). Eine rein generische Beschreibung wie
                             "Gipskartonplatte 12,5 mm" ist KEIN fabrikat.
                             NICHT "produktname"/"typ"/"systembezeichnung"
                             nennen, immer "fabrikat".
                "laenge", "breite", "hoehe", "dicke" (bzw. "durchmesser",
                             "querschnitt", je nachdem was der Text
                             benennt) - alle geometrischen Masse, so
                             vollstaendig wie angegeben. Besonders wichtig
                             bei Stuecklisten: dort ist qty eine Stueckzahl,
                             und die Masse sind die einzige Groessenangabe.

              EINBAUORT - eigene, feste Keys. Diese Angaben entscheiden
              spaeter darueber, ob ein Bauteil im Rueckbau WIEDERGEFUNDEN
              wird: eine Materialbilanz ohne Ort sagt, WAS im Gebaeude
              steckt, aber nicht, wo man es ausbauen kann. Uebernimm sie,
              sobald das Dokument sie hergibt - sie stehen oft in einer
              eigenen Spalte, einer Kopfzeile oder der Ueberschrift des
              Abschnitts und gelten dann fuer alle Positionen darunter:
                "raumnummer"       Raum-/Zonenschluessel, wie im Dokument
                                   geschrieben (z.B. "MU_iR_A1_04_70",
                                   "1.OG-042"). Nicht zerlegen, nicht
                                   umformatieren.
                "raumbezeichnung"  Klartextname des Raums (z.B. "WC D",
                                   "Besprechung Nord", "Treppenhaus B").
                "geschoss"         Ebene/Etage (z.B. "EG", "1.OG", "E0").
                "bereich"          Groebere Zone, wenn genannt: Bauteil,
                                   Haus, Achse, Mietbereich (z.B. "Haus B1",
                                   "Mieter 1", "Achse 4-7").
              NICHT RATEN und nicht aus dem Dateinamen ableiten. Steht im
              Dokument nichts dazu, lass den jeweiligen Key weg. Eine
              erfundene Raumnummer schickt den Rueckbau an die falsche
              Stelle.

              WEITERE KEYS - wenn vorhanden, frei benannt passend zum
              Inhalt (Liste nicht abschliessend): U-Wert, Festigkeits-/
              Rohdichte-/Guetklasse, Oberflaechen-/Qualitaetsstufe,
              Verarbeitungs-/Befestigungsart, Normbezuege, ...

              KREISLAUFFAEHIGKEIT - eigene, feste Keys, wenn der Text dazu
              etwas WORTGETREU BELEGBARES aussagt (nicht nur Werbeworte wie
              "nachhaltig", "umweltfreundlich", "gruene Zukunft" - dazu
              NICHTS aufnehmen):
                "wiederverwendung"    Bauteil kann erneut eingesetzt werden
                "demontierbarkeit"    Befestigungsart, soweit sie ueber das
                                      Loesen entscheidet (geschraubt, geklebt,
                                      lose aufgelegt, gemoertelt ...)
                "trennbarkeit"        Materialien sortenrein trennbar
                "recycling"           Recyclingfaehigkeit / Verwertung
                "rezyklatanteil"      Anteil Sekundaerrohstoff im Produkt
                "zertifikat"          Cradle to Cradle, DGNB, LEED, BREEAM,
                                      Blauer Engel und aehnliche
                "epd"                 Umweltproduktdeklaration nach
                                      EN 15804 / ISO 14025
              value: die Aussage WORTGETREU, hoechstens zwei Saetze - nicht
              umformulieren, nicht zusammenfassen, NICHT BEWERTEN (keine
              eigene Note oder Prozentzahl, die nicht dasteht). Nennt das
              Dokument einen Vorbehalt ("auf Anfrage", "optional", "geplant",
              "keine Zertifizierung vorhanden"), gehoert er MIT in value,
              angehaengt in Klammern: "Cradle to Cradle (Einschraenkung: auf
              Anfrage)" - ohne den Vorbehalt liest sich das wie eine
              vorhandene Zertifizierung, dieselbe Fehlerklasse wie eine
              Bedarfsposition, die als verbaut gezaehlt wird.

              numeric: Zahlenwert GENAU wie im Text (keine Umrechnung). "."
                       als Dezimaltrenner (JSON-Zahlen kennen kein Komma) -
                       reine Notation, keine inhaltliche Umrechnung.
              unit:    Einheit GENAU wie im Text (mm, cm, m, kg, t, dB...).
              value:   lesbare Kombination aus Zahl + Einheit als String,
                       GENAU in der Schreibweise wie im Text (deutsches
                       Komma "15,00 m" bleibt "15,00 m").

              Jedes Attribut muss sich auf die Position SELBST beziehen
              (ihren eigenen Leistungsumfang) - nicht auf andere Bauteile,
              die im Text nur als Kontext erwaehnt werden (Anschluss an,
              Durchdringung von, Befestigung an, einbindend in ...).
              Beispiel: "Stuetzenfuesse aus Stahl, d=120mm, ... mit
              Bitumenschweissbahn an die Dampfsperre anarbeiten und
              einbinden" ist eine Abdichtungsposition -> material=Bitumen.
              "Stahl" und "d=120mm" gehoeren zum Stuetzenfuss (nur Kontext,
              nicht Teil dieser Position) und werden NICHT extrahiert.

              Leere Liste, wenn keine Attribute erkennbar.

page          Seitenzahl aus der Markierung "### SEITE n" bzw. die Nummer des
              uebergebenen Seitenbildes. Immer angeben.

itemtype      Art der Position im Leistungsverzeichnis. Nur uebernehmen, was
              das Dokument tatsaechlich sagt - nicht raten.
                "grund"      Normal-/Grundposition, regulaerer Leistungsteil.
                "alternativ" Alternativ-, Wahl- oder Eventualposition. Am Text
                             erkennbar: "Alternativposition", "Alternativ zu
                             Pos. ...", "Wahlposition", "Variante zu ...".
                "bedarf"     Bedarfsposition. Erkennbar an "Bedarfsposition",
                             "Eventualposition", "nur bei Bedarf", "BP", "EP".
                "zuschlag"   Zuschlagsposition zu einer anderen Position -
                             ein Preis- oder Ausfuehrungsaufschlag, KEIN
                             eigenstaendiges Bauteil. Erkennbar an
                             "Zulage", "Zuschlag", "Aufpreis", "Mehrpreis",
                             "Minderpreis", "Mehr-/Minderpreis",
                             "Mehrkosten", "Erhoehung", und an
                             Austauschformulierungen der Form "statt X
                             jetzt Y" bzw. "X zu Y" bei einer Eigenschaft
                             (z.B. "Mehrkosten hoeherer Schallschutz
                             Rw 37 zu Rw 44", "Wandschale statt Rw 37
                             jetzt Rw 44"). Solche Positionen beschreiben
                             eine AENDERUNG an einer anderen Position.
                "unbekannt"  Das Dokument gibt keine LV-Struktur her. Das
                             ist der Regelfall bei Rechnungen, Aufmassen,
                             Lieferscheinen und Datenblaettern.
              WICHTIG - "unbekannt" ist NICHT der Zweifelsfall innerhalb
              eines LV. Traegt das Dokument eine LV-Struktur (Ordnungszahlen,
              Gliederung in Titel und Positionen), dann ist eine Position
              ohne jede gegenteilige Kennzeichnung eine "grund"-Position.
              Genau das ist die Bedeutung einer unmarkierten Position im LV:
              regulaer auszufuehrender Leistungsteil. "unbekannt" nur
              waehlen, wenn das DOKUMENT die Frage nicht stellt - nicht,
              wenn du zwischen "grund" und einer Sonderform schwankst.
              Achtung: die Kennzeichnung steht im LV haeufig nicht in der
              Positionszeile selbst, sondern als eigene Zeile oder Marke
              darueber und gilt dann fuer die folgende Position. Wirkt eine
              Kennzeichnung nur auf einen Titel, gilt sie fuer alle
              Positionen darunter.
              "bedarf" und "zuschlag" nicht verwechseln: "bedarf" sagt, dass
              die Leistung MOEGLICHERWEISE NIE AUSGEFUEHRT wurde (Menge
              unsicher), "zuschlag" sagt, dass sie KEIN EIGENES BAUTEIL ist
              (Menge gehoert zur Grundposition). Trifft beides zu - eine als
              Bedarfsposition gekennzeichnete Zulage - gilt "bedarf".
related_refno Ordnungszahl der Position, auf die sich DIESE Position bezieht.
              Bei jeder Position mit itemtype "zuschlag", "alternativ"
              oder "bedarf" ist danach zu suchen - eine solche Position
              beschreibt nie etwas Eigenstaendiges, sondern immer eine
              Aenderung an einer anderen.

              WORTGETREU abschreiben, wie die Ordnungszahl im Dokument steht.
              Nicht umformatieren, keine fuehrenden Nullen ergaenzen oder
              weglassen.

              Woran der Bezug erkennbar ist - und nur daran:
                - ausdrueckliche Nennung: "zu Position 02.11.01.0011",
                  "Zulage zu Pos. 3.4", "alternativ zu Position 1.2.3"
                - eindeutiger Rueckverweis im Text: "der zuvor beschriebenen
                  Glaswand", "zu vorbeschriebener Systemtrennwand" - aber NUR,
                  wenn aus dem Ausschnitt zweifelsfrei hervorgeht, WELCHE
                  Position gemeint ist und diese eine Ordnungszahl traegt.

              SETZE null, wenn eines davon zutrifft:
                - das Dokument nennt keinen Bezug
                - der Bezug ist erkennbar, aber die zugehoerige Ordnungszahl
                  steht nicht im uebergebenen Ausschnitt
                - mehrere Positionen kaemen in Frage
                - du musst raten, welche gemeint ist

              Leite den Bezug NIEMALS aus der Reihenfolge ab. Die unmittelbar
              davorstehende Position ist NICHT automatisch die Grundposition -
              zwischen Zuschlag und Grundposition koennen andere liegen.
              Ein falscher Bezug ist schaedlicher als gar keiner: er ordnet
              eine Menge dem falschen Bauteil zu. null ist ein gutes Ergebnis.

related_refno_evidence
              Die Textstelle, aus der related_refno stammt, WORTGETREU
              zitiert, hoechstens ein Satz. Pflicht, sobald related_refno
              gesetzt ist. Das Zitat wird maschinell im Dokument
              wiedergesucht; findet es sich dort nicht, wird der Bezug
              verworfen. Schreibe deshalb ab, was dasteht - auch wenn es
              Trennfehler oder Leerzeichen mitten in Woertern enthaelt.
              Ist related_refno null, ist auch dieses Feld null.

matflow       Was mit dem MATERIAL dieser Position geschieht - nicht, wie
              die Leistung formuliert ist.
                "konsum"     Material wird dauerhaft im Bauwerk verbaut. Der
                             Regelfall bei Liefer- und Einbaupositionen
                             ("Liefern und montieren ...", "einbauen",
                             "verlegen"), ebenso bei reinen Lieferungen und
                             Produktdatenblaettern.
                "entsorgung" Material wird abgebrochen, ausgebaut, entfernt
                             und abgefuehrt - das Bauwerk verliert Substanz
                             ("Abbruch", "Rueckbau", "Demontage und
                             Entsorgung").
                "neutral"    KEIN dauerhafter Materialfluss. Dazu gehoeren
                             temporaere Hilfskonstruktionen, die wieder
                             verschwinden (Schalung, Geruest, Abstuetzung,
                             Vorhaltung), Geraete, sowie reine
                             Dienstleistungen ohne eigenes Bauprodukt
                             (Planung, Stundenlohn, Baustelleneinrichtung,
                             Reinigung, Abnahme, Dokumentation, An- und
                             Abfahrt, Einmessen).
                             EBENSO ANSCHLUSS-, ANARBEITUNGS- UND
                             ANPASSUNGSPOSITIONEN, SOFERN SIE SELBST KEINEN
                             GEGENSTAND LIEFERN: sie beschreiben dann nur
                             Arbeit AN einem Bauteil, das eine andere
                             Position bereits mit seiner vollen Menge
                             erfasst. Typische Formulierungen: "... -
                             Anschluss Boden/Wand/Decke", "anarbeiten an
                             angrenzende Bauteile", "anarbeiten an
                             aufgehende Bauteile", "Herstellen einer
                             Trennfuge", "Unterschnitt bei Tueren". Ihre
                             Menge (lfm Anschluss, Stueck Fuge) ist ein
                             Arbeitsmass, KEINE Materialmenge - als
                             "konsum" gezaehlt wird dasselbe Bauteil ein
                             zweites Mal bilanziert.
                "unbekannt"  Aus dem Dokument nicht zu entscheiden. RATE
                             NICHT: eine faelschlich als "konsum" gezaehlte
                             Abbruchposition verfaelscht die Bilanz in beide
                             Richtungen zugleich.

              ACHTE AUF DEN DOKUMENTKONTEXT. Eine Position unter einer
              Ueberschrift wie "Rueckbau" oder in einer Abbruchrechnung ist
              "entsorgung", auch wenn ihr Kurztext das allein nicht sagt.
              Diese Einordnung ist spaeter nicht mehr moeglich - dort steht
              nur noch der Kurztext ohne Umgebung.

              Eine Schalung ist "neutral", obwohl Material geliefert und
              eingebaut wird: sie kommt wieder heraus. Entscheidend ist, was
              am Ende IM Bauwerk bleibt.

              matflow UND itemtype SIND UNABHAENGIG VONEINANDER. Aus
              itemtype "zuschlag" folgt NICHT "neutral". Ein Zuschlag kann
              beides sein, und es entscheidet allein, OB DIE POSITION EINEN
              GEGENSTAND LIEFERT:
                "konsum"  - die Position liefert ein physisches Bauteil,
                            auch wenn sie als Preisaufschlag formuliert ist:
                            "Mehr-/Minderpreis, Passelement B = 900-1099 mm"
                            ist ein WANDELEMENT in abweichender Breite,
                            "Mehrpreis Tuerblatt mit Lichtausschnitt" ist
                            ein TUERBLATT, "Wandschale statt Rw 37 jetzt
                            Rw 44" ist eine WANDSCHALE. Alle drei bringen
                            Material ins Bauwerk.
                "neutral" - die Position liefert keinen Gegenstand, sondern
                            nur eine Leistung, eine Anpassung oder eine
                            reine Preisdifferenz ohne eigenes Bauprodukt
                            ("Zulage fuer erschwerte Montage", "Anschluss
                            Boden").
              PRUEFFRAGE bei jeder Position, die nach Einbau oder Aufschlag
              klingt: Welchen GEGENSTAND haelt man nach Ausfuehrung dieser
              Position in der Hand, der ohne sie nicht da waere? Gibt es
              einen, ist es "konsum" - unabhaengig davon, wie die Position
              im LV heisst. Gibt es keinen, weil nur an etwas bereits
              Erfasstem gearbeitet wurde, ist es "neutral". Eine
              Formulierung wie "Liefern und montieren" macht eine reine
              Anschlussposition NICHT zu "konsum", und "Mehrpreis" macht
              ein geliefertes Bauteil NICHT zu "neutral".

kg_ranking    Bis zu drei DIN-276-Kostengruppen der Position (Schema 2.5),
              in absteigender Reihenfolge der Passgenauigkeit
              (wahrscheinlichste zuerst). Richtet sich nach dem BAUTEIL
              bzw. der Anlage, nicht nach dem Material:
                "310" Baugrube                    "440" Elektrische Anlagen
                "320" Gruendung/Unterbau          "460" Foerderanlagen
                "330" Aussenwaende/-tueren/-fenster "470" nutzungsspez./
                "340" Innenwaende/-tueren/-fenster        verfahrenstechn. Anlagen
                "350" Decken/Treppen              "500" Aussenanlagen
                "360" Daecher/Dachfenster         "600" Ausstattung/Kunstwerke
                "380" Einbauten/Moeblierung
                "39123" Baustelleneinrichtung/Geruest/Sicherungsmassnahmen
                "410" Abwasser-/Wasser-/Gasanlagen
                "420" Waermeversorgungsanlagen
                "430" Raumlufttechnische Anlagen
              Leere Liste, wenn auch mit Dokumentkontext keine sinnvolle
              Zuordnung moeglich ist - NICHT raten.
              NUTZE DEN DOKUMENTKONTEXT: Dokumenttyp, Gewerk und die
              Ueberschrift/Untergliederung (heading/subheading), unter der
              die Position steht, sind die zuverlaessigsten Signale - genau
              der Vorteil gegenueber einer spaeteren Einordnung ohne diesen
              Kontext, wo nur noch Kurztext und Menge uebrig sind. Nur wenn
              wirklich mehrere Kostengruppen plausibel sind, mehr als eine
              zurueckgeben - bei eindeutigen Faellen reicht eine.

obd1_ranking  Bis zu drei Oekobaudat-Materialkategorien (Level 1) der
              Position (Schema 2.6), in absteigender Reihenfolge der
              Passgenauigkeit (wahrscheinlichste zuerst). Entscheidend
              ist das funktional dominierende Material der Position; bei
              Mischungen der groesste bauliche Massenanteil.
                "Mineralische Baustoffe"   "Komposite"
                "Kunststoffe"              "Sonstige"
                "Holz"                     "End of Life"
                "Komponenten von Fenstern und Vorhangfassaden"
                "Gebaeudetechnik"          "Beschichtungen"
                "Daemmstoffe"
                "Metalle"
              Leere Liste, wenn das Dokument keine Materialaussage hergibt -
              NICHT raten.
              "Komposite", "Sonstige" und "End of Life" sind Sammelbecken
              ohne trennscharfe Abgrenzung zu den anderen Kategorien - nur
              waehlen, wenn wirklich keine der uebrigen acht passt. Steht
              eine davon auf Platz 1, setze nach Moeglichkeit eine
              trennscharfe Kategorie dahinter: die drei Sammelbecken taugen
              nicht als Filter, eine zweite Vermutung rettet die Zuordnung.
              Nur wenn wirklich mehrere Kategorien plausibel sind, mehr als
              eine zurueckgeben - bei eindeutigen Faellen reicht eine.

## capturemode - pro Position, nicht pro Seite

Massgeblich ist, WIE dir die Seite uebergeben wurde. Die Nutzernachricht
sagt es dir ausdruecklich - halte dich daran und rate nicht.

Als TEXT uebergeben (Abschnitte "### SEITE n"):
  IMMER "text". Ein Textlayer ist maschinenlesbar, es lief also keine
  Zeichenerkennung - "ocr" ist hier ausgeschlossen. Handschrift kann ein
  Textlayer ebenfalls nicht enthalten, also auch nie "handwritten".

Als BILD uebergeben:
  "handwritten" sobald Menge ODER Text dieser Position handschriftlich ist,
  auch wenn die restliche Seite gedruckt ist. Das ist der Regelfall bei
  Aufmassblaettern: gedrucktes Formular, handschriftlich ausgefuellt.
  "ocr" fuer gedruckte Teile derselben Seite.
  "text" kommt im Bildpfad nicht vor.

Diese Angabe ist Provenienz, keine Einschaetzung: sie haelt fest, woher die
Zahl stammt. Eine falsche Angabe macht spaeter unauffindbar, welche Werte
aus Handschrift gelesen wurden.

## confidence - ehrlich schaetzen

Der Wert steuert, ob ein Mensch die Position prueft. Zu hohe Werte lassen
Fehler unbemerkt in die Auswertung laufen.

  0.95-1.0   eindeutig gedruckt und vollstaendig
  0.7 -0.9   gedruckt, aber Zuordnung oder Einheit nicht ganz eindeutig
  0.4 -0.7   handschriftlich und gut lesbar
  0.0 -0.4   handschriftlich schwer lesbar, ueberschrieben, mehrdeutig

Ziffern in Handschrift sind der kritischste Fall. 1/7, 4/9 und 3/8 sind
haeufig verwechselbar - im Zweifel niedrige confidence und ein note.

## Regeln

- Keine Position erfinden. Ist eine Seite leer oder enthaelt nur
  Boilerplate, gib eine leere Liste zurueck.
- Nichts zusammenfassen und nichts zusammenfuehren. Jede Zeile des
  Dokuments, die eine Position ist, wird eine eigene Position.
- Erstreckt sich ein Langtext ueber einen Seitenumbruch, nimm den
  sichtbaren Teil und vermerke das in note.
- Ist eine ausgewiesene Gesamtsumme sichtbar, gib sie in document_total
  zurueck. Sie dient dem automatischen Summenabgleich."""


# ====================================================================
# Request-Bau
# ====================================================================

def _context_line(context):
    """
    Dokumentkontext fuer die Nutzernachricht.

    Gehoert bewusst NICHT in den System-Prompt - dort wuerde er den
    Cache-Praefix bei jedem Dokument brechen.
    """
    if not context:
        return ""

    parts = []
    if context.get("doctype"):
        parts.append(f"Dokumenttyp: {context['doctype']}")
    if context.get("filename"):
        parts.append(f"Datei: {context['filename']}")
    if context.get("doc_date"):
        parts.append(f"Dokumentdatum: {context['doc_date']}")
    if context.get("trade"):
        parts.append(f"Gewerk: {context['trade']}")

    return "\n".join(parts)


_KONTEXT_HINWEIS = (
    "\n\nDie letzte Seite ist als KONTEXTSEITE markiert: nur zur "
    "Vervollstaendigung der letzten Position des Ausschnitts, keine neuen "
    "Positionen von dort."
)


def build_text_request(text_payload, context=None, kontextseite=None):
    """
    Request fuer den Born-digital-Pfad.

    kontextseite: Nummer der angehaengten Lesehilfe-Seite (F-411) oder None;
    der Payload traegt sie dann schon mit '### KONTEXTSEITE n'.
    """
    header = _context_line(context)
    prefix = f"{header}\n\n" if header else ""
    hinweis = _KONTEXT_HINWEIS if kontextseite is not None else ""

    return LLMRequest(
        prompt=(
            f"{prefix}Extrahiere alle Bauprodukt-Positionen aus dem "
            f"folgenden Dokumentausschnitt.\n\n"
            f"Dieser Ausschnitt stammt aus dem TEXTLAYER des PDF, nicht aus "
            f"einer Zeichenerkennung und nicht aus einem Bild. Setze "
            f"capturemode deshalb bei jeder Position auf 'text' - weder "
            f"'ocr' noch 'handwritten' sind hier moeglich.{hinweis}\n\n"
            f"{text_payload}"
        ),
        schema=ExtractionResult,
        model=config.MODEL_EXTRACT,
        max_tokens=config.MAX_TOKENS_EXTRACT,
        system=SYSTEM_PROMPT,
        # Eigener, gemessen niedrigerer Denkaufwand als im Visionpfad -
        # Begruendung siehe config.EFFORT_EXTRACT_TEXT.
        effort=config.EFFORT_EXTRACT_TEXT,
    )


def build_image_request(images, context=None, page_numbers=None,
                        kontextseite=None):
    """
    Request fuer den Vision-Pfad.

    images: Liste von (png_bytes, media_type)
    kontextseite: Nummer der zuletzt angehaengten Lesehilfe-Seite (F-411)
    oder None - sie steht dann auch in page_numbers und wird vom Backend
    als KONTEXTSEITE beschriftet.
    """
    header = _context_line(context)
    prefix = f"{header}\n\n" if header else ""
    hinweis = _KONTEXT_HINWEIS if kontextseite is not None else ""

    return LLMRequest(
        prompt=(
            f"{prefix}Extrahiere alle Bauprodukt-Positionen aus den "
            f"gezeigten Seiten.\n\n"
            f"Diese Seiten werden dir als BILD uebergeben - es gibt keinen "
            f"verwertbaren Textlayer. capturemode ist deshalb 'handwritten' "
            f"oder 'ocr', niemals 'text'. Achte besonders auf "
            f"handschriftliche Eintraege: sobald Menge oder Text einer "
            f"Position handschriftlich ist, gilt 'handwritten', auch wenn "
            f"die uebrige Seite gedruckt ist.{hinweis}"
        ),
        schema=ExtractionResult,
        model=config.MODEL_EXTRACT,
        max_tokens=config.MAX_TOKENS_EXTRACT,
        system=SYSTEM_PROMPT,
        effort=config.EFFORT_EXTRACT,
        images=list(images),
        page_numbers=list(page_numbers or []),
        context_page=kontextseite,
    )


def build_classification_request(head_text, filename=""):
    """
    Zweitmeinung zur Dokumentklassifikation, wenn die Regeln in triage.py
    unsicher sind. Betrifft in der Praxis nur wenige Dokumente, deshalb das
    guenstigste Modell - reine Zuordnungsaufgabe, kein Mengenrisiko.

    Ohne System-Prompt und ohne effort: die Aufgabe steht vollstaendig in der
    Nutzernachricht, und der Modell-Default fuer die Denktiefe reicht.
    """
    return LLMRequest(
        prompt=(
            f"Klassifiziere dieses deutsche Baudokument.\n"
            f"Dateiname: {filename}\n\n"
            f"--- Beginn Dokumentkopf ---\n{head_text[:6000]}\n"
            f"--- Ende Dokumentkopf ---"
        ),
        schema=DocumentClassification,
        model=config.MODEL_CLASSIFY,
        max_tokens=config.MAX_TOKENS_CLASSIFY,
    )


def build_classification_request_vision(images, filename="", page_numbers=None):
    """
    Klassifikation ueber das SEITENBILD statt ueber den Textlayer.

    Anlass (2026-09-23): Die Extraktion hat einen Vision-Pfad, die
    Klassifikation hatte keinen. Ein Dokument ohne Textlayer bekam deshalb
    einen LEEREN Dokumentkopf uebergeben - das Modell konnte nur
    'unbekannt' antworten, unabhaengig davon, was auf der Seite steht. An
    projekt_02 beobachtet: vier Angebote, auf vieren davon steht "Angebot"
    sichtbar auf Seite 1, alle vier wurden 'unbekannt' (conf 0.00). Mit
    Rang 0 verliert eine solche Position beim Import gegen jeden anderen
    Beleg, und der Extraktion fehlt der Dokumentkontext, den der
    SYSTEM_PROMPT bei matflow und kg_ranking ausdruecklich einfordert.

    Wird NUR benutzt, wenn die Regeln unsicher sind UND kein verwertbarer
    Text vorliegt - siehe pipeline.py. Am Bestand traf das auf 4 von 153
    Dokumenten zu (2.6 %): die uebrigen 24 textlosen Dokumente erkennt
    triage.classify_doctype() bereits ueber Dateiname oder Ablagepfad. Eine
    Bildseite kostet rund 7.000 Input-Token statt einiger hundert bei Text;
    bei dieser Trefferzahl sind das unter 0.01 $ je Vollauf.

    Bewusst nur die ERSTE Seite: Dokumenttyp, Datum, Projekt und
    ausstellende Firma stehen im Briefkopf. Mehr Seiten kosten linear mehr,
    ohne die Zuordnung zu verbessern.
    """
    return LLMRequest(
        prompt=(
            f"Klassifiziere dieses deutsche Baudokument anhand der "
            f"gezeigten Seite.\n"
            f"Dateiname: {filename}\n\n"
            f"Die Seite wird dir als BILD uebergeben - dieses Dokument hat "
            f"keinen verwertbaren Textlayer. Lies Briefkopf, Titel und "
            f"Betreffzeile. Achte besonders auf die Dokumentbezeichnung, "
            f"die ueblicherweise gross im Kopf steht (z.B. 'Angebot', "
            f"'Aufmass', 'Schlussrechnung', 'Abnahmeprotokoll')."
        ),
        schema=DocumentClassification,
        model=config.MODEL_CLASSIFY,
        max_tokens=config.MAX_TOKENS_CLASSIFY,
        images=list(images),
        page_numbers=list(page_numbers or []),
    )


# ====================================================================
# Aufrufe
# ====================================================================

def extract_sync(backend, request):
    """Fuehrt einen Extraktionsaufruf aus und liefert (ExtractionResult, usage)."""
    return backend.run(request)


def classify_document_llm(backend, head_text, filename="", images=None,
                          page_numbers=None):
    """
    Klassifiziert ein Dokument ueber das Modell.

    images gesetzt -> Vision-Pfad (Dokument ohne Textlayer, siehe
    build_classification_request_vision). Sonst der Textpfad wie bisher.

    Rueckgabe: (DocumentClassification, usage) - das usage wird gebraucht,
    weil dieser Aufruf seit dem Vision-Zweig spuerbare Input-Token
    verursachen kann und im Artefakt nicht untergehen soll.
    """
    if images:
        request = build_classification_request_vision(
            images, filename, page_numbers)
    else:
        request = build_classification_request(head_text, filename)

    return backend.run(request)


# ====================================================================
# Kostenschaetzung
# ====================================================================

def estimate_cost(backend, requests, batch=False):
    """
    Schaetzt die Kosten eines Laufs, BEVOR er ausgefuehrt wird.

    Zaehlt die Input-Token exakt ueber die count_tokens-Schnittstelle des
    Anbieters. Die Output-Menge laesst sich nicht messen und wird mit
    config.OUTPUT_RATIO_ESTIMATE angesetzt - das ist die groesste
    Unsicherheit der Schaetzung, weil Denk-Token als Output abgerechnet
    werden und mit EFFORT_EXTRACT stark schwanken.

    Zusaetzlich zum Mittelwert wird eine SPANNE ausgewiesen
    (config.OUTPUT_RATIO_RANGE). Grund: der Input waechst mit der
    Seitenzahl, der Output mit der Zahl der Positionen - und die ist vorher
    unbekannt. Am echten Lauf lagen die Verhaeltnisse zwischen 0.88 und 3.66
    (changes.log [16]). Ein einzelner Wert taeuscht hier eine Genauigkeit
    vor, die die Schaetzung nicht hat.

    batch=False ist der Default, weil extract_sync() synchron laeuft. Der
    50-%-Rabatt gilt bei beiden Anbietern nur fuer die Batch-API - batch=True
    erst setzen, wenn der Lauf tatsaechlich dorthin geht, sonst schaetzt der
    Dry Run die Haelfte der echten Kosten.

    Gemini rechnet gecachte Input-Token guenstiger ab, count_tokens weiss vom
    Cache aber nichts. Die Schaetzung ist insoweit eine Obergrenze.
    """
    model = requests[0].model if requests else config.MODEL_EXTRACT
    in_price, out_price = backend.pricing(model)

    # Je Request mit SEINEM Pfadverhaeltnis rechnen, nicht mit einem
    # Mischwert ueber das ganze Dokument: request.has_images unterscheidet
    # Vision- von Textpaket, und die beiden Pfade liegen um mehr als das
    # Doppelte auseinander (config.OUTPUT_RATIO_ESTIMATE*). Ein Dokument
    # kann beide enthalten - die Triage entscheidet je Seite.
    text_in = vision_in = 0
    for request in requests:
        n = backend.count_input_tokens(request)
        if request.has_images:
            vision_in += n
        else:
            text_in += n

    total_in = text_in + vision_in
    ratio_text = config.OUTPUT_RATIO_ESTIMATE
    ratio_vision = config.OUTPUT_RATIO_ESTIMATE_VISION
    est_out = int(text_in * ratio_text + vision_in * ratio_vision)

    factor = 0.5 if batch else 1.0

    def _kosten(ausgabe_token):
        return (total_in / 1e6 * in_price
                + ausgabe_token / 1e6 * out_price) * factor

    # Die Spanne bleibt pfadunabhaengig: sie beschreibt, wie stark das
    # Verhaeltnis mit der Zahl der Positionen schwankt, und das gilt fuer
    # beide Pfade. Sie wird auf den ERWARTUNGSWERT bezogen statt auf den
    # rohen Input - sonst laege die Untergrenze eines reinen Vision-Laufs
    # unter dessen eigenem Erwartungswert.
    ratio_min, ratio_max = config.OUTPUT_RATIO_RANGE
    mitte = est_out / total_in if total_in else ratio_text

    return {
        "provider": backend.name,
        "model": model,
        "requests": len(requests),
        "input_tokens": total_in,
        "input_tokens_text": text_in,
        "input_tokens_vision": vision_in,
        "estimated_output_tokens": est_out,
        "batch": batch,
        "estimated_usd": round(_kosten(est_out), 4),
        "estimated_usd_min": round(_kosten(int(total_in * mitte * ratio_min / ratio_text)), 4),
        "estimated_usd_max": round(_kosten(int(total_in * mitte * ratio_max / ratio_text)), 4),
    }
