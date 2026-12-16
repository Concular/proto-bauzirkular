"""
Extraktion von Bauprodukt-Positionen aus PDF-Baudokumentation.

Eigenstaendiges Paket ohne Datenbankzugriff. Ergebnis sind JSON-Artefakte
unter output/, die von setup/ eingelesen werden.

Diese Trennung ist beabsichtigt: der Extraktionslauf kostet Geld und findet
einmal je Dokument statt, der Datenbankaufbau in setup/ ist kostenlos und
beliebig wiederholbar. Wuerde die Extraktion direkt in die Datenbank
schreiben, wuerde jeder Schema-Neuaufbau (Base.metadata.drop_all) die
bezahlten Ergebnisse vernichten.
"""
