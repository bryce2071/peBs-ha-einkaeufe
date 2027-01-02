# Hinweise für Claude

## Versionsnummern und Releases

- Jede Änderung an `custom_components/` bekommt eine neue Versionsnummer `x.y.z`: Fehlerbehebung → z, neue Funktion → y, große Umstellung → x.
- Die Nummer steht an diesen Stellen und muss überall gleich sein (der Test `tests/test_paket.py` prüft das):
  - `custom_components/pebs_einkaeufe/manifest.json` („version“)
  - `custom_components/pebs_einkaeufe/const.py` (`VERSION`)
  - `custom_components/pebs_einkaeufe/frontend/pebs-einkaeufe-karte.js` (`VERSION`)
- Nach dem Push auf `main` legt die Action „Release“ (`.github/workflows/release.yml`) Tag und GitHub-Release mit dieser Nummer an (ohne „v“). Die Commit-Texte seit dem letzten Release werden zu den Release-Notes – deshalb als Betreff „x.y.z: Was ist neu“ und darunter kurz auf Deutsch, was sich ändert.
- Ohne neue Nummer gibt es kein Release, und der Marketplace in Home Assistant bietet kein Update an. Tags und Releases nicht von Hand anlegen oder verschieben.
- In Home Assistant installieren: warten, bis GitHub das Release zeigt (`git ls-remote --tags origin`), dann im Marketplace `update_information` und `download` für dieses Repo. Den Neustart nicht selbst auslösen, sondern in die Neustart-Zentrale eintragen (`pebs_logs_auswertung.neustart`, Regel des Nutzers seit 29.12.2026).

## Datenschutz

- Das Repo ist öffentlich: keine echten Namen, Läden aus echten Bons, Beträge, Produkte aus echten Einkäufen, Kartennummern oder Bontexte in Code, Tests oder Commits. Tests nutzen den erfundenen Haushalt in `tests/conftest.py` (Musterstadt, Anna/Ben/Mia Muster).
- Echte Kassenzettel nur in Home Assistant ansehen; Inhalte nicht in den Chat übernehmen. Gelesen werden sie von der geplanten Claude-Aufgabe des peBs Assistenten, nicht im Chat.
- Die Integration liest nur (Assistent, Kontoauszüge) und gibt Aufträge „Werte lesen“ an den Assistenten.

## Aufbau

- Reine Logik ohne Home Assistant (`python -m pytest tests`): `logik.py` – Bon prüfen und übernehmen (`bon_sauber`,
  `bon_uebernehmen`, `summe_pruefen`), Produkte lernen (`produkte_lernen`, `produkt_ziel` folgt `zu`), Bon aufbereiten
  (`bon_aufbereiten`: Kategorie, Kategorie im Konto, Person, Rabatt verteilt, Grundpreis, `aufteilung` – Reihenfolgen im
  Docstring), Auswertung (`auswerten`, `produkte_auswerten`, `sorten_auswerten`, `teuerung`), „Zu entscheiden“
  (`entscheidungen`), Ändern (`position_aendern`, `produkt_aendern`, `bon_aendern`, `kat_konto_setzen`), Speicher prüfen
  (`speicher_sauber`), `doppelte_entfernen` (Bon aus „Werte lesen“ und aus dem Assistenten zum selben Paperless-Dokument).
- Ab 1.2.0 gleiche Kassenzettel: `doppelte_finden` (gleicher `haendler_key`, Tag und Betrag auf den Cent, mit Uhrzeit
  höchstens `DOPPELT_MINUTEN` auseinander, ohne Paare aus `sp["verschieden"]` – Schlüssel `paar_schluessel`; Vorschlag
  zuerst nach `_rang`), `doppelt_entscheiden` (behalten → `hand[id].aus` + `doppelt_von`; verschieden → alle Paare der
  Gruppe merken; „Wieder mitzählen“ über `bon_aendern` nimmt `doppelt_von` weg). „Zu entscheiden“: Gruppe `doppelt`,
  Kennung `doppelt:<Kennungen sortiert, mit Komma>`, Zeilen `…#<Bon>` (Knopf „Diesen behalten“). `daten` liefert
  `doppelt` (Gruppen, Vorschlag zuerst) und `offen_doppelt`; Dienst `doppelt` (ids, aktion, behalten).
- Ab 1.3.0 Kassenzettel in „Zu entscheiden“: jeder Eintrag (und jede Zeile der Details bei „Doppelt?“) trägt
  `_dok_felder` – `dokument` (Kennung im Assistenten, ab Assistent 1.52.0 bevorzugt) und `paperless_id`. Nicht lesbare
  Zeilen (`unlesbar`: „nicht lesbar“, „unlesbar“, „unleserlich“ … in Text oder Name) bekommen in `produkte_lernen` kein
  Produkt und keine Zuordnung; ihr Produkt kommt nur von Hand (`_pos_produkt`, `hand[...].produkt`, auch über
  `position_aendern` mit `produkt` – nie eine Zuordnung für den Laden). Eintrag mit Fundstelle (`_fundstelle`) und Feld
  `name` → `position_benennen` (vorhandenes Produkt gleichen Namens oder neues mit `kategorie_hand`).
  `unlesbare_loesen` beim Laden entfernt Zuordnungen und unbenutzte Produkte solcher Zeilen aus der Zeit davor.
