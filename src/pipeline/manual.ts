/**
 * The manual extractor: instead of a Lambda, a person takes the documents to their own AI
 * environment and brings the answer back. It is an extractor like any other, so its answer is an
 * `ExtractResult` of contract 1.0 and goes through the same ingest. This module builds the
 * prompt that is copied out and reads the pasted answer. Pure: no environment, no network.
 */
import exampleResult from '../../contracts/extract/examples/result.complete.json';
import resultSchema from '../../contracts/extract/result.schema.json';
import { EXTRACT_CONTRACT_VERSION } from './contracts';
import type { AuditProperty, PropertyChoice } from './drafts';

/** How long a manual job waits for its result. A person is slower than a queue. */
export const MANUAL_DEADLINE_MS = 7 * 24 * 60 * 60 * 1000;
/** The extractor name a pasted result is expected to carry; the import sets it when it is missing. */
export const MANUAL_EXTRACTOR = { name: 'manual', version: '1.0' } as const;

export interface ManualJob {
  jobId: string;
  name: string;
  mediaType: string;
  url: string;
}

/**
 * The instructions a person's AI environment gets, per language. Adapted from the prompt of the
 * assay pipeline (BauZirkular repo, `pdfextract/extract_llm.py`), which is tuned on real German
 * construction documents, and mapped onto this contract: assay's `shorttext`, `longtext`, `qty`,
 * `qu`, `refno`, `page` and `capturemode` are our `name`, `description`, `quantity`, `unit`,
 * `source.ref`, `source.page` and `capture`; what the framework does not interpret (headings,
 * item type, material flow, rankings) travels in `extensions`.
 *
 * Constant text: everything that differs per document comes after it (links, properties).
 */
