"""Konstanten für peBs Einkäufe."""

from __future__ import annotations

from typing import Final

DOMAIN: Final = "pebs_einkaeufe"
NAME: Final = "peBs Einkäufe"
VERSION: Final = "1.20.0"

SPEICHER_SCHLUESSEL: Final = DOMAIN
SPEICHER_VERSION: Final = 1
SIGNAL_NEU: Final = f"{DOMAIN}_neu"  # Dispatcher: neue Daten (Karte, Sensor)
EREIGNIS_NEU: Final = f"{DOMAIN}_neu"  # Ereignis für andere Integrationen (peBs Kontoauszüge holt die Bons neu)

STATIC_URL: Final = "/pebs_einkaeufe_static"
KARTE_TYP: Final = "custom:pebs-einkaeufe-karte"
KARTE_URL: Final = f"{STATIC_URL}/pebs-einkaeufe-karte.js?v={VERSION}"
WS_ORT: Final = f"{DOMAIN}/ort"
WS_ABO: Final = f"{DOMAIN}/abonnieren"

START_VERZOEGERUNG_S: Final = 90  # nach dem Start: erst lesen, wenn die anderen Integrationen geladen sind
INTERVALL_MIN: Final = 60  # zur Sicherheit stündlich neu lesen (sonst auf Signal)
NACHLAUF_S: Final = 20  # Signale anderer Integrationen kurz sammeln

# peBs Assistent: Kassenzettel mit Positionen (Feld „einkauf“ der Auswertung) und „Werte lesen“ für ältere Bons
ASSISTENT_DOMAIN: Final = "pebs_assistent"
ASSISTENT_BELEGE: Final = "einkauf_belege"
ASSISTENT_LESEN: Final = "werte_lesen"
ASSISTENT_NACHHOLEN: Final = "einkauf_nachholen"
ASSISTENT_SIGNAL: Final = "pebs_assistent_neu"
ASSISTENT_EREIGNIS_WERTE: Final = "pebs_assistent_werte_gelesen"
# peBs Kontoauszüge: welche Buchung zu welchem Bon gehört (Teil „einkaeufe“ des Dienstes daten) und die Kategorien
KONTO_DOMAIN: Final = "pebs_kontoauszuege"
KONTO_SIGNAL: Final = "pebs_kontoauszuege_neu"

# Dienste
DIENST_DATEN: Final = "daten"
DIENST_AKTUALISIEREN: Final = "aktualisieren"
DIENST_KATEGORIEN: Final = "kategorien"
DIENST_BONS: Final = "bons"
DIENST_PERSONEN: Final = "personen"  # ab 1.1.0: Artikel je Person für peBs Kostenaufstellung
DIENST_DOPPELT: Final = "doppelt"  # ab 1.2.0: gleiche Kassenzettel – einen behalten oder verschiedene Einkäufe
DIENST_POSITION: Final = "position"
DIENST_PRODUKT: Final = "produkt"
DIENST_BON: Final = "bon"
DIENST_KONTO: Final = "konto_zuordnung"
DIENST_NACHLESEN: Final = "nachlesen"
DIENST_NACHHOLEN: Final = "nachholen"
SELBST_LESEN_H: Final = 36  # ab 1.11.0: so lange auf die Antwort eines eigenen Auftrags „neu lesen“ warten
DIENST_BON_STAND: Final = "bon_stand"  # ab 1.11.0: angekommen, gelesen, Summe? (Paperless-Ordnung)
DIENST_BELEG: Final = "beleg"  # ab 1.14.0: Belegformular des peBs Assistenten (holen, speichern, neu lesen …)
DIENST_ASSISTENT_OFFEN: Final = "assistent_offen"
DIENST_ASSISTENT_ENTSCHEIDEN: Final = "assistent_entscheiden"
# peBs-Verbund (ab 1.6.0): Zentrale im peBs Assistenten (docs/verbund.md dort) – Kassenzettel zu Bezügen anderer
# Integrationen (Dokument im Assistenten, Paperless-Kennung, Buchung in peBs Kontoauszüge); nur lesen
DIENST_VERBUND_SUCHEN: Final = "verbund_suchen"
DIENST_VERBUND_KORREKTUR: Final = "verbund_korrektur"  # ab 1.7.0
VERBUND_NAME: Final = "peBs Einkäufe"
DIENSTE: Final = (DIENST_DATEN, DIENST_AKTUALISIEREN, DIENST_KATEGORIEN, DIENST_BONS, DIENST_PERSONEN, DIENST_POSITION,
                  DIENST_PRODUKT, DIENST_BON, DIENST_DOPPELT, DIENST_KONTO, DIENST_NACHLESEN, DIENST_NACHHOLEN,
                  DIENST_ASSISTENT_OFFEN, DIENST_ASSISTENT_ENTSCHEIDEN, DIENST_VERBUND_SUCHEN,
                  DIENST_VERBUND_KORREKTUR, DIENST_BON_STAND, DIENST_BELEG)