- Ab 1.4.0 Zeile ohne Namen zuzählen: `hand[bon]["dazu"]` (Zeile → Artikel), angewandt nur in `bon_aufbereiten`
  (`_dazu_aufloesen`: Zeile fällt weg, Artikel bekommt Betrag, Stückzahl und `dazu`) – der gespeicherte Bon bleibt, wie
  Claude ihn gelesen hat, Schlüssel der anderen Zeilen ändern sich nicht. Passt nur ein ganzes Vielfaches des
  Stückpreises (`dazu_stueck`, `DAZU_TOLERANZ`, `DAZU_MAX_STUECK`); Vorschläge je Zeile ohne Namen in `kandidaten`
  (`_dazu_kandidaten`: in Claudes Notiz genannt › weniger Stück › nächste Zeile davor). „Zu entscheiden“ baut
  `unlesbar_eintrag` (Aktionen `dazu:<Schlüssel>`, `kategorie`, `neu_lesen` mit `unlesbar_lesen_grund`, `so_lassen`;
  Hinweis mit Zeilenumbrüchen – der Assistent zeigt sie ab 1.53.1). Dienst `position` mit `dazu` (leer = trennen),
  Karte `_posDazuHtml`. Texte für den Nutzer sagen immer, was ein Knopf tut. Ab 1.4.1 kürzt `kurz` lange Texte (z. B.
  Claudes Notiz zum Bon im Eintrag) an einer Wortgrenze mit „…“ – dafür statt `txt` nehmen, das mitten im Wort abschneidet.
- Home-Assistant-Teil: `kern.py` (Speicher `.storage/pebs_einkaeufe`, Zeitplan, Signale, Dienste, Fundstellen der Karten),
  `quellen.py` (Dienste der anderen Integrationen), `__init__.py` (Dienste, Websocket `pebs_einkaeufe/ort` und
  `/abonnieren`, Karte), `sensor.py`, `config_flow.py`, Karte in `frontend/`.
- Rechnen läuft im Hintergrund-Thread auf einer Kopie (`Kern._rechnen`) – die Logik darf nichts aus Home Assistant anfassen.
- Kategorien stehen fest in `const.KATEGORIEN` (Reihenfolge zählt, mit `bereich` für die Karte; die Karte bekommt sie über
  `daten`, Test `test_karte_kennt_die_kategorien_nicht_fest`). Neue Kategorien vor „sonstiges“ anfügen, Kennungen nie
  ändern (stehen in Produkten und Zuordnungen); jede braucht einen Eintrag in `KONTO_STANDARD`.
- Kennungen: Bon = Kennung des Dokuments im Assistenten („d…“) bzw. `p<Paperless-Kennung>` (nachgeholt); Position =
  `logik.positions_schluessel` (`text#n`); Produkt = „p…“; Zuordnung Bonzeile → Produkt je Laden
  (`zuordnung_schluessel`).
- Karte: Bausteine „Position halten“, „Rückmeldung beim Speichern“, „Animierter Aktualisieren-Knopf“, „✕ zum Leeren“,
  „Markieren und kopieren“, „Weitergeben“ sind dieselben wie in allen peBs-Karten (übernommen aus peBs Kostenaufstellung
  1.6.0) – Änderungen dort hierher mitziehen. Von selbst rollt die Karte nur über `PebsPosition.zeigen` (`_scrollZu`;
  `_scrollOben` nur für Sprünge aus einer anderen Karte) – kein `scrollIntoView`. Neue Felder aus `daten` in der Karte
  mit `?.`/`ok()` absichern.

## Zusammenspiel mit anderen peBs-Integrationen (dort mitziehen, wenn sich etwas ändert)

- **peBs Assistent** (ab 1.51.0): liest `pebs_assistent.einkauf_belege` (je Kassenzettel `id`, `einkauf`, `paperless_id`,
  `titel`, `person`, `stand`, `datum`; Regeln für Claude `logik.EINKAUF_ANLEITUNG` dort), gibt Aufträge über
  `pebs_assistent.werte_lesen` mit `art: einkauf` (Schlüssel = Bon-Kennung bzw. `p<Paperless-Kennung>`) und
  `pebs_assistent.einkauf_nachholen` (Dokumenttyp, `bekannte`, `max`); Antworten über `werte_lesen` `stand` (`einkauf`,
  `einkauf_pruefung`; ab Assistent 1.51.1 `dok` = Dokument im Assistenten zur selben Paperless-Kennung – dann öffnet
  „Kassenzettel ansehen“ dort statt über Paperless). Der Assistent holt `kategorien` (Feld `einkauf_kategorien`/`einkauf_konto` für Claude) und
  springt mit `window.pebsEinkaeufe.oeffnen(hass, { bon })`. Signal `pebs_assistent_neu`, Ereignis
  `pebs_assistent_werte_gelesen` (`herkunft` = pebs_einkaeufe). „Zu entscheiden“ über `assistent_offen`/
  `assistent_entscheiden` (Felder `typ: "auswahl"`, `details`).
- **peBs Kostenaufstellung** (ab 1.7.0, Einkäufe ab 1.1.0): ruft `personen` (Felder siehe
  `logik.personen_fuer_kosten`; alle gelesenen Bons, ohne Artikel für eine Person mit leerer Liste) und hört auf das
  Signal `pebs_einkaeufe_neu`; bildet daraus Posten je Bon, Person und Kategorie und kürzt Beleg bzw. Buchung desselben
  Bons um diese Artikel (Teile einer aufgeteilten Buchung über `aufteilung` und die Kategorie im Konto je Teil). Ändern
  sich Felder oder Antwort, dort (`quellen.einkaeufe_holen`, `logik._einkauf_posten`, `logik.einkauf_abgleichen`)
  mitziehen.
- **peBs Kontoauszüge** (ab 1.26.0): ruft `bons` (Felder siehe `logik.bons_fuer_konto`) und hört auf
  `pebs_einkaeufe_neu`; liefert im Teil `einkaeufe` von `pebs_kontoauszuege.daten` die Zuordnung Bon → Buchung (`uid`,
  `datum`, `konto`, `betrag`, `name`, `grund`, `aufgeteilt`) und in `kategorien_namen` die Kategorien im Konto. Die
  Karte springt mit `?pebs_suche=` (erstes Wort des Empfängers und Betrag) in deren Karte, deren Karte mit
  `window.pebsEinkaeufe.oeffnen` hierher. Signal `pebs_kontoauszuege_neu`.

## peBs-Verbund (ab 1.6.0)

