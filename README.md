# peBs Einkäufe

Home-Assistant-Integration: **Kassenzettel bis zum einzelnen Artikel** – was wo gekauft wurde, in welcher
**Kategorie** (Obst & Gemüse, Milch, Drogerie, Tierbedarf …), **für wen** (Familie oder eine Person im Haushalt), mit
**Preisverlauf** je Produkt, **Preisvergleich** zwischen Läden, **persönlicher Teuerung** – und mit der **Aufteilung der
passenden Buchung** in peBs Kontoauszüge nach den Kategorien der Artikel.

> **Start von Home Assistant (ab 1.10.2):** Neu geholt wird erst, wenn Home Assistant fertig gestartet ist – so hält das
> Einlesen den Start nicht auf. Ein paar Minuten danach ist alles aktuell.

## Woher die Kassenzettel kommen

| Quelle | Was | Wie |
|---|---|---|
| **peBs Assistent** (ab 1.51.0) | Kassenzettel, die im Assistenten hochgeladen oder über Import-Ordner bzw. Paperless hereinkommen | Claude liest bei der Auswertung jede Zeile (Feld `einkauf`); Dienst `pebs_assistent.einkauf_belege` |
| **Ältere Kassenzettel in Paperless** | Dokumenttyp „Kassenzettel“, die schon vor 1.51.0 da waren | Karte › Zahnrad › „Jetzt nachholen“ (Dienst `nachholen`) – je Lauf 6 Aufträge „Werte lesen“ (`art: einkauf`) an den Assistenten; Claude liest sie mit der nächsten geplanten Aufgabe |
| **Neu lesen** | ein Bon, dessen Summe nicht stimmt | „Claude neu lesen lassen“ (Dienst `nachlesen`) – mit den Seitenbildern aus Paperless |

Für Claude kostet das nichts extra: Es ist dieselbe geplante Aufgabe, die im Assistenten die Dokumente auswertet (keine
KI-Aufrufe aus Home Assistant). Die Regeln für Claude stehen im Assistenten (`logik.EINKAUF_ANLEITUNG`) und kommen mit den
Daten – die Kategorien dafür liefert diese Integration (Dienst `kategorien`).

So kommen Kassenzettel am besten herein: abfotografieren oder scannen (lange Bons in Teilen – der Assistent macht daraus
ein Dokument) oder den **eBon** als PDF (viele Ketten schicken ihn per App oder Mail) im Assistenten hochladen bzw. in den
Import-Ordner legen.

## Was daraus wird

- **Positionen**: Text auf dem Bon, Name, Sorte, Menge (Stück, kg, l), Packungsgröße, Preis, Art (Ware, Pfand, Rabatt),
  Kategorie, für wen. Rabatte auf den ganzen Einkauf werden anteilig auf die Waren verteilt, Pfand zählt als Pfand.
- **Produkte**: Jede Bonzeile gehört zu einem Produkt – dieselbe Zeile im selben Laden immer zum selben, sonst über den
  Namen. Was du einmal festlegst (Kategorie, für wen, welches Produkt eine Zeile ist, zwei Produkte zusammenführen),
  gilt für alle Käufe, auch künftige.
- **Grundpreis**: € je kg, Liter, Stück oder Meter – aus der Menge (lose Ware) oder Menge × Packungsgröße. Fehlt die
  Packungsgröße, trägt man sie am Produkt ein.
- **Preisverlauf** je Produkt (letzter Preis gegenüber dem Kauf davor, günstigster und teuerster Kauf, seit dem ersten
  Kauf), **Preisvergleich** je Sorte zwischen den Läden der letzten 12 Monate.
- **Persönliche Teuerung**: Preis der in den letzten 3 Monaten gekauften Produkte gegenüber demselben Produkt etwa ein
  Jahr davor (± 2 Monate), gewichtet mit den Ausgaben der letzten 12 Monate – ab 5 vergleichbaren Produkten.
- **Personen**: von Hand je Artikel, je Produkt oder je Bon; sonst, was Claude erkennt (Babynahrung, Tierfutter …), sonst
  „für wen der Bon ist“ (Person aus dem Assistenten), sonst die Familie. Haushalt = Personen in Home Assistant.

## Konto: Buchung aufteilen

peBs Kontoauszüge (ab 1.26.0) holt vor jeder Auswertung die Bons (Dienst `bons`), sucht die **Kartenzahlung** dazu
(genau der Kartenbetrag, bis 7 Tage später, Laden im Text – sonst nur eindeutig) und teilt sie nach `aufteilung` auf:
je **Kategorie im Konto** ein Teil, centgenau. In der Buchung steht dann der Kassenzettel mit allen Artikeln.