NUR_ANTWORT: Final = (DIENST_DATEN, DIENST_KATEGORIEN, DIENST_BONS, DIENST_PERSONEN, DIENST_ASSISTENT_OFFEN,
                      DIENST_VERBUND_SUCHEN, DIENST_BON_STAND)

# Kategorien der Positionen. Kennungen nie ändern (stehen in Produkten, Korrekturen und bei Claude); neue hinten vor
# „sonstiges“ anfügen. bereich: lebensmittel | haushalt | sonstiges (Gruppen in der Karte). konto: Kategorie in peBs
# Kontoauszüge, in die der Teil der Buchung fällt („“ = die Kategorie der Buchung bleibt).
KATEGORIEN: Final = (
    {"id": "obst_gemuese", "name": "Obst & Gemüse", "icon": "mdi:food-apple-outline", "bereich": "lebensmittel",
     "beispiele": "Obst, Gemüse, Salat, Kräuter, Kartoffeln, Nüsse"},
    {"id": "brot", "name": "Brot & Backwaren", "icon": "mdi:baguette", "bereich": "lebensmittel",
     "beispiele": "Brot, Brötchen, Kuchen, Toast, Backwaren vom Bäcker"},
    {"id": "milch", "name": "Milch, Käse & Eier", "icon": "mdi:cheese", "bereich": "lebensmittel",
     "beispiele": "Milch, Joghurt, Quark, Butter, Sahne, Käse, Eier"},
    {"id": "fleisch", "name": "Fleisch, Wurst & Fisch", "icon": "mdi:food-steak", "bereich": "lebensmittel",
     "beispiele": "Fleisch, Wurst, Aufschnitt, Fisch, vegetarischer Ersatz"},
    {"id": "tiefkuehl", "name": "Tiefkühl", "icon": "mdi:snowflake", "bereich": "lebensmittel",
     "beispiele": "Tiefkühlpizza, Eis, TK-Gemüse, Pommes"},
    {"id": "vorrat", "name": "Vorrat & Fertiges", "icon": "mdi:pasta", "bereich": "lebensmittel",
     "beispiele": "Nudeln, Reis, Mehl, Zucker, Öl, Konserven, Soßen, Gewürze, Müsli, Aufstriche, Fertiggerichte"},
    {"id": "suesses", "name": "Süßes & Snacks", "icon": "mdi:candy-outline", "bereich": "lebensmittel",
     "beispiele": "Schokolade, Süßigkeiten, Kekse, Chips, Knabberzeug"},
    {"id": "getraenke", "name": "Getränke", "icon": "mdi:bottle-soda-outline", "bereich": "lebensmittel",
     "beispiele": "Wasser, Saft, Limonade, Sirup – ohne Alkohol"},
    {"id": "kaffee", "name": "Kaffee & Tee", "icon": "mdi:coffee-outline", "bereich": "lebensmittel",
     "beispiele": "Kaffee, Kapseln, Tee, Kakao"},
    {"id": "alkohol", "name": "Bier, Wein & Spirituosen", "icon": "mdi:glass-wine", "bereich": "lebensmittel",
     "beispiele": "Bier, Wein, Sekt, Spirituosen"},
    {"id": "drogerie", "name": "Drogerie & Körperpflege", "icon": "mdi:lotion-outline", "bereich": "haushalt",
     "beispiele": "Duschgel, Shampoo, Zahnpasta, Deo, Kosmetik, Hygieneartikel"},
    {"id": "putzen", "name": "Putz- & Waschmittel", "icon": "mdi:spray-bottle", "bereich": "haushalt",
     "beispiele": "Waschmittel, Spülmittel, Reiniger, Spülmaschinentabs"},
    {"id": "haushalt", "name": "Haushaltsbedarf", "icon": "mdi:paper-roll-outline", "bereich": "haushalt",
     "beispiele": "Toilettenpapier, Küchenrolle, Müllbeutel, Folien, Batterien, Kerzen"},
    {"id": "gesundheit", "name": "Gesundheit", "icon": "mdi:pill", "bereich": "haushalt",
     "beispiele": "Medikamente ohne Rezept, Pflaster, Nahrungsergänzung"},
    {"id": "tier", "name": "Tierbedarf", "icon": "mdi:paw", "bereich": "haushalt",
     "beispiele": "Tierfutter, Streu, Aquarium, Zubehör"},
    {"id": "kleidung", "name": "Kleidung & Schuhe", "icon": "mdi:tshirt-crew-outline", "bereich": "sonstiges",
     "beispiele": "Kleidung, Schuhe, Socken, Accessoires"},
    {"id": "elektro", "name": "Elektro & Technik", "icon": "mdi:power-plug-outline", "bereich": "sonstiges",
     "beispiele": "Elektrogeräte, Kabel, Lampen, Zubehör"},
    {"id": "haus_garten", "name": "Haus, Garten & Werkzeug", "icon": "mdi:flower-outline", "bereich": "sonstiges",
     "beispiele": "Pflanzen, Erde, Werkzeug, Baumarkt, Deko, Küchenzubehör"},
    {"id": "buero", "name": "Schreibwaren & Büro", "icon": "mdi:pencil-outline", "bereich": "sonstiges",
     "beispiele": "Papier, Stifte, Hefte, Schulbedarf"},
    {"id": "medien", "name": "Bücher & Zeitschriften", "icon": "mdi:book-open-variant", "bereich": "sonstiges",
     "beispiele": "Bücher, Zeitschriften, Zeitungen"},
    {"id": "freizeit", "name": "Spiel, Sport & Hobby", "icon": "mdi:soccer", "bereich": "sonstiges",
     "beispiele": "Spielzeug, Sportartikel, Bastelbedarf, Partybedarf"},
    {"id": "geschenke", "name": "Geschenke & Gutscheine", "icon": "mdi:gift-outline", "bereich": "sonstiges",
     "beispiele": "Geschenke, Geschenkkarten, Blumen zum Verschenken"},
    {"id": "lotto", "name": "Lotto & Glücksspiel", "icon": "mdi:clover", "bereich": "sonstiges",
     "beispiele": "Lotto-Einzahlung, Eurojackpot, Toto, Rubbellose"},
    # ab 1.13.0: jeder Beleg zählt, nicht nur der aus einem Laden
    {"id": "restaurant", "name": "Restaurant & Imbiss", "icon": "mdi:silverware-fork-knife", "bereich": "sonstiges",
     "beispiele": "Speisen und Getränke in Restaurant, Café, Bar, Imbiss, Eisdiele, Trinkgeld"},
    {"id": "eintritt", "name": "Eintritt & Ausflüge", "icon": "mdi:ticket-outline", "bereich": "sonstiges",
     "beispiele": "Schwimmbad, Kino, Freizeitpark, Hüpfburg, Museum, Club, Fahrgeschäfte"},
    {"id": "tanken", "name": "Tanken & Laden", "icon": "mdi:gas-station-outline", "bereich": "sonstiges",
     "beispiele": "Benzin, Diesel, Ladestrom, AdBlue"},
    {"id": "dienstleistung", "name": "Dienstleistung & Parken", "icon": "mdi:account-wrench-outline",
     "bereich": "sonstiges", "beispiele": "Friseur, Kosmetik, Reinigung, Reparatur, Parken, Fahrkarten, Autowäsche"},
    {"id": "pfand", "name": "Pfand", "icon": "mdi:bottle-wine-outline", "bereich": "sonstiges",
     "beispiele": "Flaschenpfand, Leergut (negativ)"},
    {"id": "sonstiges", "name": "Sonstiges", "icon": "mdi:dots-horizontal-circle-outline", "bereich": "sonstiges",
     "beispiele": "alles, was nirgends passt"},
)
# ab 1.12.0: Zeilen, die Claude vor der Kategorie „lotto“ als „sonstiges“ gelesen hat, am Namen erkennen
LOTTO_NAME: Final = r"\b(lotto|eurojackpot|toto|rubbellose?|glücksspirale|gluecksspirale)\b"
KATEGORIE_IDS: Final = tuple(k["id"] for k in KATEGORIEN)
# Wohin ein Teil der Buchung in peBs Kontoauszüge fällt, wenn weder du noch Claude etwas Genaueres angibt. Lebensmittel
# kommen als Unterkategorien unter „Lebensmittel“ – so wird aus „Lebensmittel/Supermarkt“ eine genaue Verteilung.
KONTO_STANDARD: Final = {
    "obst_gemuese": "Lebensmittel/Obst & Gemüse", "brot": "Lebensmittel/Brot & Backwaren",
    "milch": "Lebensmittel/Milch, Käse & Eier", "fleisch": "Lebensmittel/Fleisch, Wurst & Fisch",
    "tiefkuehl": "Lebensmittel/Tiefkühl", "vorrat": "Lebensmittel/Vorrat & Fertiges",
    "suesses": "Lebensmittel/Süßes & Snacks", "getraenke": "Lebensmittel/Getränke",
    "kaffee": "Lebensmittel/Kaffee & Tee",
    "alkohol": "Lebensmittel/Bier, Wein & Spirituosen", "drogerie": "Drogerie/Koerperpflege",
    "putzen": "Drogerie/Putzmittel", "haushalt": "Drogerie/Kuechenbedarf", "gesundheit": "Gesundheit/Apotheke",
    "tier": "Haustiere/Futter & Tierbedarf", "kleidung": "Lifestyle/Bekleidung", "elektro": "Lifestyle/Elektrohandel",
    "haus_garten": "Wohnen/Haus & Garten", "buero": "Wohnen/Bueroartikel", "medien": "Freizeit/Buecher & Zeitungen",
    "freizeit": "Freizeit/Sonstige Freizeitausgaben", "geschenke": "Lifestyle/Geschenke", "pfand": "Lebensmittel/Pfand",
    "lotto": "Freizeit/Sonstige Freizeitausgaben",
    # „“: der Teil bleibt in der Kategorie, die die Buchung im Konto schon hat (Restaurant, Tankstelle …)
    "restaurant": "", "eintritt": "", "tanken": "", "dienstleistung": "",
    "sonstiges": "",
}