- Zentrale im peBs Assistenten (ab 1.69.0, Beschreibung dort in `docs/verbund.md`). Dienst `verbund_suchen` (nur
  Antwort, `logik.verbund_suchen`): Bezüge `dokument:` (Kennung im Assistenten = Bon-Kennung „d…“), `paperless:`,
  `buchung:` (Zuordnung aus peBs Kontoauszüge, `sp["buchungen"]`) → Kassenzettel (titel, text, Link `pebs_einkauf`).
  `logik.verbund_bezuege` (dazu schwach der Laden) – in der Karte gleich gebaut unter jedem aufgeklappten Kassenzettel
  (gemeinsamer Baustein `PebsVerbund`, gleich in allen peBs-Karten, nach „Weitergeben“). Keine eigenen Einträge im
  Verbund (kein `verbund_eintraege`).
- `PebsPosition` ab 1.6.1: fängt `wurzel.innerHTML = …` ab und hält die Höhe der Karte, bis die neue `ha-card` ihren
  Inhalt zeigt (Lit zeichnet erst im nächsten Microtask – vorher rollte die Seite beim Tippen ganz nach oben); beim
  Tippen gelten zuerst Elemente mit `data-…`/`id`, dann erst Klassen. Gleich in allen peBs-Karten (seit 24.12.2026).

## Weitere zeigen: Ansicht bleibt stehen (ab 1.6.3)

- Jeder Knopf, der Zeilen nachlädt („Weitere zeigen“, „Alle … zeigen“), bekommt das Attribut `data-pebs-weiter` (bei
  Umschaltern nur zugeklappt). `PebsPosition` hält dann fest, was über dem Knopf steht; die neuen Zeilen wachsen nach unten.

## Korrigieren aus dem peBs Assistenten (ab 1.7.0)

- Dienst `verbund_korrektur` (Vertrag: `docs/verbund.md` im Repo peBs-ha-assistent, Punkt 9; `aktion` stand | weg | zurueck |
  aendern | annehmen, `paperless_id`/`dokument`, `id`, `wert`). „Kein Einkauf“ zählt einen Kassenzettel hier nicht mehr mit. Code: `logik.korrektur`: Feld `aus` des Bons; `LESEN_HINWEIS` für Dokumente, die der Nutzer hierher gibt.
  Die Karte des Assistenten zeigt die Knöpfe unter „Verarbeitet und weitergeleitet an“ – ändern sich Felder, dort mitziehen.

## Nicht lesbare Zeilen (ab 1.11.0)

- Wunsch des Nutzers (28.12.2026): welche Zeile, Bild daneben, Felder für Bezeichnung, Stückzahl, Einzelpreis, Kategorie.
  `logik.unlesbar_eintrag` („Zeile N von M: nicht lesbar“, Feld `ausschnitt` für das Bild aus peBs Assistent ab 1.101.0),
  `position_werte` (Stückzahl/Einzelpreis), `summe_pruefen` (Summe mit Handwerten).
- Bevor der Nutzer gefragt wird, liest Claude den Bon einmal von selbst mit den Seitenbildern nach (`nachlesen_faellig`,
  `kern._selbst_nachlesen`, höchstens einmal je Bon, nach `SELBST_LESEN_H` Stunden ohne Antwort wird gefragt).
- Dienst `bon_stand` (`paperless_ids`) für die Paperless-Ordnung in peBs Strom & Wasser ab 1.33.0 – Felder dort mitziehen.

## Lotto und Artikel in `bon_stand` (ab 1.12.0)

- Wunsch des Nutzers (29.12.2026): Lotto auf einem Tankstellen-Bon ist kein Lebensmittel und nicht „Sonstiges“ → Kategorie
  `lotto`. Vorher als „sonstiges“ Gelesenes erkennt `LOTTO_NAME` in `bon_aufbereiten` (eine Wahl von Hand geht vor).
- `bon_stand` liefert je Bon `artikel` (name, preis, kategorie) für die Fakten je Dokument in der Paperless-Ordnung
  (peBs Strom & Wasser ab 1.34.0) – Felder dort mitziehen.

## Jeder Beleg ist ein Einkauf (ab 1.13.0)

- Wunsch des Nutzers (29.12.2026): jeder Beleg zählt, egal wo – Restaurant, Tankstelle, Hüpfburg. Regel für Claude in
  `logik.EINKAUF_ANLEITUNG` des Assistenten (ab 1.105.0); ausgenommen nur Online-Bestellungen, Rechnungen zum Überweisen und
  reine Kartenbelege neben dem Bon. Neue Kategorien `restaurant`, `eintritt`, `tanken`, `dienstleistung` mit leerem Konto:
  Der Teil bleibt in der Kategorie der Buchung, so zählt nichts doppelt. `DOKUMENTTYP_STANDARD` leer = der Assistent
  durchsucht alle Belegarten (`EINKAUF_DOKUMENTTYPEN`). `MAX_POSITIONEN` 1000, im Assistenten ebenso – gemeinsam ändern.

## Belegformular (ab 1.14.0, mit peBs Assistent ab 1.106.0)

- Wunsch des Nutzers vom 29.12.2026 („eindeutig und endgültig“): jeder Kassenbeleg als Formular, jederzeit von Hand
  änderbar – Kopf (Belegdatum, Zahlungsvermerk, Absender, Gesamtsumme, MwSt., Netto, Brutto), je Zeile Stück,
  Einzelpreis, Gesamtpreis, Bezeichnung, daneben wohin es in der Einkaufsauswertung gehört (Auswahl mit Suchen und „Neu
  anlegen“; kein Paperless-Tag) und ein großes Feld „Nicht für die Auswertung benötigte Textbereiche“. Kann Claude alles
  zuordnen, schließt sich der Beleg selbst ab; sonst Foto und Formular nebeneinander, bis er abgeschlossen ist.