Welche Kategorie im Konto eine Kategorie hier ist, steht in der Karte (Reiter Kategorien › „Kategorie im Konto“, Dienst
`konto_zuordnung`); Standard: Lebensmittel als Unterkategorien von „Lebensmittel“ (z. B. „Lebensmittel/Obst & Gemüse“),
sonst passende Kategorien aus Finanzguru („Drogerie/Koerperpflege“, „Haustiere/Futter & Tierbedarf“ …). Je Produkt geht
auch eine eigene. Was nicht gelesen werden konnte (Summe der Positionen ≠ Summe des Bons), bleibt in der Kategorie der
Buchung. Bar Bezahltes hat keine Buchung, zählt hier aber mit.

## Kostenaufstellung: Artikel je Person (ab 1.1.0)

peBs Kostenaufstellung (ab 1.7.0) holt mit dem Dienst `personen` je Kassenzettel die Artikel, die einer bestimmten
Person gelten (nicht der Familie) – je Person und Kategorie, mit den Kategorien im Konto und den Namen der Artikel – und
zählt sie in der Gruppe dieser Person (Drogerie & Friseur, Kleidung & Schuhe, Lebensmittel & Getränke …). Steht
derselbe Kassenzettel dort schon als Beleg oder Buchung, wird er um genau diese Artikel gekürzt. Gilt der Beleg im peBs
Assistent als „für“ eine Person, zählen bei ihr nur die Artikel, die hier für sie sind – deshalb kommen auch gelesene
Bons ohne Artikel für eine Person mit (leere Liste).

## Doppelte Kassenzettel (ab 1.2.0)

Zwei Kassenzettel mit gleichem Laden, Tag und Betrag (auf den Cent) sind wohl derselbe Einkauf – etwa Papierbon und eBon
aus der App oder zweimal gescannt. Haben beide eine Uhrzeit, dürfen sie höchstens 15 Minuten auseinanderliegen
(`const.DOPPELT_MINUTEN`). Solche Gruppen stehen in der Karte unter „Doppelt?“ und im peBs Assistenten unter „Zu
entscheiden“ › „Einkäufe: Kassenzettel doppelt?“. Vorgeschlagen wird der Bon, dessen Summe stimmt (dann der mit den
meisten Artikeln, der aus dem Assistenten, der mit Uhrzeit, der zuerst gelesene). **Behalten** lässt die anderen nicht
mehr mitzählen (gemerkt als `doppelt_von`) – damit fallen sie auch aus der Aufteilung der Buchung in peBs Kontoauszüge
und aus peBs Kostenaufstellung. **Verschiedene Einkäufe** merkt sich das Paar; dann fragt keiner mehr. Bis zur
Entscheidung zählen alle; „Wieder mitzählen“ hebt ein Behalten auf.

## Belegformular (ab 1.14.0)

Ab 1.15.0 (mit peBs Assistent ab 1.109.0): Jede Artikelzeile des Belegs hat ihre Zeile im Formular, in der Reihenfolge
des Belegs – auch wenn nur der Text oder nur der Preis zu lesen war. Eingetragen ist nur, was in genau dieser Zeile
stand; der Rest ist leer und markiert („Preis fehlt“, „Bezeichnung fehlt“, „Zuordnung fehlt“). Ein fehlender Preis hält
den Beleg offen, bis er eingetragen ist.

Jeder Beleg ist ein Formular, das sich jederzeit von Hand ändern lässt – angezeigt und ausgefüllt wird es **nur im peBs
Assistenten** (ab 1.106.0), hier liegen Regeln und Werte:

- **Kopf**: Belegdatum, Uhrzeit, Absender, Zahlungsvermerk (bezahlt, bar bezahlt, mit Karte bezahlt, mit Gutschein
  bezahlt, teils/teils, noch nicht bezahlt, nicht zu erkennen), Gesamtsumme, MwSt., Netto, Brutto.
- **Zeilen**: Stück, Einzelpreis, Gesamtpreis, Bezeichnung, „Gehört zu“ (Kategorie der Auswertung – in der Liste suchen
  durch Tippen, „… neu anlegen“ legt eine **eigene Kategorie** an) und „Für“ (Familie oder Person). Zeilen lassen sich
  hinzufügen und löschen.