# Kategorien aus peBs Kontoauszüge, die Claude für einzelne Artikel nehmen darf (Hauptkategorien, in denen man einkauft)
KONTO_HAUPT_EINKAUF: Final = ("lebensmittel", "essen & trinken", "drogerie", "haustiere", "freizeit", "lifestyle",
                              "wohnen", "gesundheit", "kinder", "hobbies", "shopping", "mobilitaet", "mobilität")
KONTO_UNTER_NICHT: Final = (r"strom|\bgas\b|wasser|grundsteuer|rundfunk|internet|telefon|mobilfunk|kredit|darlehen|"
                            r"abfall|leasing|finanzierung|versicherung|miete|tanken|laden\b|parken|taxi|\bbus\b|bahn|"
                            r"cloud|prime|in-app|streaming|serien|podcast|mitgliedschaft|taschengeld|sparrate|"
                            r"klassenkasse|reisen|urlaub|kino|restaurant|lieferservice|mittagstisch|essen gehen|"
                            r"behandlung|software|spende")

EINHEITEN: Final = ("stk", "kg", "l")  # Menge: Stück oder lose Ware nach Gewicht bzw. Volumen
INHALT_EINHEITEN: Final = ("g", "kg", "ml", "l", "stk", "m")  # Packungsgröße
TYPEN: Final = ("ware", "pfand", "rabatt")
ZAHLARTEN: Final = ("karte", "bar", "gutschein", "sonstiges")