- **Grundregel (29.12.2026, alle peBs-Integrationen): Angezeigt, eingegeben und entschieden wird nur im peBs
  Assistenten.** Diese Karte zeigt nur den Stand, einen Hinweis und „Beleg bearbeiten“ (Sprung). Keine neuen Formulare
  oder Fragen in dieser Karte bauen.
- `beleg.py` (ohne Home Assistant): `offen` (was fehlt: Absender, Datum, Summe, Bezeichnung, Zuordnung, „Claude
  unsicher“), `pflegen` (nach jedem Rechnen: ohne Offenes → `sp["beleg"][bon]["zu"]`, von claude | hand | alt; mit
  Offenem wieder auf; beim allerersten Lauf gilt Fertiges als „alt“), `formular`/`listen`/`eintrag` (für den
  Assistenten, Feld `beleg` eines Eintrags der Gruppe „beleg“), `speichern` (prüft alles, bevor sich etwas ändert; der
  Bon wird ersetzt, Claudes Fassung bleibt in `sp["beleg"][bon]["gelesen"]`; eine geänderte Bezeichnung macht aus der
  Zeile einen anderen Artikel – Text = Name; Zuordnungen von Hand je Zeile neu aufgebaut, weil die Schlüssel am Text
  hängen; eine gewählte Kategorie gilt am Produkt, wenn das noch „Sonstiges“ war), `zuruecksetzen`,
  `neu_lesen_erlauben`, `tags_regeln`/`tags_setzen`/`tags_fuer`, `meldungen`/`gemeldet`.
- Jede Zeile an ihrem Platz (ab 1.15.0, mit peBs Assistent ab 1.109.0; feste Regel des Nutzers vom 29.12.2026): je
  Artikelzeile des Belegs eine Formularzeile in der Reihenfolge des Belegs, eingetragen nur, was in genau dieser Zeile
  zu lesen war. `logik.position_sauber` wirft deshalb keine Zeile mehr weg, der nur Preis oder Text fehlt: ohne Preis
  `preis` 0 und `preis_fehlt: True`, ohne Text „(nicht lesbar)“. `beleg.offen` meldet dafür art „preis“ („Zeile N: Der
  Preis war nicht zu lesen“), `formular` liefert `preis`/`einzelpreis` None, `preis_fehlt` und je Zeile `offen_arten`
  (alles, was der Zeile fehlt; `offen` = das Erste davon). `speichern` bricht bei fehlendem Preis nicht mehr ab – die
  Zeile bleibt mit `preis_fehlt` stehen und hält den Beleg offen; eine Zeile vom Beleg (mit `key`) fällt auch ganz leer
  nicht weg. Die Reihenfolge der Zeilen in `werte["zeilen"]` ist die neue Reihenfolge (die Karte fügt mit „Zeile
  darüber“ ein). `_UNLESBAR` erkennt auch „schlecht/kaum/schwer lesbar“ (solche Namen von Claude gelten als fehlende
  Bezeichnung). Im Preisvergleich zählen Zeilen ohne Preis nicht (`_kaeufe`: netto ≤ 0). Tests:
  `test_jede_zeile_bleibt_an_ihrem_platz`, `test_speichern_ohne_preis_bleibt_offen_und_reihenfolge`.
- Geratene Namen (ab 1.15.1): „… laut Dateiname wohl …“, „vermutlich …“ gelten nie als Bezeichnung (`logik.geraten`).
  Anlass: Claude las den Bon nach den neuen Regeln richtig, die Zeile zeigte trotzdem den früher geratenen Namen – er
  steckte im gelernten Produkt (Laden + Bonzeile). `geratene_loesen` räumt solche Produkte beim Laden weg.
- `hand: True` am Beleg = im Formular gespeichert: `kern._belege_uebernehmen` und `_lesen_uebernehmen` überschreiben
  den Bon dann nicht – erst „Claude neu lesen lassen“ (`neu_lesen_erlauben`) gibt ihn wieder frei.
- Eine nicht lesbare Zeile gilt als geklärt, sobald sie eine Bezeichnung oder eine von Hand gewählte Kategorie hat.
  „Sonstiges“ zählt nur als Zuordnung, wenn es jemand gewählt hat – im Formular steht die Auswahl sonst leer.
- Eigene Kategorien: `sp["kategorien"]` (Kennung `e_…` → name), `logik.kategorie_anlegen`, `kat_ok`,
  `kategorien_alle` (fest + eigene; Karte, Claude und Formular nehmen diese Liste), `eigene_merken` (Namen für
  `kategorie_name`, nach dem Laden). Kategorie im Konto: leer (der Teil bleibt in der Kategorie der Buchung).
- Neue Felder am Bon: `mwst`, `netto`, `brutto`, `vermerk` (`const.VERMERKE`), `rest` – Claude liefert sie ab Assistent
  1.106.0 (`EINKAUF_ANLEITUNG` dort), `bon_sauber` übernimmt sie. Vermerk bar/karte/gutschein setzt `zahlung` auf die
  ganze Summe (so findet peBs Kontoauszüge die Buchung bzw. sucht keine).
- Dienst `beleg` (`kern._beleg_dienst`): holen | speichern | abschliessen | zuruecksetzen | neu_lesen | nicht_zaehlen |
  kategorie_neu | tags. `assistent_entscheiden` mit `id` „beleg:<Bon>“ reicht dorthin durch.
- Tags in Paperless setzt der Assistent: `kern._belege_melden` schickt nach jedem Rechnen Geändertes an
  `pebs_assistent.beleg_stand` ({paperless_id, stand, tags}; „alt“ und nicht mitzählende ohne `tags` → dort ändert sich
  nichts) und merkt Angekommenes (`gemeldet`). Standard je Kategorie: `const.KATEGORIE_TAGS`, Änderungen des Nutzers in
  `sp["einstellungen"]["tags"]`.