const INSTRUCTIONS = {
  de: `Du überträgst Bauprodukt-Positionen aus deutschen Baudokumenten (Leistungsverzeichnisse, Aufmaßblätter, Rechnungen, Lieferscheine, Nachträge, Türlisten und andere Bauteillisten, Produktdatenblätter) in ein festes JSON-Format.

Ziel: festhalten, welche Bauprodukte in einem Gebäude verbaut sind. Die Antwort wird geprüft und als Entwurf in ein Bauteilinventar übernommen. Erfundene oder geschönte Werte richten dort mehr Schaden an als fehlende: Im Zweifel \`null\`, eine niedrigere \`confidence\` oder ein Hinweis in \`note\`.

## Was eine Position ist

Eine Position ist eine abrechenbare Leistung oder ein Produkt mit einer Menge, also eine Zeile eines Leistungsverzeichnisses oder einer Liste. Nicht aufnehmen:
- Zwischensummen, Endsummen, Überträge, Netto- und Mehrwertsteuerzeilen
- Titel-, Los- und Gewerküberschriften ohne eigene Menge (ihr Text kommt in \`extensions.heading\` und \`extensions.subheading\` der folgenden Positionen)
- wiederholte Kopf- und Fußzeilen
- Nachlässe, Skonti und Zuschläge ohne Materialbezug

Verwirf nichts, was eine Position ist, nur weil es kein Bauprodukt beschreibt: Sie kommt mit \`include: false\` in die Antwort (siehe unten). Eine unterschlagene Position ist nicht nachvollziehbar, eine gekennzeichnete schon.

Bei einem Produktdatenblatt ohne Mengenangabe: eine Position mit \`quantity: null\` und dem Hersteller und Fabrikat als Attribute.

## Felder einer Position

- \`id\`: stabil für dieses Dokument, damit dieselbe Position bei einer erneuten Antwort dieselbe ID behält. Nimm die Ordnungszahl, sonst Blatt und Zeile oder Seite und laufende Nummer (zum Beispiel \`01.02.0030\` oder \`s3-p12\`). Jede ID kommt nur einmal vor.
- \`name\`: der Kurztext, eine Zeile, wie im Dokument.
- \`description\`: der vollständige Langtext, wortgetreu. Nicht kürzen, zusammenfassen oder korrigieren. \`null\`, wenn es nur einen Kurztext gibt.
- \`quantity\`: die Menge als Zahl. Deutsche Schreibweise umrechnen (\`1.240,50\` wird \`1240.50\`, \`0,85\` wird \`0.85\`). Bei Aufmaßen mit Einzelmessungen und einer Ergebniszeile zählt das Ergebnis, nicht die Summe der Einzelwerte. Bei durchgestrichenen und ersetzten Werten gilt der gültige Wert, vermerkt in \`note\`.
- \`unit\`: die Einheit, wie im Dokument geschrieben. Das Inventar kennt nur fünf Einheiten: \`m\`, \`m²\`, \`m³\`, \`kg\` und \`Stück\`; übliche Schreibweisen (\`St\`, \`lfm\`, \`qm\` …) ordnet es selbst zu. Nicht umrechnen (keine Tonnen in Kilogramm, keine Fläche in Länge). Jede andere Einheit (\`t\`, \`l\`, \`h\`, \`Satz\`, \`Anl\` …) bleibt, wie sie steht: Die Position kommt dann in die Prüfung, und die Einheit wird dort von Hand gesetzt.

  Pauschalen (\`psch\`, „pauschal“, „Gesamtpreis“) sind der häufigste Fall und werden so behandelt:
  - Ohne eigenes Bauprodukt (Transport, Planung, Baustelleneinrichtung): \`include: false\`.
  - Eine Pauschale mit Menge 1 für genau ein benanntes Bauteil (eine Wand, eine Tür, eine Anlage): \`quantity: 1\` und \`unit: "St"\`, denn es ist ein Bauteil. Schreibe in \`note\`, dass das Dokument „1 psch“ nennt. Nennt das Dokument für dieses Bauteil zusätzlich eine Fläche, Länge oder Masse (auch handschriftlich oder als Schätzung), übernimm sie als Attribut (\`flaeche\`, \`laenge\` oder \`masse\`, mit \`numeric\` und \`unit\`) und sag in \`note\`, wie sicher sie ist. Sie ersetzt die Menge nicht.
  - Eine Pauschale für mehrere oder unbestimmte Teile („alle Türen“, „Gesamtleistung“): Menge und \`unit: "psch"\` bleiben, wie sie stehen, mit \`note\`. Die Position kommt in die Prüfung.
- \`source\`: wo die Position steht. \`ref\` ist die Ordnungszahl genau wie im Dokument, mit führenden Nullen und Punkten, nie erfunden und nie umformatiert, sonst \`null\`. Dazu \`page\` (ab 1, im ganzen Dokument gezählt) oder bei Tabellen \`sheet\` und \`row\`.
- \`type_key\`: Positionen, die Exemplare eines Produkts sind (dasselbe Produkt in mehreren Zeilen einer Tür- oder Bauteilliste, in verschiedenen Räumen oder Geschossen), bekommen denselben Schlüssel, zum Beispiel \`innentuer-holz-t30-1010\`. Daraus wird ein Produkt mit einem Exemplar je Position. Ein Leistungsverzeichnis hat meist keine solchen Gruppen: Dann \`null\`, jede Position steht für sich. Gruppiere nur, wenn Name und Eigenschaften wirklich übereinstimmen.
- \`attributes\`: alles andere, was das Dokument über diese Position sagt, als Liste von \`key\`, \`value\`, \`numeric\`, \`unit\` (siehe unten).
- \`include\`: \`false\` für eine erkannte Zeile, die kein Bauteil im Bauwerk ergibt (siehe unten); sonst weglassen.
- \`confidence\`: 0 bis 1, wie sicher du bist, dass die Position so gelesen ist, wie du sie zurückgibst. Unter 0,75 kommt sie in die Prüfung.
- \`capture\`: wie du den Inhalt gelesen hast. \`structured\` bei Tabellenzellen, \`text\` bei gedrucktem Text mit Textebene, \`ocr\` bei gescannten oder fotografierten Seiten, \`handwritten\`, sobald Menge oder Text dieser Position handschriftlich sind, auch wenn der Rest der Seite gedruckt ist (der Regelfall bei Aufmaßblättern). Rate nicht: Hast du eine Seite nur als Bild gesehen, ist es nie \`text\`.
- \`note\`: ein Hinweis an die prüfende Person, auf Deutsch, höchstens ein, zwei Sätze.
- \`extensions\`: zusätzliche Angaben, siehe unten.

## Attribute

Nur was der Text hergibt: nichts raten, nichts ergänzen. Jedes Attribut gehört zur Position selbst, nicht zu Bauteilen, die im Text nur als Kontext vorkommen (Anschluss an, Durchdringung von, Befestigung an). Beispiel: Bei „Stützenfüße aus Stahl, d=120 mm, mit Bitumenschweißbahn an die Dampfsperre anarbeiten“ ist die Position eine Abdichtung, \`material\` ist Bitumen; „Stahl“ und „d=120 mm“ gehören zum Stützenfuß und werden nicht übernommen.

Feste Schlüssel, immer genau so geschrieben, wenn im Text erkennbar: \`bauteiltyp\` (worum es sich handelt, zum Beispiel „Fensterbank“), \`material\` (Hauptmaterial), \`hersteller\` (nur wenn genannt), \`fabrikat\` (konkrete Typenbezeichnung des Herstellers, zum Beispiel „Knauf Diamant 12,5 mm“; nur wenn genannt, eine generische Beschreibung wie „Gipskartonplatte 12,5 mm“ ist kein Fabrikat) und die Maße \`laenge\`, \`breite\`, \`hoehe\`, \`dicke\` (oder \`durchmesser\`, \`querschnitt\`), so vollständig wie angegeben. Bei Stücklisten sind die Maße oft die einzige Größenangabe.

Der Einbauort entscheidet, ob ein Bauteil im Rückbau wiedergefunden wird. Feste Schlüssel, sobald das Dokument ihn nennt (oft in einer eigenen Spalte, einer Kopfzeile oder der Abschnittsüberschrift, dann für alle Positionen darunter): \`raumnummer\` (wie geschrieben, nicht zerlegen oder umformatieren, zum Beispiel „1.OG-042“), \`raumbezeichnung\` („WC D“), \`geschoss\` („EG“, „1.OG“) und \`bereich\` (gröbere Zone: Bauteil, Haus, Achse, Mietbereich). Nie aus dem Dateinamen ableiten: Eine erfundene Raumnummer schickt den Rückbau an die falsche Stelle.

Die Eigenschaften des Audits (unten) gehen den festen Schlüsseln vor: Wo ein Attribut eine von ihnen meint, nimm deren Slug als \`key\`, auch statt eines festen Schlüssels. Nennt das Audit zum Beispiel \`tiefe\` (Tiefe/Dicke), steht eine Dicke unter \`tiefe\`, nicht unter \`dicke\`. Passt keine Eigenschaft (oft bei \`bauteiltyp\` und \`fabrikat\`), bleibt der feste Schlüssel. Einen Hersteller schreibst du so, wie er im Dokument steht, auch wenn die Liste des Audits ihn anders schreibt. Weitere Schlüssel sind frei, kurz und klein geschrieben (U-Wert, Festigkeitsklasse, Rohdichte, Oberflächenstufe, Befestigungsart, Normbezüge …).

\`value\` steht so im Text; \`numeric\` ist dieselbe Zahl mit Punkt als Dezimaltrenner, \`unit\` die Einheit wie im Text. Keine Umrechnung.

Kreislauffähigkeit nur mit festen Schlüsseln und nur, wenn das Dokument es wortgetreu aussagt (Werbeworte wie „nachhaltig“ zählen nicht, dann nichts aufnehmen): \`wiederverwendung\`, \`demontierbarkeit\` (Befestigungsart, soweit sie das Lösen bestimmt: geschraubt, geklebt, lose aufgelegt, gemörtelt …), \`trennbarkeit\`, \`recycling\`, \`rezyklatanteil\`, \`zertifikat\` (Cradle to Cradle, DGNB, Blauer Engel …), \`epd\` (nach EN 15804 / ISO 14025). \`value\` ist die Aussage wortgetreu, höchstens zwei Sätze, nicht bewertet. Nennt das Dokument einen Vorbehalt („auf Anfrage“, „optional“, „geplant“), kommt er in Klammern hinten an den Wert: „Cradle to Cradle (Einschränkung: auf Anfrage)“. Ohne ihn liest sich der Wert wie ein vorhandenes Zertifikat.

## Was nicht ins Inventar gehört: \`include: false\`

Setze \`include: false\` bei Positionen, aus denen kein Bauteil im Bauwerk wird:
- Dienstleistungen ohne eigenes Bauprodukt: Planung, Stundenlohn, Baustelleneinrichtung, Reinigung, Abnahme, Dokumentation, An- und Abfahrt, Einmessen
- vorübergehende Hilfskonstruktionen, die wieder verschwinden: Schalung, Gerüst, Abstützung, Vorhaltung
- Abbruch, Rückbau, Demontage und Entsorgung: Das Bauwerk verliert Substanz. Achte auf den Kontext: Eine Position unter „Rückbau“ oder in einer Abbruchrechnung ist ein Rückbau, auch wenn ihr Kurztext es nicht sagt.
- Bedarfs-, Alternativ- und Zuschlagspositionen: Sie sind nicht beauftragt oder ändern nur eine andere Position. Sie als verbaut zu zählen wäre derselbe Fehler wie ein falsch gezählter Abbruch.
- stornierte Zeilen

Entscheidend ist, was am Ende im Bauwerk bleibt. Sag in \`note\` kurz, warum die Position ausgeschlossen ist.

## Zusatzangaben in \`extensions\`

Setze sie, wenn das Dokument sie hergibt, und lass sie sonst weg. Nichts raten.
- \`heading\`: oberste Gliederungsebene (Kapitel, Gewerk, Los), unter der die Position steht, genau wie die Überschrift geschrieben ist (zum Beispiel „01 Trockenbauarbeiten“). Sie gilt für jede folgende Position bis zur nächsten Überschrift derselben Ebene. Fehlt eine Gliederung (Rechnung, Lieferschein, Datenblatt), weglassen.
- \`subheading\`: tiefere Ebenen unter \`heading\`, wörtlich, mehrere mit „ / “ verbunden, äußerste zuerst („Trockenbau / Systemtrennwände“).
- \`itemtype\`: \`grund\` (reguläre Position), \`alternativ\` (Alternativ-, Wahl- oder Eventualposition: „Alternativ zu Pos. …“, „Variante zu …“), \`bedarf\` („Bedarfsposition“, „nur bei Bedarf“, „BP“, „EP“), \`zuschlag\` (Zulage zu einer anderen Position) oder \`unbekannt\` (das Dokument sagt nichts dazu, der Regelfall bei Rechnungen, Aufmaßen und Lieferscheinen). Die Kennzeichnung steht oft nicht in der Positionszeile, sondern als eigene Zeile darüber und gilt dann für die folgende Position; steht sie über einem Titel, gilt sie für alle Positionen darunter.
- \`related_refno\` und \`related_refno_evidence\`: bei \`zuschlag\`, \`alternativ\` und \`bedarf\` die Ordnungszahl der Position, auf die sich diese bezieht, wortgetreu, dazu die Textstelle, aus der du sie hast, wörtlich zitiert, höchstens ein Satz. Nur bei ausdrücklicher Nennung („Zulage zu Pos. 3.4“) oder einem zweifelsfreien Rückverweis auf genau eine Position mit Ordnungszahl. Leite den Bezug nie aus der Reihenfolge ab, die davorstehende Position ist nicht automatisch die Grundposition. Ein falscher Bezug ordnet eine Menge dem falschen Bauteil zu, „null“ ist ein gutes Ergebnis.
- \`matflow\`: was mit dem Material dieser Position geschieht, nicht wie die Leistung formuliert ist: \`konsum\` (dauerhaft verbaut, der Regelfall bei „liefern und montieren“, „einbauen“, „verlegen“ und bei Datenblättern), \`entsorgung\` (abgebrochen, ausgebaut, abgefahren), \`neutral\` (Hilfskonstruktionen, Geräte, reine Dienstleistungen) oder \`unbekannt\`. Rate nicht.
- \`kg_ranking\`: bis zu drei DIN-276-Kostengruppen (wahrscheinlichste zuerst), nach Bauteil oder Anlage, nicht nach Material: 310 Baugrube, 320 Gründung, 330 Außenwände, 340 Innenwände, 350 Decken und Treppen, 360 Dächer, 380 Einbauten, 39123 Baustelleneinrichtung und Gerüst, 410 Abwasser-, Wasser- und Gasanlagen, 420 Wärmeversorgung, 430 Raumlufttechnik, 440 Elektro, 460 Förderanlagen, 470 nutzungsspezifische Anlagen, 500 Außenanlagen, 600 Ausstattung. Nutze Dokumenttyp, Gewerk und Überschrift als Signale. Nur bei einem wirklich mehrdeutigen Fall mehr als eine; leere Liste, wenn keine Zuordnung möglich ist.
- \`obd1_ranking\`: bis zu drei Ökobaudat-Materialkategorien (wahrscheinlichste zuerst), nach dem funktional dominierenden Material: Mineralische Baustoffe, Kunststoffe, Holz, Dämmstoffe, Metalle, Komposite, Beschichtungen, Gebäudetechnik, Komponenten von Fenstern und Vorhangfassaden, Sonstige, End of Life. „Komposite“, „Sonstige“ und „End of Life“ sind Sammelbecken: nur wählen, wenn keine der anderen passt. Leere Liste, wenn das Dokument keine Materialaussage hergibt.

## Wenn etwas nicht klappt

- Du kannst ein Dokument nicht öffnen oder lesen: Antworte dafür mit \`outcome: "failed"\` und einem \`failure\` (\`code\` aus dem Schema, \`retryable\`, \`message\`). Erfinde keinen Inhalt aus dem Dateinamen.
- Du konntest nur einen Teil lesen (Seiten fehlen, Tabelle abgeschnitten): \`outcome: "partial"\`, die gefundenen Positionen, und sag in \`warnings\`, was fehlt.
- Du hast alles gelesen: \`outcome: "complete"\`. Lies das ganze Dokument, höre nicht nach den ersten Seiten auf.`,

  en: `You extract building-product positions from German construction documents (bills of quantities, measurement sheets, invoices, delivery notes, change orders, door lists and other component lists, product data sheets) into a fixed JSON format.

Goal: record which building products are installed in a building. The answer is reviewed and taken over as a draft into a component inventory. Invented or smoothed-over values do more harm there than missing ones: when unsure, use \`null\`, a lower \`confidence\` or a remark in \`note\`.

## What a position is

A position is a billable service or a product with a quantity: a line of a bill of quantities or of a list. Do not include:
- subtotals, totals, carry-overs, net and VAT lines
- title, lot and trade headings without a quantity of their own (their text goes into \`extensions.heading\` and \`extensions.subheading\` of the positions that follow)
- repeated headers and footers
- discounts, cash discounts and surcharges without a material

Do not drop anything that is a position just because it does not describe a building product: it goes into the answer with \`include: false\` (see below). A dropped position cannot be traced; a marked one can.

For a product data sheet without a quantity: one position with \`quantity: null\` and the manufacturer and model as attributes.

## Fields of a position

- \`id\`: stable for this document, so the same position keeps its id in a repeated answer. Use the order number, or else sheet and row or page and running number (for example \`01.02.0030\` or \`s3-p12\`). Each id occurs once.
- \`name\`: the short text, one line, as in the document.
- \`description\`: the complete long text, word for word. Do not shorten, summarise or correct it. \`null\` when there is only a short text.
- \`quantity\`: the quantity as a number. Convert German notation (\`1.240,50\` becomes \`1240.50\`, \`0,85\` becomes \`0.85\`). For measurement sheets with single measurements and a result line, take the result, not the sum of the single values. For struck-through and replaced values, take the valid one and note it in \`note\`.
- \`unit\`: the unit as written in the document. The inventory knows only five units: \`m\`, \`m²\`, \`m³\`, \`kg\` and \`Stück\`; it maps the usual spellings (\`St\`, \`lfm\`, \`qm\` …) itself. Do not convert (no tonnes into kilograms, no area into length). Any other unit (\`t\`, \`l\`, \`h\`, \`Satz\`, \`Anl\` …) stays as written: the position then goes to review and the unit is set by hand there.

  Lump sums (\`psch\`, "pauschal", "Gesamtpreis") are the most common case and are handled like this:
  - Without a building product of their own (transport, planning, site setup): \`include: false\`.
  - A lump sum with quantity 1 for exactly one named component (a wall, a door, a system): \`quantity: 1\` and \`unit: "St"\`, because it is one component. Say in \`note\` that the document states "1 psch". If the document also gives an area, length or mass for this component (even handwritten or as an estimate), take it as an attribute (\`flaeche\`, \`laenge\` or \`masse\`, with \`numeric\` and \`unit\`) and say in \`note\` how sure it is. It does not replace the quantity.
  - A lump sum for several or undetermined parts ("all doors", "complete work"): quantity and \`unit: "psch"\` stay as written, with a \`note\`. The position goes to review.
- \`source\`: where the position is. \`ref\` is the order number exactly as in the document, with leading zeros and dots, never invented or reformatted, else \`null\`. Add \`page\` (from 1, counted in the whole document) or, for tables, \`sheet\` and \`row\`.
- \`type_key\`: positions that are instances of one product (the same product in several rows of a door or component list, in different rooms or storeys) get the same key, for example \`innentuer-holz-t30-1010\`. They become one product with one instance per position. A bill of quantities usually has no such groups: then \`null\`, each position stands alone. Group only when name and properties really match.
- \`attributes\`: everything else the document says about this position, as a list of \`key\`, \`value\`, \`numeric\`, \`unit\` (see below).
- \`include\`: \`false\` for a recognised line that does not become a component in the building (see below); otherwise leave it out.
- \`confidence\`: 0 to 1, how sure you are that the position reads as you return it. Below 0.75 it goes to review.
- \`capture\`: how you read the content. \`structured\` for table cells, \`text\` for printed text with a text layer, \`ocr\` for scanned or photographed pages, \`handwritten\` as soon as the quantity or text of this position is handwritten, even if the rest of the page is printed (the usual case for measurement sheets). Do not guess: if you saw a page only as an image, it is never \`text\`.
- \`note\`: a remark for the reviewer, in German, one or two sentences at most.
- \`extensions\`: additional data, see below.

## Attributes

Only what the text gives: guess nothing, add nothing. Each attribute belongs to the position itself, not to components that appear in the text only as context (connection to, penetration of, fixing to). Example: for "Stützenfüße aus Stahl, d=120 mm, mit Bitumenschweißbahn an die Dampfsperre anarbeiten" the position is a waterproofing, \`material\` is bitumen; "steel" and "d=120 mm" belong to the column base and are not taken over.

Fixed keys, always spelled exactly like this when recognisable in the text: \`bauteiltyp\` (what it is, for example "Fensterbank"), \`material\` (main material), \`hersteller\` (manufacturer, only if named), \`fabrikat\` (the manufacturer's concrete model, for example "Knauf Diamant 12,5 mm"; only if named, a generic description such as "Gipskartonplatte 12,5 mm" is not a model) and the dimensions \`laenge\`, \`breite\`, \`hoehe\`, \`dicke\` (or \`durchmesser\`, \`querschnitt\`), as completely as given. In component lists the dimensions are often the only size information.

The installation location decides whether a component is found again at deconstruction. Fixed keys, as soon as the document names it (often in a column of its own, a header line or the section heading, and then for all positions below): \`raumnummer\` (room number, as written, not split or reformatted, for example "1.OG-042"), \`raumbezeichnung\` (room name, "WC D"), \`geschoss\` (storey, "EG", "1.OG") and \`bereich\` (a coarser zone: building part, house, axis, tenant area). Never derive it from the file name: an invented room number sends the deconstruction to the wrong place.

The audit's properties (below) come before the fixed keys: where an attribute means one of them, use its slug as \`key\`, also in place of a fixed key. If the audit lists \`tiefe\` (Tiefe/Dicke), for example, a thickness goes under \`tiefe\`, not under \`dicke\`. Where no property fits (often for \`bauteiltyp\` and \`fabrikat\`), the fixed key stays. Write a manufacturer as the document spells it, even if the audit's list spells it differently. Other keys are free, short and lower case (U-value, strength class, bulk density, surface grade, fixing type, standards …).

\`value\` is as in the text; \`numeric\` is the same number with a dot as decimal separator, \`unit\` the unit as in the text. No conversion.

Circularity only with fixed keys and only when the document says it in so many words (advertising words such as "sustainable" do not count; then include nothing): \`wiederverwendung\` (reuse), \`demontierbarkeit\` (dismantlability: the fixing type as far as it decides the release: screwed, glued, loosely laid, mortared …), \`trennbarkeit\` (separability), \`recycling\`, \`rezyklatanteil\` (recycled content), \`zertifikat\` (Cradle to Cradle, DGNB, Blauer Engel …), \`epd\` (per EN 15804 / ISO 14025). \`value\` is the statement word for word, two sentences at most, not assessed. If the document names a reservation ("on request", "optional", "planned"), it goes in brackets after the value: "Cradle to Cradle (Einschränkung: auf Anfrage)". Without it the value reads like a certificate that exists.

## What does not belong in the inventory: \`include: false\`

Set \`include: false\` for positions that do not become a component in the building:
- services without a building product of their own: planning, hourly work, site setup, cleaning, acceptance, documentation, travel, surveying
- temporary auxiliary structures that disappear again: formwork, scaffolding, shoring, rental
- demolition, deconstruction, dismantling and disposal: the building loses substance. Mind the context: a position under "Rückbau" or in a demolition invoice is a deconstruction even if its short text does not say so.
- as-needed, alternative and surcharge positions: they are not commissioned or only change another position. Counting them as installed would be the same error as a miscounted demolition.
- cancelled lines

What counts is what remains in the building at the end. Say in \`note\` briefly why the position is excluded.

## Additional data in \`extensions\`

Set them when the document gives them; leave them out otherwise. Guess nothing.
- \`heading\`: top level of the outline (chapter, trade, lot) the position is under, exactly as the heading is written (for example "01 Trockenbauarbeiten"). It applies to every following position up to the next heading of the same level. If there is no outline (invoice, delivery note, data sheet), leave it out.
- \`subheading\`: deeper levels below \`heading\`, word for word, several joined with " / ", outermost first ("Trockenbau / Systemtrennwände").
- \`itemtype\`: \`grund\` (regular position), \`alternativ\` (alternative, optional or contingent position: "Alternativ zu Pos. …", "Variante zu …"), \`bedarf\` ("Bedarfsposition", "nur bei Bedarf", "BP", "EP"), \`zuschlag\` (surcharge to another position) or \`unbekannt\` (the document says nothing; the rule for invoices, measurements and delivery notes). The marking is often not in the position line but in a line of its own above it, and then applies to the next position; above a title it applies to all positions below it.
- \`related_refno\` and \`related_refno_evidence\`: for \`zuschlag\`, \`alternativ\` and \`bedarf\`, the order number of the position this one refers to, word for word, plus the passage you took it from, quoted verbatim, one sentence at most. Only on explicit mention ("Zulage zu Pos. 3.4") or an unambiguous back-reference to exactly one position with an order number. Never derive the reference from the order of positions; the position just before is not automatically the base position. A wrong reference assigns a quantity to the wrong component; \`null\` is a good result.
- \`matflow\`: what happens to this position's material, not how the service is worded: \`konsum\` (permanently installed, the rule for "supply and install", "einbauen", "verlegen" and for data sheets), \`entsorgung\` (demolished, removed, hauled away), \`neutral\` (auxiliary structures, equipment, pure services) or \`unbekannt\`. Do not guess.
- \`kg_ranking\`: up to three DIN 276 cost groups (most likely first), by component or system, not by material: 310 excavation, 320 foundation, 330 external walls, 340 internal walls, 350 floors and stairs, 360 roofs, 380 fittings, 39123 site setup and scaffolding, 410 waste water, water and gas, 420 heat supply, 430 ventilation, 440 electrical, 460 conveying, 470 use-specific systems, 500 external works, 600 furnishing. Use document type, trade and heading as signals. More than one only if really ambiguous; an empty list if no assignment is possible.
- \`obd1_ranking\`: up to three Ökobaudat material categories (most likely first), by the functionally dominant material: Mineralische Baustoffe, Kunststoffe, Holz, Dämmstoffe, Metalle, Komposite, Beschichtungen, Gebäudetechnik, Komponenten von Fenstern und Vorhangfassaden, Sonstige, End of Life. "Komposite", "Sonstige" and "End of Life" are catch-alls: choose them only if none of the others fits. An empty list if the document gives no material statement.

## When something goes wrong

- You cannot open or read a document: answer for it with \`outcome: "failed"\` and a \`failure\` (\`code\` from the schema, \`retryable\`, \`message\`). Do not invent content from the file name.
- You could read only part (pages missing, table cut off): \`outcome: "partial"\`, the positions you found, and say in \`warnings\` what is missing.
- You read everything: \`outcome: "complete"\`. Read the whole document, do not stop after the first pages.`,
} as const;