MAX_POSITIONEN: Final = 1000  # je Bon (bis 1.12.0: 200)
SUMME_TOLERANZ: Final = 0.05  # € – darüber stimmt die Summe der Positionen nicht mit dem Bon überein
# ab 1.8.0 sicher doppelt (logik.sicher_doppelt): Uhrzeiten höchstens so weit auseinander, bei gleicher Minute so viel
# Anteil gleicher Preise, sonst alle Preise gleich und mindestens so viele verschiedene
SICHER_MINUTEN: Final = 2
SICHER_ANTEIL: Final = 0.8
SICHER_PREISE: Final = 4
DUBLETTEN_MELDUNGEN_MAX: Final = 30
DOPPELT_MINUTEN: Final = 15  # ab 1.2.0: gleiche Bons mit Uhrzeit höchstens so weit auseinander (Papierbon und eBon)
ZU_ENTSCHEIDEN_MAX: Final = 40
# ab 1.4.0: Zeile ohne Namen einem Artikel zuzählen – Betrag = ganzes Vielfaches seines Stückpreises (± 1 Cent)
DAZU_TOLERANZ: Final = 0.011
DAZU_MAX_STUECK: Final = 12
DAZU_VORSCHLAEGE: Final = 2  # so viele Artikel bekommen in „Zu entscheiden“ einen eigenen Knopf
NACHHOLEN_JE_LAUF: Final = 6  # ältere Kassenzettel aus Paperless, die Claude je Lauf liest
DOKUMENTTYP_STANDARD: Final = ""  # ab 1.13.0: alle Belegarten, die der Assistent kennt (Kassenzettel, Quittung …)