- Die früheren Gruppen „kategorie“ und „summe“ von `assistent_offen` gibt es nicht mehr (ein Formular je Beleg);
  `logik.entscheidungen` und die alten Kennungen `prod:…`/`bon:…` in `assistent_entscheiden` bleiben für die Karte
  (Zahlen „Summe prüfen“) und ältere Aufrufe.
- Ändern sich Felder des Formulars oder der Dienste: im Repo peBs-ha-assistent mitziehen (Karte `_belegHtml`,
  `_belegWerte`; `kern._beleg_stand_dienst`; README „Belegformular in „Zu entscheiden““). Tests: `tests/test_beleg.py`,
  Browser: `tests/browser_beleg.py` im Repo des Assistenten.

## Dubletten (Regel für alle peBs-Integrationen, festgelegt am 27.12.2026)

- Wunsch des Nutzers: Vor jedem automatischen Anlegen oder Übernehmen prüfen, ob es das schon gibt.
  - Sicher doppelt: das neue Exemplar von selbst weg, das ältere bleibt mit allem, was daran hängt. Nur eine Meldung
    „… war eine Dublette“ – keine Aufgabe, zählt nirgends mit –, mit „Zurückholen“, wo es geht.
  - Unsicher: eine Frage „Ist das doppelt?“ mit Ja und Nein und beiden Dokumenten bzw. Einträgen direkt darunter
    (nebeneinander, am Handy untereinander). Nur dann eine Aufgabe.
  - Anderes Datum, anderer Betrag, andere Nummer oder eine andere Person im Haushalt: kein Doppel, keine Frage.
- Dokumente (Paperless, Synology Drive) prüft und löscht nur peBs Assistent; hier geht es um die eigenen Einträge.
  Vorbild: Repo peBs-ha-assistent, `dubletten_logik.py`, `dubletten.py`, in der Karte `_dublettenHtml` und
  `_dubletteFrageHtml` (dort in der CLAUDE.md: „Dubletten ab“).
- Umgesetzt ab 1.8.0: `logik.sicher_doppelt` (gleiche Minute und 80 % gleiche Preise, sonst alle Preise gleich und
  mindestens `SICHER_PREISE` verschiedene; nie bei zwei Buchungen, zwei Personen oder mehr als `SICHER_MINUTEN`
  Abstand), `dubletten_aussortieren` (nach jedem Lesen in `kern.aktualisieren`; `hand[id]`: aus, doppelt_von,
  doppelt_auto = Zeit), `dubletten_meldungen`/`dublette_antwort` (Feld `meldungen` von `assistent_offen`, Gruppe
  „meldung“). „Wieder mitzählen“ nach dem Aussortieren von selbst merkt das Paar als `verschieden`. Unsicheres bleibt in `doppelte_finden` mit Feld
  `paar`; in der Karte `_doppeltPaarHtml`. Vertrag: `docs/verbund.md` im Repo peBs-ha-assistent, „Dubletten“.

## Aktualisieren-Knopf und „Zuletzt aktualisiert“ (feste Regel für alle peBs-Karten, 27.12.2026)

- Jeder Knopf, der Daten neu holt, nutzt den gemeinsamen Baustein `PebsAktualisieren` (Attribut `data-pebs-ak`, unverändert
  aus den anderen Karten): Solange es läuft, dreht sich das ⟳; danach kurz ✓ (grün) oder rot mit dem Grund. Holt die
  Integration von selbst Daten, setzt die Karte `data-pebs-ak="laeuft"`.
- Beim Knopf steht immer `pebsStand(zeit)`: „Zuletzt aktualisiert: TT.MM.JJJJ, HH:MM Uhr“ – mit Datum, nicht „Stand“,
  „heute“ oder „vor 5 Min.“. `zeit` ist der letzte gelungene Abruf der Integration; lädt der Knopf nur die Ansicht neu,
  der Zeitpunkt dieses Ladens. Nach dem Aktualisieren muss dort die neue Zeit stehen.
- `pebsStand` steht direkt hinter `PebsAktualisieren` und ist in allen peBs-Karten gleich.

## „Antworten“ im Baustein „Weitergeben“ (gemeinsamer Baustein, ab 1.5.0)

- Wunsch des Nutzers (20.12.2026): direkt unter Claudes Antwort antworten können, ohne woandershin zu springen.
- Unter der letzten beantworteten Rückfrage aus „Claude fragen“ steht „Antworten“ – das Feld öffnet sich genau dort
  (`fragenFormular(karte, k, auf)`), gesendet über `pebs_assistent.frage` mit `antwort_auf`; Claude sieht dabei Frage
  und Antwort davor. Erklärung zugeklappt in der Hilfe („Claude antworten (neu in 1.5)“). Abhaken durch Claude
  (`erledigen` → `<domain>.eintrag_erledigt`, peBs Assistent ab 1.68.0) gibt diese Karte nicht mit – ohne ändert sich
  nichts. Den Baustein in allen peBs-Karten gleich halten (Vorlage: eine aktuelle Karte, z. B. peBs Kontoauszüge).

## Fragen an Claude als orange Zahl (ab 1.10.0, Regel für alle peBs-Karten mit „Claude fragen“)

- Wunsch des Nutzers (27.12.2026): Alles, was er in Home Assistant in ein Claude-Feld eingibt, bekommt eine orange Zahl
  und zählt in jedem Bereich mit, wo das geht – vom Absenden, bis die Antwort gesehen ist.
- Der Baustein „Weitergeben“ (gleich in allen peBs-Karten, Stand peBs Assistent 1.97.0) schickt beim Fragen den Reiter
  mit (`pebsReiter()` der Karte) und hat die Helfer `claudeAnzahl` (je Eintrag, Schlüssel wie bei
  `PebsWeitergeben.knoepfe`), `claudeJeReiter` (Fragen ohne oder mit unbekanntem Reiter zählen beim angegebenen Reiter,
  so ergeben die Reiter zusammen alle Fragen der Karte), `claudeZahl` (orange mit Sprechblase, `.pebs-claude-zahl`) und
  `claudeNeu` (in `set hass`: neu zeichnen, wenn sich die Zahlen ändern). Daten: `sensor.pebs_assistent_in_arbeit`,
  Attribute `claude_schluessel` und `claude_reiter`. peBs Menü-Zahlen färbt die Zahl grau, wenn „Fragen an Claude“ der
  Karte nicht mitzählt.