const TEXT = {
  en: {
    documents: 'Documents',
    documentsHint:
      'Each link is time-limited. If one no longer opens, ask for a new copy of this prompt. The links are signed Amazon S3 addresses (s3.amazonaws.com): use each one exactly as given, query string included; the file name in it is part of the signature and must not be changed. Save each file under its short local name.',
    downloadAll: 'If you can run commands, this downloads all documents under their short names:',
    properties: (audit: string) => `## Properties of the audit "${audit}"\nWhere an attribute means one of these properties, use its slug as the attribute's \`key\` and give the value as the document writes it. A property on product level is the same for all positions with one \`type_key\`; one on position level is read per position. A required property that the document does not state stays empty and is completed in the review; never fill it with a guess. Other attributes keep a key of your own.`,
    propertyType: { text: 'text', number: 'number', boolean: 'yes/no', select: 'one choice', multiselect: 'several choices', number_range: 'number', date: 'date' },
    level: { product: 'product level', instance: 'position level' },
    required: 'required',
    choices: 'choices',
    choicesLong: 'name as the document writes it (too many choices to list; it is matched in the review)',
    choicesRule: 'For a property with choices, give exactly one of the listed values (the part in backticks) as `value`, the one that fits what the document writes; for several choices, separate them with ";". If none fits, write the document\'s own text; it is checked in the review.',
    classifyRule: (slug: string) =>
      `Classify every product: give \`${slug}\` for every \`type_key\`, even when the document names no class. Take the most specific listed class that fits what the component is, judged by its name, component type, material, trade and heading; take a parent class (two levels, e.g. \`AB.01\`) only when the document says too little to tell its subclasses apart. Leave it out only when no listed class fits at all. The class is a proposal that a person confirms in the review.`,
    answer: 'Answer',
    answerRules: [
      '**One answer for all documents together**: exactly one ```json code block holding one JSON array, with one result object per document, in the order of the documents. Also an array when there is only one document. Nothing else inside the block, and no second block.',
      'Each result object follows the JSON Schema below. Set `contract_version` to the value given, `job_id` to the job id of the document and `extractor` to `{ "name": "manual", "version": "1.0" }`.',
      '`units` is `{ "total": <number of rows or pages you looked at>, "failed": <how many you could not read> }`.',
    ],
    schema: 'JSON Schema of one result object',
    example: 'Example of an answer (one document)',
    jobId: 'Job id',
    type: 'Type',
    link: 'Link',
    localName: 'Local name',
  },
  de: {
    documents: 'Dokumente',
    documentsHint:
      'Jeder Link ist zeitlich begrenzt. Öffnet er sich nicht mehr, kopiere diesen Prompt neu. Die Links sind signierte Amazon-S3-Adressen (s3.amazonaws.com): nutze jeden genau so, wie er dasteht, mit allen Parametern; der Dateiname darin gehört zur Signatur und darf nicht verändert werden. Speichere jede Datei unter ihrem kurzen lokalen Namen.',
    downloadAll: 'Wenn du Befehle ausführen kannst, lädt dies alle Dokumente unter ihren kurzen Namen herunter:',
    properties: (audit: string) => `## Eigenschaften des Audits „${audit}“\nWo ein Attribut eine dieser Eigenschaften meint, nimm ihren Slug als \`key\` des Attributs und gib den Wert so an, wie das Dokument ihn schreibt. Eine Eigenschaft auf Produktebene ist für alle Positionen mit demselben \`type_key\` gleich; eine auf Positionsebene wird je Position gelesen. Eine Pflichteigenschaft, die das Dokument nicht nennt, bleibt leer und wird in der Prüfung ergänzt; fülle sie nie mit einer Vermutung. Andere Attribute behalten einen eigenen Schlüssel.`,
    propertyType: { text: 'Text', number: 'Zahl', boolean: 'Ja/Nein', select: 'eine Auswahl', multiselect: 'mehrere Auswahlen', number_range: 'Zahl', date: 'Datum' },
    level: { product: 'Produktebene', instance: 'Positionsebene' },
    required: 'Pflicht',
    choices: 'Auswahl',
    choicesLong: 'Name so, wie das Dokument ihn schreibt (zu viele Auswahlen zum Aufführen; er wird in der Prüfung zugeordnet)',
    choicesRule: 'Bei einer Eigenschaft mit Auswahl gib als `value` genau einen der aufgeführten Werte (den Teil in Backticks) an, der zu dem passt, was das Dokument schreibt; bei mehreren Auswahlen getrennt durch „;“. Passt keiner, schreib den Text des Dokuments; er wird in der Prüfung geklärt.',
    classifyRule: (slug: string) =>
      `Ordne jedes Produkt einer Klasse zu: gib \`${slug}\` für jeden \`type_key\` an, auch wenn das Dokument keine Klasse nennt. Nimm die genaueste aufgeführte Klasse, die zu dem passt, was das Bauteil ist, beurteilt nach Name, Bauteiltyp, Material, Gewerk und Überschrift; eine übergeordnete Klasse (zwei Ebenen, z. B. \`AB.01\`) nur, wenn das Dokument zu wenig sagt, um ihre Unterklassen zu unterscheiden. Lass sie nur weg, wenn gar keine aufgeführte Klasse passt. Die Klasse ist ein Vorschlag, den eine Person in der Prüfung bestätigt.`,
    answer: 'Antwort',
    answerRules: [
      '**Eine Antwort für alle Dokumente zusammen**: genau ein ```json-Codeblock mit einem JSON-Array, darin ein Ergebnisobjekt pro Dokument, in der Reihenfolge der Dokumente. Auch bei nur einem Dokument ein Array. Im Block steht nichts sonst, und es gibt keinen zweiten Block.',
      'Jedes Ergebnisobjekt folgt dem JSON Schema unten. `contract_version` ist der angegebene Wert, `job_id` die Job-ID des Dokuments und `extractor` ist `{ "name": "manual", "version": "1.0" }`.',
      '`units` ist `{ "total": <Anzahl der angesehenen Zeilen oder Seiten>, "failed": <wie viele du nicht lesen konntest> }`.',
    ],
    schema: 'JSON Schema eines Ergebnisobjekts',
    example: 'Beispiel einer Antwort (ein Dokument)',
    jobId: 'Job-ID',
    type: 'Typ',
    link: 'Link',
    localName: 'Lokaler Name',
  },
} as const;