- **Nicht für die Auswertung benötigte Textbereiche**: alles Übrige vom Beleg (Fußtexte usw.), nur zum Nachlesen.
- **Von selbst abgeschlossen**: Kann Claude alles zuordnen (Absender, Datum, Summe stimmt, jede Zeile hat Bezeichnung
  und Zuordnung, Claude war nicht unsicher), ist der Beleg abgeschlossen und taucht nirgends als Frage auf.
- **Sonst** steht er im peBs Assistenten unter „Zu tun“ › „Zu entscheiden“ › „Einkäufe: Beleg prüfen“ – Beleg und
  Formular nebeneinander. „Speichern“ merkt alles, „Abschließen“ sagt zusätzlich „verglichen“. Ist danach etwas offen,
  bleibt der Beleg stehen, bis er abgeschlossen ist. Vorher liest Claude nicht lesbare Bons einmal von selbst mit den
  Bildern nach (ab 1.11.0).
- **Jederzeit ändern**: „Beleg bearbeiten“ im aufgeklappten Bon (springt in den Assistenten) bzw. dort im Dokument.
  Was im Formular gespeichert wurde, überschreibt Claude nicht mehr; „Claude neu lesen lassen“ ersetzt es bewusst,
  „Zurück auf Claudes Lesung“ holt die Fassung von vor dem ersten Speichern zurück.
- **Tags in Paperless**: Nach dem Abschließen meldet die Integration dem Assistenten (`pebs_assistent.beleg_stand`) die
  Tags aus den Kategorien des Belegs – Standard in `const.KATEGORIE_TAGS` (Lebensmittel-Kategorien → „Lebensmittel“,
  Lotto → „Lotto“, Tanken → „Auto“ und „Tanken Benzin“ …, eigene Kategorien → ihr Name, nur „Sonstiges“ → „Einkauf“),
  je Kategorie änderbar mit dem Dienst `beleg` (`aktion: tags`, `kategorie`, `tags`). Der Assistent setzt sie; erst
  dann verlässt das Dokument den Posteingang von Paperless. Belege, die schon vor 1.14.0 fertig waren, behalten ihre
  Tags.

Das Formular ersetzt die früheren Einzelfragen „Kategorie unklar“ und „Summe stimmt nicht“ unter „Zu entscheiden“.

## Zu entscheiden

Im peBs Assistenten unter „Zu tun“ › „Zu entscheiden“ (Dienste `assistent_offen`, `assistent_entscheiden`):

- **Beleg prüfen** (ab 1.14.0): das Belegformular, siehe oben. Bis 1.13.0 standen dafür einzeln:
- **Kategorie unklar**: Artikel, die Claude keiner Kategorie zuordnen konnte – „Kategorie wählen …“ (gilt für alle
  Käufe des Produkts) oder „Als Sonstiges lassen“. Die Auswahl beginnt ab 1.4.0 mit „– bitte wählen –“.
- **Summe stimmt nicht**: „Claude mit Bildern neu lesen lassen“, „So lassen“ oder „Bon nicht mitzählen“.
- **Kassenzettel doppelt?** (ab 1.2.0): „Doppelt – den ersten behalten“, „Diesen behalten“ an einer Zeile der Details
  oder „Verschiedene Einkäufe“.

Ab 1.3.0 bringt jeder Eintrag seinen Kassenzettel mit (`dokument` = Dokument im Assistenten, `paperless_id`) – der
Assistent zeigt ihn mit „Dokument anzeigen“ (bei „Doppelt?“ jeden Kassenzettel in seiner Zeile der Details; ab
Assistent 1.52.0). **Nicht lesbare Zeilen** (Platzhalter wie „(nicht lesbare Zeile)“) bekommen kein gemeinsames
Produkt und keine Zuordnung für den Laden mehr – jede steht einzeln unter „Kategorie unklar“, mit der Stelle auf dem Bon
(zwischen welchen Zeilen) und dem Feld „Was ist es?“: Mit einem Namen wird daraus ein Produkt (gibt es den Namen schon,
zählt die Zeile dort), ohne Namen gilt die Kategorie nur für diese Zeile. Vor 1.3.0 gelernte Zuordnungen solcher
Zeilen fallen beim Start weg.

Ab 1.4.0 heißen sie **Artikel ohne Namen**: Claude trägt so einen Betrag auch ein, wenn beim Lesen Geld zur Summe fehlte
– oft eine übersehene Menge wie „2 x“; dann gibt es die Zeile auf dem Bon gar nicht. Der Eintrag sagt das in Worten
(mit Steuersatz, wenn Claude ihn notiert hat, und Claudes Notiz zum Bon) und erklärt jeden Knopf:

- **„Noch 1 × …“** – für jeden Artikel des Bons, zu dem der Betrag passt (ein ganzes Vielfaches seines Stückpreises,
  höchstens zwei Knöpfe; zuerst, was Claudes Notiz nennt): Die Zeile geht im Artikel auf, Betrag und Stückzahl zählen
  dort. Gespeichert in `hand[bon]["dazu"]`, der gelesene Bon bleibt unverändert; in der Karte steht am Artikel
  „inkl. … × von dir zugezählt“ mit „Wieder trennen“ (Dienst `position` mit `dazu`, leer = trennen).
- **„Zeile eintragen …“** (ab 1.11.0, vorher „Name und Kategorie …“) – Bezeichnung, Stückzahl, Einzelpreis und Kategorie; mit peBs Assistent ab 1.101.0 steht das Bild der Zeile daneben. Vorher liest Claude den Bon einmal von selbst mit den Bildern nach.
- **„Claude neu lesen lassen“** – mit den Seitenbildern, mit eigenem Hinweis an Claude (Mengen beachten, keine Zeile
  erfinden); bis die Antwort da ist, wartet der Eintrag.
- **„Als Sonstiges lassen“** – bleibt ohne Namen unter Sonstiges.

## Karte

`custom:pebs-einkaeufe-karte` – wird automatisch auf allen Dashboards geladen.

```yaml
type: custom:pebs-einkaeufe-karte
titel: Einkäufe      # optional
tab: uebersicht      # optional: uebersicht, bons, produkte, vergleich, kategorien
```

- **Übersicht**: Zeitraum (Monat, Vormonat, Jahr, Vorjahr, 12 Monate, alles), Ausgaben, Zahl der Bons, größte Kategorie,
  persönliche Teuerung; Kategorien als Balken, Säulen je Monat (Lebensmittel, Drogerie & Haushalt, Sonstiges), Läden,
  teurer und günstiger gewordene Produkte
- **Bons**: Suche, Filter (Summe prüfen, ohne Buchung, nicht mitgezählt; aus Übersicht und Kategorien auch Kategorie,
  Laden, Zeitraum), je Monat gruppiert; aufgeklappt die Artikel (Tippen: Kategorie, für wen, Produkt – auf Wunsch für alle
  Käufe), Summe und Zahlung, Buchung mit Aufteilung und Sprung in die Kontoauszüge, für wen der ganze Einkauf war,
  Notiz, Kassenzettel ansehen (im Assistenten; nur aus Paperless: für Administratoren direkt), neu lesen lassen, Summe so
  lassen, nicht mitzählen
- **Produkte**: Suche, Kategorie, Sortierung (Ausgaben, häufig, teurer geworden, zuletzt gekauft, A–Z); aufgeklappt
  Preisverlauf (Farbe je Laden), Kennzahlen, alle Käufe mit Sprung zum Bon, Bearbeiten (Name, Sorte, Kategorie,
  Kategorie im Konto, Packungsgröße, immer für), Zusammenführen
- **Vergleich**: je Sorte der Grundpreis in jedem Laden (Ø, günstigster, Anzahl, zuletzt) und wie viel günstiger
- **Kategorien**: je Bereich mit Anteil, aufgeklappt die häufigsten Produkte, **für wen** (Summe und Kategorien je
  Person), **Kategorie im Konto**
- Zahnrad: Stand der Quellen, ältere Kassenzettel aus Paperless nachholen
- Sprung aus anderen Karten: `window.pebsEinkaeufe.oeffnen(hass, { bon | produkt })` bzw. `?pebs_einkauf=<Bon>` /
  `?pebs_produkt=<Produkt>` – genutzt von peBs Kontoauszüge (Buchung mit Kassenzettel) und dem Assistenten (Chip
  „N Artikel“ am Kassenbon)

## Dienste