- Hier: Reiter über `claudeJeReiter` (ältere Fragen ohne Reiter bei „Übersicht“), `_cz(...ids)` je Kassenzettel (`einkauf:bon:<id>`) und Produkt (`einkauf:produkt:<id>`). Hilfe: Punkt in „Wichtig zu wissen“.
- Neue Einträge mit „Claude fragen“ bekommen die Zahl ebenso, neue Bereiche die Summe ihrer Einträge.

## Zeitgeber erst nach dem Start (ab 1.10.2, gemeinsamer Baustein)

- `nach_start.py` ist in allen Integrationen mit diesem Baustein gleich (Änderungen überall mitziehen): `async_call_later`
  und `async_track_time_interval` von dort statt aus `homeassistant.helpers.event` nehmen – `tests/test_nach_start.py`
  prüft das. Die Zeit läuft erst ab dem fertigen Start. Grund: Home Assistant wartet am Ende des Starts auf alle
  angemeldeten Aufgaben, höchstens 5 Minuten; das Einlesen hielt den Start so lange auf. Auch der erste Lauf beim Start
  gehört dahin – kein `hass.async_create_task` in `async_start`.
  Eingebaut in (Stand 27.12.2026): Assistent, Kostenaufstellung, Versicherungen, Strom & Wasser, Gehaltsabrechnungen,
  Kontoauszüge, Krankenkassenleistungen, Diabetes-Live, Hausanalyse, Garantieablaufliste, Google Play, Laborwerte,
  Einkäufe, Update-Überwachung, Grundlast, YouTube-Serien, FRITZ!Box-Infos, BVB-Infos, Geräteverwaltung. Bewusst nicht:
  YourLoops und Medikamente (Alarme und Erinnerungen sollen nach einem Neustart nicht später kommen), Warmwasser und
  Aquarium (Steuerung), Logs-Auswertung (misst den Start selbst); Fahrtenbuch und Dawarich warten schon selbst mit
  `async_at_started`; die übrigen haben beim Start keine solche Aufgabe.

## Veröffentlichung: Lizenz, Haftungsausschluss, keine echten Daten

Das Repo ist öffentlich. Seit 6.12.2026 gilt (so für alle peBs-Repos festgelegt):

- Lizenz MIT (Datei `LICENSE`). Die README endet mit dem Abschnitt „Haftungsausschluss“ (privates Hobbyprojekt,
  kostenlos und ohne Gewähr, Nutzung auf eigene Gefahr, darunter eine englische Zeile) – beim Überarbeiten der
  README stehen lassen.
- Tests, Beispiele und Kommentare nur mit erfundenen Namen und Orten (z. B. „Musterstadt“): keine echten Namen,
  Adressen, Koordinaten, Kennzeichen, Vertrags- oder Versichertennummern, Zugangsdaten oder Messwerte.

## ✕ zum Leeren (gemeinsamer Baustein)

- Regel für alle peBs-Karten (Wunsch des Nutzers vom 8.12.2026): in jedem Eingabe- und Suchfeld ein ✕ zum Löschen des
  Eingetippten. `PebsLeeren` in `custom_components/pebs_einkaeufe/frontend/pebs-einkaeufe-karte.js` steht vor
  „Markieren und kopieren“ und ist in allen peBs-Karten mit Eingabefeldern gleich – Änderungen in allen Karten
  mitziehen; für neue Karten unverändert aus einer bestehenden nehmen. Eingebunden mit
  `PebsLeeren.anbinden(this.shadowRoot)` in `EinkaeufeKarte`. Neue Felder brauchen nichts: Der Baustein kennzeichnet
  sie selbst (MutationObserver, Attribut `data-pebs-x`).
- Verhalten: Steht etwas im Feld, zeigt es rechts ein ✕ – in Suchfeldern immer (`type="search"` oder „such“, „search“,
  „filter“ in Name, Klasse, Platzhalter bzw. `data-*` → `data-pebs-x="suche"`), in anderen Feldern nur mit Fokus, am
  Rechner auch beim Darüberfahren. Schmale Felder (unter 110 px, `data-pebs-x-eng`) bekommen ein kleineres ✕,
  mehrzeilige eins oben rechts (links vom Rollbalken). Tipp aufs ✕: Feld leer, `input` sofort, `change` beim Verlassen
  des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt war; ein nicht ausgewähltes Suchfeld bekommt dabei
  keinen Fokus (am Handy geht keine Tastatur auf). Strg+Z gleich danach holt den Text zurück.
- Technik: Das ✕ ist ein Hintergrundbild im Feld (kein zusätzliches Element, das Layout bleibt); der Tipp in seinen
  Bereich wird in der Capture-Phase der Wurzel abgefangen (`pointerdown`, `mousedown`, `click`). Felder ohne
  Platzhalter bekommen `placeholder=" "`, damit `:placeholder-shown` „leer“ erkennt. Seit 28.12.2026 (Version 1.10.3)
  prüft auch `mousedown` den Tipp, wenn kein `pointerdown` ankam – am Handy schluckt der Griff zum Vergrößern
  niedriger Textfelder (unten rechts, für Finger rund 30 px groß) sonst die Berührung, nur `mousedown` und `click`
  kommen an.
- Ohne ✕ bleiben Datum und Uhrzeit, Haken, Schieber und Dateiauswahl, schreibgeschützte Felder und Felder mit
  `data-pebs-x="aus"` – für Felder mit eigenem Knopf zum Leeren (hier keins).