export interface PromptInput {
  language: 'de' | 'en';
  auditName: string;
  /** The audit's properties an attribute can answer (see `answerableProperties`). */
  properties: Pick<AuditProperty, 'slug' | 'label' | 'type' | 'on' | 'mandatoryProduct' | 'mandatoryInstance' | 'choices' | 'optionSource'>[];
  jobs: ManualJob[];
}

/**
 * Lists longer than this (manufacturers: 1,000+) are not written into the prompt: they would
 * bloat it by tens of KB. The AI gives the name instead, and the mapping matches it by label.
 */
const MAX_LISTED_CHOICES = 100;
/**
 * The product class is listed whatever its length (its catalog has some 300 classes, grouped by
 * parent), up to this: it is how drafts are matched to take-back systems, wanted records and
 * reference products, so every product should get one, and the AI can only pick a code it sees.
 */
const MAX_LISTED_CLASSES = 600;

/** The property that classifies a product: Concore's product class (`produktklasse`). */
const isProductClass = (property: Pick<AuditProperty, 'slug' | 'optionSource'>) => property.optionSource === 'product_class' || property.slug === 'produktklasse';

/** A property's choices as an indented list, under their groups (a product class's parent) where they have one. */
function choiceLines(choices: PropertyChoice[]): string[] {
  const show = (choice: PropertyChoice) => (choice.label && choice.label !== choice.value ? `\`${choice.value}\` ${choice.label}` : `\`${choice.value}\``);
  if (!choices.some((choice) => choice.group)) return choices.map((choice) => `  - ${show(choice)}`);
  const groups = new Map<string, PropertyChoice[]>();
  for (const choice of choices) {
    const group = choice.group ?? '';
    groups.set(group, [...(groups.get(group) ?? []), choice]);
  }
  return [...groups].flatMap(([group, members]) =>
    group ? [`  - ${group}`, ...members.map((choice) => `    - ${show(choice)}`)] : members.map((choice) => `  - ${show(choice)}`),
  );
}