# ---------------------------------------------------------------- Belegformular (ab 1.14.0, beleg.py)
# Zahlungsvermerk im Kopf des Belegs. Kennungen nie ändern (stehen in den Bons und bei Claude).
VERMERKE: Final = (
    {"id": "bezahlt", "name": "bezahlt"},
    {"id": "bar", "name": "bar bezahlt"},
    {"id": "karte", "name": "mit Karte bezahlt"},
    {"id": "gutschein", "name": "mit Gutschein bezahlt"},
    {"id": "gemischt", "name": "teils bar, teils mit Karte bezahlt"},
    {"id": "offen", "name": "noch nicht bezahlt"},
    {"id": "unbekannt", "name": "nicht zu erkennen"},
)
VERMERK_IDS: Final = tuple(v["id"] for v in VERMERKE)
REST_MAX: Final = 6000  # Zeichen im Feld „Nicht für die Auswertung benötigte Textbereiche“
BELEG_ZEILEN_MAX: Final = 300  # Zeilen, die das Formular je Beleg zeigt und annimmt
BELEG_TOLERANZ: Final = 0.02  # € – Stück mal Einzelpreis darf so weit vom Gesamtpreis der Zeile abweichen
BELEG_MELDEN_MAX: Final = 200  # so viele Belege gehen je Lauf an den peBs Assistenten (Tags in Paperless)
ASSISTENT_BELEG_STAND: Final = "beleg_stand"  # Dienst des peBs Assistenten (ab 1.106.0): Stand und Tags je Beleg
# Tags in Paperless je Kategorie, sobald der Beleg abgeschlossen ist (Wunsch des Nutzers: Lotto → „Lotto“, Tanken →
# „Auto“ + „Tanken Benzin“). Ein Tag steht für ein Thema, nie für einen einzelnen Artikel. Eigene Kategorien bekommen
# ihren Namen als Tag. Ändern: Dienst beleg mit aktion tags.
KATEGORIE_TAGS: Final = {
    "obst_gemuese": ("Lebensmittel",), "brot": ("Lebensmittel",), "milch": ("Lebensmittel",),
    "fleisch": ("Lebensmittel",), "tiefkuehl": ("Lebensmittel",), "vorrat": ("Lebensmittel",),
    "suesses": ("Lebensmittel",), "getraenke": ("Lebensmittel",), "kaffee": ("Lebensmittel",),
    "alkohol": ("Lebensmittel",), "pfand": ("Lebensmittel",),
    "drogerie": ("Drogerie",), "putzen": ("Drogerie",), "haushalt": ("Haushalt",), "gesundheit": ("Gesundheit",),
    "tier": ("Haustiere",), "kleidung": ("Kleidung",), "elektro": ("Elektro & Technik",),
    "haus_garten": ("Haus & Garten",), "buero": ("Schreibwaren & Büro",), "medien": ("Bücher",),
    "freizeit": ("Freizeitbeschäftigungen",), "geschenke": ("Geschenke",), "lotto": ("Lotto",), "restaurant": ("Restaurant",),
    "eintritt": ("Freizeitbeschäftigungen",), "tanken": ("Auto", "Tanken Benzin"), "dienstleistung": ("Dienstleistung",),
    "sonstiges": (),
}
TAG_OHNE: Final = "Einkauf"  # wenn keine Kategorie einen Tag ergibt (nur „Sonstiges“)