- Erklärt zugeklappt unter „So funktioniert's“ der Kassenzettel (Punkt „✕ zum Leeren“, seit 1.10.4).

## Auswahllisten von A bis Z (gemeinsamer Baustein, ab 1.16.0)

- Regel für alle peBs-Karten (Wunsch des Nutzers vom 30.12.2026): alle Pull-Down-Felder alphabetisch von A bis Z – deutsch
  sortiert, Groß/klein egal, Umlaute beim Grundbuchstaben, Zahlen nach ihrem Wert.
- Baustein `PebsAz` (steht vor „✕ zum Leeren“, in allen peBs-Karten gleich – Änderungen überall mitziehen), eingebunden mit
  `PebsAz.anbinden(…)` direkt nach `PebsLeeren.anbinden(…)`. Er sortiert nach jedem Zeichnen jede `<datalist>` und jedes
  `<select>` mit dem Attribut `data-pebs-az`; die Auswahl bleibt erhalten. Oben bleiben Einträge mit leerem Wert („alle“,
  „automatisch“, „bitte wählen“), unten Einträge zum Neuanlegen (Wert beginnt mit „+“ oder „__“, oder ist „-“).
- Kein `data-pebs-az` bekommen Listen mit eigener Reihenfolge: Zeiträume, Jahre, Sortierung, Zustand, Einheiten, Stufen,
  Ja/Nein. Eine `<datalist>` mit eigener Reihenfolge bekommt `data-pebs-az="aus"`.
- Hier gekennzeichnet – `pebs-einkaeufe-karte.js`: `class="klein" data-pkat`, `data-f="kategorie"`, `data-f="fuer"`.
- Neue Auswahllisten mit Namen (Personen, Kategorien, Konten, Gruppen …) immer mit `data-pebs-az` anlegen. Vorbild für
  Sortieren schon beim Erzeugen: peBs Geräteverwaltung (`az`, `azPaare`). Erklärt zugeklappt in der Hilfe der Karte
  („Auswahllisten von A bis Z“).

## Fragezeichen und Zahnrad (ab 1.17.0, gemeinsamer Baustein `PebsLeiste`)

- Regel des Nutzers für alle peBs-Karten (30.12.2026, Muster: peBs FRITZ!Box-Infos 1.14.0): Erklärungen stehen nur hinter
  einem Fragezeichen, Einstellungen nur hinter einem Zahnrad – beide rechts außen in einer schmalen Zeile über der Karte.
  Nur die Zeichen öffnen (nicht die Zeile, kein Pfeil nach unten). Der Bereich geht direkt darunter auf: Erklärungen grün
  umrandet, Einstellungen blau (`#1976d2`), Kopf- und Fußzeile in der Rahmenfarbe mit Pfeil nach oben, beide schließen auf
  ganzer Breite. Abschnitte der Erklärungen als kräftige Balken: „Zu den Einstellungen“ (nur solange sie offen sind),
  „Zum Reiter …“ (nur der gerade offene Reiter – nicht überall dieselbe Hilfe), „Allgemein“.
- Baustein `PebsLeiste` (Block „Fragezeichen und Zahnrad (gleich in allen peBs-Karten)“, Vorlage: peBs-ha-update-ueberwachung (ab 1.3.0)) –
  unverändert übernehmen. Er hält Zeile und Bereiche in einem eigenen Knoten (`#pl`) und setzt ihn nach jedem Zeichnen an
  den Anfang des Schattenbaums: `PebsLeiste.zeichnen(this, { hilfe, einst, einstHilfe, geaendert, neu })` direkt nach
  dem Zeichnen, vor dem Anbinden der Klicks. Offen/zu: `PebsLeiste.offen(karte, name)`, `PebsLeiste.oeffnen(…)`.
- peBs Menü-Zahlen (ab 2.14.0): `pebsEinstellungenPlatz()` gibt `PebsLeiste.platz(this)` zurück – bei offenen
  Einstellungen `#pl-mz`, sonst `null`. Dort stehen die Schalter „Im Menü mitzählen“; Menü-Zahlen zeigt für die Karte kein
  eigenes Zahnrad mehr. Hat die Karte keine eigenen Einstellungen, zeigt sie das Zahnrad nur, wenn Menü-Zahlen nachfragt.
- In dieser Karte:
  - `this._einst` ist jetzt ein Zugriff auf `PebsLeiste` (offen/zu); `_einstHtml()` steht im blauen Bereich, das Zahnrad in der Kopfzeile der Karte gibt es nicht mehr. Erklärungen aus `_einstHtml()` stehen bei offenen Einstellungen als „Zu den Einstellungen“ hinter dem Fragezeichen.
  - `_darstellen` sammelt alle `_hilfe`-Blöcke in `this._plTeile` (Paare aus Schlüssel und HTML): `allgemein` steht unter „Allgemein“, der Rest unter dem Abschnitt zur offenen Ansicht bzw. zum offenen Reiter.
- Auf- und Zuklappen: gemeinsamer Baustein `PebsKlappen` (unverändert aus peBs News 1.10.0), eingebunden mit
  `PebsKlappen.anbinden(shadowRoot)` – Doppelpfeil rechts an jeder aufklappbaren Zeile, ganze Zeile antippbar, Zeile
  „Zuklappen“ am Ende; ausnehmen mit `data-pebs-klapp="aus"`. Keine eigene `summary::after`-Gestaltung in der Karte.
- Neue Erklärungen weiter mit `_hilfe(…)` im betroffenen Reiter schreiben – sie landen von selbst hinter dem Fragezeichen.
  Nicht wieder unten in den Reiter oder als eigenen Reiter „Hilfe“/„Einstellungen“ bauen.
- Geprüft am 30.12.2026 im Test-Browser (echtes Chrome mit nachgebautem Home Assistant: Fragezeichen, Reiterwechsel,
  Zuklappen, Platz für Menü-Zahlen übersteht das Neuzeichnen); im echten Home Assistant vom Nutzer noch nicht angesehen.