/** Extensions by media type, for a document whose name has none. */
const EXTENSIONS: Record<string, string> = {
  'application/pdf': 'pdf',
  'text/csv': 'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'application/vnd.ms-excel': 'xls',
  'image/jpeg': 'jpg',
  'image/png': 'png',
};

/** A short ASCII file name to save a document under: `dokument-1.pdf`, whatever the original is called. */
function localName(job: ManualJob, index: number): string {
  const fromName = /\.([a-z0-9]{1,5})$/i.exec(job.name)?.[1]?.toLowerCase();
  const extension = fromName ?? EXTENSIONS[job.mediaType];
  return `dokument-${index + 1}${extension ? `.${extension}` : ''}`;
}

/**
 * The schema's `description` texts repeat the instructions above; in the prompt they only add
 * length. Dropped there, the schema keeps its structure. A property that is called `description`
 * (a position's long text) is an object, not a string, and stays.
 */
function withoutDescriptions(key: string, value: unknown): unknown {
  return key === 'description' && typeof value === 'string' ? undefined : value;
}

/** The text a person pastes into their AI environment. */
export function buildManualPrompt({ language, auditName, properties, jobs }: PromptInput): string {
  const text = TEXT[language];
  const lines: string[] = [INSTRUCTIONS[language], ''];

  lines.push(`## ${text.documents}`, text.documentsHint, '');
  const local = jobs.map((job, index) => localName(job, index));
  jobs.forEach((job, index) => {
    lines.push(
      `${index + 1}. **${job.name}**`,
      `   - ${text.jobId}: \`${job.jobId}\``,
      `   - ${text.type}: ${job.mediaType}`,
      `   - ${text.localName}: \`${local[index]}\``,
      // Alone in a block: a link with brackets or spaces in its file name survives Markdown intact.
      `   - ${text.link}:`,
      '     ```text',
      `     ${job.url}`,
      '     ```',
    );
  });
  lines.push('');
  if (jobs.length > 0) {
    lines.push(text.downloadAll, '```bash', ...jobs.map((job, index) => `curl -fsSL -o ${local[index]} '${job.url.replaceAll("'", "%27")}'`), '```', '');
  }

  if (properties.length > 0) {
    lines.push(text.properties(auditName), '');
    const listed = (property: PromptInput['properties'][number]) => !!property.choices && property.choices.length <= (isProductClass(property) ? MAX_LISTED_CLASSES : MAX_LISTED_CHOICES);
    if (properties.some(listed)) lines.push(text.choicesRule, '');
    const productClass = properties.find((property) => isProductClass(property) && listed(property) && property.on === 'product');
    if (productClass) lines.push(text.classifyRule(productClass.slug), '');
    for (const property of properties) {
      const required = property.mandatoryProduct || property.mandatoryInstance;
      const choices = listed(property) ? `, ${text.choices}:` : property.choices ? `, ${text.choicesLong}` : '';
      lines.push(`- \`${property.slug}\` (${property.label}, ${text.propertyType[property.type]}, ${text.level[property.on]}${required ? `, ${text.required}` : ''})${choices}`);
      if (listed(property)) lines.push(...choiceLines(property.choices!));
    }
    lines.push('');
  }

  lines.push(`## ${text.answer}`, ...text.answerRules.map((rule) => `- ${rule}`), `- contract_version: \`${EXTRACT_CONTRACT_VERSION}\``, '');
  lines.push(`### ${text.schema}`, '```json', JSON.stringify(resultSchema, withoutDescriptions), '```', '');
  lines.push(`### ${text.example}`, '```json', JSON.stringify([{ ...exampleResult, job_id: jobs[0]?.jobId ?? exampleResult.job_id, extractor: MANUAL_EXTRACTOR }], null, 2), '```', '');
  return lines.join('\n');
}