| Dienst | Zweck |
|---|---|
| `daten` | alles für die Karte (nur Antwort): Bons (Positionen der letzten 3 Monate, ältere mit `ids`), Statistik, Kategorien mit Kategorie im Konto, Haushalt, offene Entscheidungen, Aufträge „Werte lesen“; `produkt` = ganzer Preisverlauf eines Produkts, `nur_bons` mit `ids` = nur diese Bons |
| `verbund_korrektur` | ab 1.7.0: Dokument aus dem peBs Assistenten heraus zurücknehmen, ändern oder wieder zählen |
| `aktualisieren` | Kassenzettel, Aufträge und Buchungen jetzt neu lesen |
| `kategorien` | Kategorien und passende Kategorien im Konto für Claude (nur Antwort; holt der Assistent) |
| `bons` | Bons für peBs Kontoauszüge (nur Antwort; `ab` = Datum) – je Bon `id`, `haendler`, `woerter`, `datum`, `summe`, `karte`, `bar`, `gutschein`, `aufteilung`, `anzahl`, `artikel`, `dok`, `paperless_id`, `stimmt` |
| `personen` | Artikel je Person für peBs Kostenaufstellung (nur Antwort; `ab` = Datum) – je Bon `id`, `dok`, `paperless_id`, `datum`, `haendler`, `summe`, `karte`, `buchung` (Kennung in peBs Kontoauszüge), `buchung_betrag`, `aufteilung` (wie für peBs Kontoauszüge) und `personen` [{`name`, `betrag`, `teile` [{`kategorie`, `name`, `konto`, `betrag`, `artikel` [{`name`, `betrag`}], `von`}]}] – ein Teil je Kategorie und Kategorie im Konto; Bons ohne Artikel für eine Person mit leerer Liste |
| `position` | `bon`, `key` und `kategorie` (leer = automatisch), `fuer` („“ = Familie, „*“ = automatisch) oder `produkt` (Kennung oder „neu“); `alle` = am Produkt für alle Käufe |
| `produkt` | `id` und `name`, `sorte`, `kategorie`, `konto` (Haupt/Unter, leer = wie die Kategorie), `inhalt` + `inhalt_einheit`, `fuer` – oder `zu` (zusammenführen) |
| `bon` | `id` und `aus`, `summe_ok`, `notiz`, `fuer` („*“ = automatisch) |
| `doppelt` | ab 1.2.0: gleiche Kassenzettel – `ids` (Liste) und `aktion` `behalten` (mit `behalten` = Kennung, die anderen zählen nicht mehr mit) oder `verschieden` |
| `konto_zuordnung` | `kategorie`, `konto` (leer = Standard) |
| `beleg` | ab 1.14.0, Belegformular des peBs Assistenten: `aktion` `holen` (Formular und Auswahllisten zu `id`, `dokument` oder `paperless_id`), `speichern`/`abschliessen` (`werte` = {kopf, zeilen, rest}), `zuruecksetzen`, `neu_lesen`, `nicht_zaehlen`, `kategorie_neu` (`name`), `tags` (alle Regeln; mit `kategorie` und `tags` ändern, ohne `tags` wieder Standard) |
| `nachlesen` | Bon von Claude neu lesen lassen (`id`, optional `grund`, `sofort`) |
| `nachholen` | ältere Kassenzettel aus Paperless an Claude geben (`sofort`) |
| `assistent_offen`, `assistent_entscheiden` | „Zu entscheiden“ im peBs Assistenten |

Ereignis `pebs_einkaeufe_neu`, sobald sich Bons für die Kontoauszüge ändern (dort startet dann eine neue Auswertung).
Sensor `sensor.pebs_einkaeufe`: Ausgaben laut Kassenzettel im laufenden Monat; Attribute: Bons im Monat, Jahr,
Kategorien, Teuerung, offene Entscheidungen, letzter Bon.

## Installation

Marketplace (HACS) → Benutzerdefiniertes Repository `https://github.com/bryce2071/peBs-ha-einkaeufe` (Integration) →
herunterladen → Home Assistant neu starten → Einstellungen › Geräte & Dienste › Integration hinzufügen › „peBs Einkäufe“.
Dazu: peBs Assistent ab 1.51.0 (liest die Kassenzettel), für die Aufteilung der Buchungen peBs Kontoauszüge ab 1.26.0.

## Datenschutz

Alles bleibt in Home Assistant (`.storage/pebs_einkaeufe`). Die Integration liest nur aus dem Assistenten und den
Kontoauszügen und gibt Aufträge „Werte lesen“ an den Assistenten; Kartennummern und TSE-Angaben vom Bon übernimmt Claude
nicht. Die Beispiele in den Tests sind frei erfunden.

Lizenz: MIT

## Haftungsausschluss

Privates Hobbyprojekt – kostenlos und ohne Gewähr. Die Nutzung erfolgt auf eigene Gefahr; prüfe Ergebnisse und
Einstellungen selbst, bevor du dich darauf verlässt.

*Private hobby project, provided free of charge and without any warranty – use at your own risk.*