### Zeilenfarben, Version in der Kopfzeile (ab 1.17.1, Baustein `PebsLeiste` wie in peBs-ha-youtube 1.26.5)

- Aufklappbare Zeilen im grünen und blauen Bereich hinterlegt (`--pl-zeile` grau, `--pl-zeile-offen` hellgrün/hellblau, oben und „Zuklappen“ unten) und schmaler.
- Im blauen Bereich keine Trennlinien (`section`, `hr`) und kein Leerraum vor den Überschriften-Balken.
- Versionsnummer rechts in der Kopfzeile: Getter `pebsVersion` der Karte (oder `version` an `PebsLeiste.zeichnen`); eigene Versionszeilen in Erklärungen/Einstellungen entfernt.

## Kleines Fragezeichen am Abschnitt (ab 1.18.0)

- Wunsch des Nutzers (31.12.2026, Regel für alle peBs-Karten, Vorbild peBs Assistent 1.113.0): Die Erklärung zu einem
  einzelnen Abschnitt oder Kasten steht nicht oben hinter dem großen Fragezeichen, sondern hinter einem kleinen grünen
  Fragezeichen rechts in der Überschrift des Abschnitts. Hinter dem großen Fragezeichen bleibt, was die ganze Karte, einen
  ganzen Reiter oder die Einstellungen erklärt.
- Baustein in der Karte: `_hilfeK(key, titel, punkte, nachsatz)` → `{ knopf, text }` (gleich in allen Karten mit diesem
  Umbau; Stil `.hk-knopf`, `.hk-text`, `.hk-zu`, `.hk-kopf`). `knopf` gehört in die Überschrift, `text` direkt darunter.
  Auf und zu geht ohne Neuzeichnen (ein Klick-Hörer an der Wurzel, Attribut `data-hk`); offen bleibt über `_hkOffen`
  auch nach dem Neuzeichnen. Kein Knopf in einen `<button>` setzen.
- Hier: „Preise gegenüber dem Vorjahr“ (`teuerung`) und in den Einstellungen „Quellen“ (`herein`).
- Neue Abschnitte mit eigener Erklärung genauso bauen, nicht mit `_hilfe(…)`.
- Geprüft am 31.12.2026: Baustein für sich im Test-Browser (öffnen, schließen, Neuzeichnen, 40 px Tippfläche), die Karte
  selbst nur mit `node --check` und den Tests – nicht im Bild und nicht im echten Home Assistant.

## Sprung direkt zum Eintrag im peBs Assistenten (ab 1.19.0)

- Vorhaben des Nutzers (31.12.2026/1.1.2027): Fragen stehen nur im Persönlichen Assistenten, ein Tipp in der Karte
  springt direkt zur Entscheidung (peBs Assistent ab 1.114.0, Parameter `eintrag`). Hier: `_a_belegBearbeiten` gibt bei
  einem offenen Beleg `eintrag: <Bon-Kennung>` mit (Gruppe `beleg`, Kennung = `b["id"]` wie in `beleg.eintraege`).
  Die Filter-Chips („Doppelt?“, „Summe prüfen“) und `_a_entscheiden(gruppe)` springen weiter zur Gruppe. Person,
  Kategorie, „Zählt nicht mit“ bleiben in der Karte (Eintragen/Korrektur).

## Auswahl als helles Feld mit Liste (ab 1.20.0, gemeinsamer Baustein `PebsAuswahl`, Fassung 2)

- Entscheidung des Nutzers (1.1.2027, aus der Liste aller 166 Auswahlfelder): Nur die von ihm genannten Felder bekommen
  das helle Feld mit Liste wie „Gerätekategorie“ in peBs Geräteverwaltung – hier: Kategorie des Produkts (`data-f="kategorie"`). Alle anderen Auswahlfelder
  (Filter, Sortierung, Person, Einstellungen, Einheiten …) bleiben normale Auswahlfelder – nicht von selbst umbauen.
- `PebsAuswahl` (Fassung 2) steht vor „✕ zum Leeren“ und ist in allen Karten mit diesem Baustein gleich – Änderungen
  überall mitziehen. Eingebunden mit `PebsAuswahl.anbinden(wurzel, "<Auswahl>")` nach `PebsLeeren.anbinden(…)`; welche
  Felder, steht nur in dieser Auswahl. Das `<select>` bzw. `<input list>` bleibt im HTML, der Baustein blendet es aus
  und löst beim Wählen `change` (bei Feldern auch `input`) aus.
- Fassung 2 kann: `<input list="…">` (Vorschläge als Liste, Neues über „Suchen oder neu …“, leeren über die erste
  Zeile; `data-pebs-aw-neu="aus"` = nur Vorhandenes), `<select data-pebs-aw-neu>` (Neues über das Suchfeld, die neue
  `<option>` trägt `data-pebs-aw-eigen`; der Wert des Attributs nennt eine Option, die nicht gezeigt wird),
  `data-pebs-aw-schmal` (nur so breit wie der Text).
- Geprüft am 1.1.2027: der Baustein allein im Test-Browser (Handybreite); diese Karte nicht im Bild.

## Signierte Links gelten mindestens eine Stunde (ab 1.20.1, Regel für alle peBs-Karten)

- Anlass 2.1.2027: Vorschauen luden mit `auth/sign_path` und `expires: 120`; die Abrufe kamen erst nach Ablauf an. Home
  Assistant zählt jeden abgelaufenen Link als falsche Anmeldung (`http.ban`) und sperrte die Internet-Adresse des Hauses
  (403 in der App, für alle Geräte im WLAN über Nabu Casa). Deshalb nie kürzer als `expires: 3600`.
- Die Sperre steht in `/config/ip_bans.yaml` und bleibt über einen Neustart bestehen; aufgehoben ist sie erst, wenn der
  Eintrag dort gelöscht und Home Assistant danach neu gestartet ist.