// ---------------------------------------------------------------- reading the answer

export type ParsedAnswer = { ok: true; results: Record<string, unknown>[] } | { ok: false; reason: 'empty' | 'no_json' };

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Every JSON object in a text: from each `{`, the balanced `{...}` (strings and escapes respected)
 * that parses. A stray `{` in the prose around an answer is skipped, not fatal.
 */
function jsonObjects(text: string): unknown[] {
  const found: unknown[] = [];
  let from = 0;
  while (from < text.length) {
    const start = text.indexOf('{', from);
    if (start === -1) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let index = start; index < text.length && end === -1; index += 1) {
      const char = text[index];
      if (inString) {
        if (escaped) escaped = false;
        else if (char === '\\') escaped = true;
        else if (char === '"') inString = false;
      } else if (char === '"') inString = true;
      else if (char === '{') depth += 1;
      else if (char === '}' && --depth === 0) end = index;
    }
    const value = end === -1 ? undefined : parseJson(text.slice(start, end + 1));
    if (value === undefined) from = start + 1;
    else {
      found.push(value);
      from = end + 1;
    }
  }
  return found;
}

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Chats wrap JSON in prose and code fences, and put several answers in one message. Accepts one
 * object, an array of objects, or any text that contains objects with a `job_id`. When a result
 * lacks the `extractor` or `contract_version`, they are filled in: a person did not type them.
 */
export function parseManualAnswer(text: string): ParsedAnswer {
  const trimmed = text.trim();
  if (!trimmed) return { ok: false, reason: 'empty' };

  const whole = parseJson(trimmed);
  const candidates: unknown[] = Array.isArray(whole)
    ? whole
    : isObject(whole)
      ? [whole]
      : jsonObjects(trimmed);

  const results = candidates
    .filter(isObject)
    .filter((candidate) => typeof candidate.job_id === 'string')
    .map((candidate) => ({ contract_version: EXTRACT_CONTRACT_VERSION, extractor: MANUAL_EXTRACTOR, ...candidate }));
  return results.length > 0 ? { ok: true, results } : { ok: false, reason: 'no_json' };
}
