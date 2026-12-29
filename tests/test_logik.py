"""Logik ohne Home Assistant: Bons prüfen, Produkte lernen, aufteilen, Preise vergleichen, entscheiden."""

from __future__ import annotations

import copy

from conftest import BON_A, BON_C, HAUSHALT, bons, pos

from custom_components.pebs_einkaeufe import logik

HEUTE = "2026-12-17"
KONTO = ["Drogerie/Haarshampoo", "Drogerie/Koerperpflege", "Lebensmittel/Supermarkt", "Wohnen/Strom",
         "Einnahmen/Lohn / Gehalt", "Haustiere/Aquarium"]


def _sp() -> dict:
    sp = logik.speicher_leer()
    for bid, roh in bons().items():
        zustand, hinweise = logik.bon_uebernehmen(sp, bid, roh, {"quelle": "assistent", "dok": bid,
                                                                  "paperless_id": int(bid[1:]) + 100})
        assert zustand == "neu", hinweise
    return sp


def _bon(sp: dict, bid: str) -> dict:
    return logik.bon_aufbereiten(bid, sp, konto_namen=KONTO, haushalt=HAUSHALT)


def test_haendler_einheitlich():
    assert logik.haendler_schluessel("REWE Markt GmbH") == "rewe"
    assert logik.haendler_schluessel("rewe") == "rewe"
    assert logik.haendler_schluessel("ALDI SÜD") == "aldisued"
    assert logik.haendler_schluessel("dm-drogerie markt") == "dm"
    assert logik.haendler_schluessel("Bäckerei Muster GmbH") == "baeckereimuster"
    assert logik.haendler_woerter("Bäckerei Muster GmbH", "baeckereimuster") == ["muster"]
    assert logik.haendler_name("REWE Markt GmbH", "rewe") == "REWE"


def test_bon_sauber_typen_einheiten_zahlung():
    roh = {"haendler": "Muster Markt", "datum": "2026-12-01", "uhrzeit": "9.05", "summe": "4,49",
           "zahlung": [{"art": "EC", "betrag": "4,49"}, {"art": "Tauschbörse", "betrag": 1}],
           "positionen": [{"text": "KÄSE", "preis": "2,99", "inhalt": 20, "inhalt_einheit": "cl"},
                          {"text": "LEERGUT", "preis": -0.25, "typ": "Leergut"},
                          {"text": "", "preis": None},
                          {"text": "BROT", "preis": "1,75", "menge": "0", "einheit": "Stück", "kategorie": "Brot"}]}
    bon, hinweise = logik.bon_sauber(roh)
    assert not hinweise
    assert bon["uhrzeit"] == "09:05" and bon["summe"] == 4.49
    assert bon["zahlung"] == [{"art": "karte", "betrag": 4.49}]
    kaese, leergut, brot = bon["positionen"]
    assert kaese["inhalt"] == 200 and kaese["inhalt_einheit"] == "ml"
    assert leergut["typ"] == "pfand" and leergut["kategorie"] == "pfand"
    assert brot["menge"] == 1.0 and brot["einheit"] == "stk" and brot["kategorie"] == "brot"
    assert logik.summe_pruefen(bon) == {"positionen": 4.49, "differenz": 0.0, "stimmt": True}
    assert logik.bon_sauber({"haendler": "X", "positionen": []})[0] is None


def test_produkte_lernen_gleiche_zeile_gleiches_produkt():
    sp = _sp()
    a, b = _bon(sp, "d1"), _bon(sp, "d2")
    milch_a = next(q for q in a["positionen"] if q["text"].startswith("JA H-MILCH"))
    milch_b = next(q for q in b["positionen"] if q["text"].startswith("JA H-MILCH"))
    assert milch_a["produkt"] == milch_b["produkt"]
    assert milch_b["name"] == "ja! H-Milch 3,5 %"  # Name des Produkts, nicht die neue Schreibweise von Claude
    # Bananen heißen in beiden Bons gleich – auch über den Namen dasselbe Produkt
    assert next(q for q in a["positionen"] if q["text"] == "BANANE")["produkt"] == \
        next(q for q in b["positionen"] if q["text"] == "BANANE")["produkt"]
    # andere Marke im anderen Laden: eigenes Produkt, aber dieselbe Sorte
    milch_c = _bon(sp, "d3")["positionen"][0]
    assert milch_c["produkt"] != milch_a["produkt"] and milch_c["sorte"] == "H-Milch 3,5 %"


def test_rabatt_verteilt_aufteilung_und_personen():
    sp = _sp()
    a = _bon(sp, "d1")
    netto = {q["text"]: q["netto"] for q in a["positionen"]}
    assert netto["JA H-MILCH 3,5% 1L"] == 1.88 and netto["RABATT 5%"] == 0.0
    assert round(sum(netto.values()), 2) == a["summe"]
    milch = next(q for q in a["positionen"] if q["text"].startswith("JA H-MILCH"))
    assert milch["grundpreis"] == 0.94 and milch["grund_einheit"] == "l"
    banane = next(q for q in a["positionen"] if q["text"] == "BANANE")
    assert banane["grund_einheit"] == "kg" and round(banane["grundpreis"], 3) == 1.425
    shampoo = next(q for q in a["positionen"] if q["text"] == "MUSTER SHAMPOO")
    assert shampoo["konto"] == "Drogerie/Haarshampoo" and shampoo["konto_von"] == "claude"
    assert shampoo["fuer"] == "Mia Muster" and shampoo["fuer_von"] == "claude"
    aufteilung = {x["kategorie"]: x["betrag"] for x in a["aufteilung"]}
    assert aufteilung["Lebensmittel/Milch, Käse & Eier"] == 1.88
    assert aufteilung["Lebensmittel/Pfand"] == 1.50
    assert round(sum(aufteilung.values()), 2) == a["summe"]
    assert a["personen"]["Mia Muster"] == shampoo["netto"]
    # unbekannte Kategorie im Konto (gibt es dort nicht): Standard der Kategorie
    ohne = logik.bon_aufbereiten("d1", sp, konto_namen=["Lebensmittel/Supermarkt"], haushalt=HAUSHALT)
    assert next(q for q in ohne["positionen"] if q["text"] == "MUSTER SHAMPOO")["konto"] == "Drogerie/Koerperpflege"


def test_zahlung_karte_und_gutschein_fuer_den_kontoauszug():
    sp = _sp()
    b = _bon(sp, "d2")
    assert (b["karte"], b["gutschein"], b["summe"]) == (5.07, 2.0, 7.07)
    c = _bon(sp, "d3")
    assert c["karte"] == 0 and c["bar"] == 1.78
    zeilen = {z["id"]: z for z in logik.bons_fuer_konto([b, c])}
    assert zeilen["d2"]["woerter"] == ["rewe"] and zeilen["d2"]["karte"] == 5.07
    assert zeilen["d2"]["artikel"][0] == "ja! H-Milch 3,5 %"


def test_preisverlauf_sorten_und_teuerung():
    sp = _sp()
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    erg = logik.auswerten(sp, alle, HEUTE)
    produkte = {p["name"]: p for p in erg["produkte"]}
    milch = produkte["ja! H-Milch 3,5 %"]
    assert milch["vergleich"] == "grund" and milch["einheit"] == "l"
    assert milch["wert"] == 1.19 and milch["vorher"]["wert"] == 0.94
    assert round(milch["aenderung"], 3) == 0.266
    sorte = next(s for s in erg["sorten"] if s["sorte"] == "H-Milch 3,5 %")
    assert [z["laden"] for z in sorte["laeden"]] == ["Lidl", "REWE"]  # Bon A ist älter als 12 Monate
    t = erg["teuerung"]
    assert "rate" not in t and t["produkte"] == 2  # zu wenige Produkte für eine Rate
    assert t["teurer"][0]["name"] == "ja! H-Milch 3,5 %" and t["billiger"][0]["name"] == "Bananen"
    monat = erg["zeitraeume"]["monat"]
    assert monat["bons"] == 2 and monat["summe"] == 8.85
    assert {x["laden"] for x in monat["laeden"]} == {"REWE", "Lidl"}


def test_zu_entscheiden_kategorie_und_summe():
    sp = _sp()
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    e = logik.entscheidungen(sp, alle)
    assert [x["titel"] for x in e["kategorie"]] == ["Xy Spezial"] or [x["titel"] for x in e["kategorie"]] == [
        "XY Spezial"]
    assert e["summe"] == []
    # Summe stimmt nicht: eine Zeile fehlt
    roh = copy.deepcopy(BON_A)
    roh["positionen"].pop(0)
    logik.bon_uebernehmen(sp, "d9", roh, {"quelle": "assistent", "paperless_id": 9})
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    e = logik.entscheidungen(sp, alle)
    assert [x["id"] for x in e["summe"]] == ["bon:d9"]
    b9 = next(b for b in alle if b["id"] == "d9")
    rest = next(x for x in b9["aufteilung"] if x["kategorie"] == "")
    assert rest["betrag"] == 1.98  # bleibt in der Kategorie der Buchung
    assert logik.bon_aendern(sp, "d9", {"summe_ok": True})["ok"]
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    assert logik.entscheidungen(sp, alle)["summe"] == []


def test_zu_entscheiden_bringt_den_kassenzettel_mit():
    """Ab 1.3.0: Jeder Eintrag nennt seinen Kassenzettel – Dokument im Assistenten und Paperless-Kennung."""
    sp = _sp()
    roh = copy.deepcopy(BON_A)
    roh["positionen"].pop(0)
    logik.bon_uebernehmen(sp, "p9", roh, {"quelle": "lesen", "paperless_id": 9})  # nachgeholt: ohne Dokument
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    e = logik.entscheidungen(sp, alle)
    xy = e["kategorie"][0]
    assert xy["paperless_id"] == 102 and xy["dokument"] == "d2" and "Dokument anzeigen" in xy["hinweis"]
    assert [f["key"] for f in xy["felder"]] == ["kategorie"]
    summe = e["summe"][0]
    assert summe["paperless_id"] == 9 and "dokument" not in summe


def test_unlesbare_zeilen_einzeln_mit_kassenzettel():
    """Ab 1.3.0: Zeilen, die Claude nicht lesen konnte, teilen sich kein Produkt – jede steht einzeln unter „Zu
    entscheiden“, mit Kassenzettel, Fundstelle auf dem Bon und einem Feld für den Namen."""
    sp = _sp()
    text = "(UNLESERLICHE ZEILE)"
    for bid, preis, pid in (("d5", 2.19, 105), ("d6", 0.79, 106)):
        roh = {"haendler": "Discounter Muster", "datum": f"2026-12-1{bid[-1]}", "summe": round(1.78 + preis + 0.99, 2),
               "positionen": [pos("MILBONA H-VOLLMILCH", 1.78, "milch", name="Milbona H-Vollmilch 3,5 % 1 l"),
                              pos(text, preis, "", name="Unbekannter Artikel (nicht lesbar)"),
                              pos("BANANE", 0.99, "obst_gemuese", name="Bananen")]}
        assert logik.bon_uebernehmen(sp, bid, roh, {"quelle": "assistent", "dok": bid, "paperless_id": pid})[0] == "neu"
    hk = logik.haendler_schluessel("Discounter Muster")
    assert logik.zuordnung_schluessel(hk, text) not in sp["zuordnungen"]
    assert not any(logik.unlesbar({"name": p["name"]}) for p in sp["produkte"].values())
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    e = logik.entscheidungen(sp, alle)
    unl = [x for x in e["kategorie"] if "nicht lesbar" in x["titel"]]
    assert [x["id"].split(":")[1] for x in unl] == ["d6", "d5"]  # einzeln, neueste zuerst
    d5 = unl[1]
    assert d5["paperless_id"] == 105 and d5["dokument"] == "d5"
    assert "zwischen „MILBONA H-VOLLMILCH“ und „BANANE“" in d5["hinweis"] and "2,19 €" in d5["hinweis"]
    assert [f["key"] for f in d5["felder"]] == ["name", "menge", "einzelpreis", "kategorie"]
    # ab 1.11.0: welche Zeile es ist, und was der Assistent für ihr Bild braucht
    assert d5["titel"] == "Zeile 2 von 3: nicht lesbar"
    assert d5["ausschnitt"] == {"paperless_id": 105, "nr": 2, "preise": [1.78, 2.19, 0.99]}
    key5 = d5["id"].split(":", 2)[2]
    # benennen: neues Produkt mit deiner Kategorie, nur diese Zeile
    erg = logik.position_benennen(sp, "d5", key5, "Gurken", "obst_gemuese")
    assert erg["ok"] and "Neues Produkt" in erg["text"], erg
    q5 = next(q for q in _bon(sp, "d5")["positionen"] if q["key"] == key5)
    assert q5["name"] == "Gurken" and q5["kategorie"] == "obst_gemuese" and q5["kategorie_von"] == "produkt_hand"
    assert logik.zuordnung_schluessel(hk, text) not in sp["zuordnungen"]
    # dieselbe Bonzeile auf dem anderen Bon bleibt offen – und wird mit demselben Namen dasselbe Produkt
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    assert [x["id"].split(":")[1] for x in logik.entscheidungen(sp, alle)["kategorie"]
            if "nicht lesbar" in x["titel"]] == ["d6"]
    key6 = next(q["key"] for q in _bon(sp, "d6")["positionen"] if q.get("unlesbar"))
    assert logik.position_benennen(sp, "d6", key6, "gurken", "haushalt")["ok"]
    q6 = next(q for q in _bon(sp, "d6")["positionen"] if q["key"] == key6)
    assert q6["produkt"] == q5["produkt"] and q6["kategorie"] == "haushalt" and q6["kategorie_von"] == "hand"
    gurken = next(p for p in logik.produkte_auswerten(sp, logik.alle_aufbereiten(sp, konto_namen=KONTO,
                                                                                    haushalt=HAUSHALT), HEUTE)
                  if p["id"] == q5["produkt"])
    assert gurken["anzahl"] == 2 and gurken["kategorie"] == "obst_gemuese"
    assert not logik.position_benennen(sp, "d6", key6, "  ", "haushalt")["ok"]
    # ein Produkt aus der Liste wählen: nur diese Zeile, keine Zuordnung für den Laden
    milch = next(q["produkt"] for q in _bon(sp, "d5")["positionen"] if q["text"] == "MILBONA H-VOLLMILCH")
    assert logik.position_aendern(sp, "d6", key6, produkt=milch)["ok"]
    assert sp["hand"]["d6"]["positionen"][key6]["produkt"] == milch
    assert logik.zuordnung_schluessel(hk, text) not in sp["zuordnungen"]


def _bon_mit_luecke(sp: dict, bid: str = "d8", hinweis: str = "") -> str:
    """Erfundener Discounter-Bon: Fruchtgummi steht als „0,99 x 2“ auf dem Bon, gelesen wurde nur eine Packung – die
    fehlenden 0,99 € hat Claude als Zeile ohne Namen (7 %) eingetragen."""
    roh = {"haendler": "Discounter Muster", "datum": "2026-12-16", "summe": 4.96, "hinweis": hinweis,
           "positionen": [pos("KAUGUMMI", 0.99, "suesses", name="Kaugummi"),
                          pos("APFEL", 0.99, "obst_gemuese", name="Äpfel", menge=3, einheit="stk"),
                          pos("BANANE", 0.89, "obst_gemuese", name="Bananen"),
                          pos("FRUCHTGUMMI", 0.99, "suesses", name="Fruchtgummi Muster"),
                          pos("(nicht lesbare Position, 7 %)", 0.99, "", name="Nicht lesbarer Artikel"),
                          pos("PFAND", 0.11, typ="pfand")]}
    assert logik.bon_uebernehmen(sp, bid, roh, {"quelle": "assistent", "dok": bid, "paperless_id": 108})[0] == "neu"
    return next(q["key"] for q in _bon(sp, bid)["positionen"] if q.get("unlesbar"))


def test_zeile_ohne_namen_einem_artikel_zuzaehlen():
    """Ab 1.4.0: Der Betrag einer Zeile ohne Namen ist ein ganzes Vielfaches des Stückpreises eines Artikels – im
    Assistenten „Noch 1 × …“ zählt ihn dazu (Betrag und Stückzahl), „Wieder trennen“ macht es rückgängig."""
    sp = _sp()
    key = _bon_mit_luecke(sp, hinweis="Eine Position fehlt im Text (evtl. zweite Packung Fruchtgummi).")
    q = next(x for x in _bon(sp, "d8")["positionen"] if x["key"] == key)
    # Vorschläge: zuerst, was Claudes Notiz nennt; dann weniger Stück; dann die nächste Zeile davor
    assert [(k["key"], k["stueck"]) for k in q["kandidaten"]] == [("fruchtgummi#1", 1), ("kaugummi#1", 1),
                                                                    ("apfel#1", 3)]
    assert q["kandidaten"][0]["menge"] == 2 and q["kandidaten"][0]["preis"] == 1.98
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    e = next(x for x in logik.entscheidungen(sp, alle)["kategorie"] if x["id"] == f"prod:d8:{key}")
    assert e["titel"] == "Zeile 5 von 6: nicht lesbar" and e["betrag"] == -0.99 and e["paperless_id"] == 108
    assert "Mehrwertsteuer 7 %" in e["hinweis"] and "zweite Packung Fruchtgummi" in e["hinweis"]
    assert "· „Noch 1 × Fruchtgummi Muster“: Die 0,99 € gehören zu diesem Artikel – zusammen 2 Stück für 1,98 €." \
        in e["hinweis"].split("\n")
    assert [a["key"] for a in e["aktionen"]] == ["dazu:fruchtgummi#1", "dazu:kaugummi#1", "kategorie", "neu_lesen",
                                                 "so_lassen"]
    assert [a["name"] for a in e["aktionen"]][:3] == ["Noch 1 × Fruchtgummi Muster", "Noch 1 × Kaugummi",
                                                      "Zeile eintragen …"]
    assert e["aktionen"][0]["haupt"] and not e["aktionen"][2].get("haupt")
    assert [f["key"] for f in e["felder"]] == ["name", "menge", "einzelpreis", "kategorie"]
    assert e["felder"][3]["optionen"][0] == {"wert": "", "name": "– bitte wählen –"} and e["felder"][3]["wert"] == ""
    # ohne Werte lesen im Assistenten kein „neu lesen“
    e2 = next(x for x in logik.entscheidungen(sp, alle, lesen_moeglich=False)["kategorie"] if x["id"] == e["id"])
    assert "neu_lesen" not in [a["key"] for a in e2["aktionen"]] and "neu lesen" not in e2["hinweis"]
    # passt nicht: Bananen kosten 0,89 €
    assert not logik.position_dazu(sp, "d8", key, "banane#1")["ok"]
    assert not logik.position_dazu(sp, "d8", "banane#1", "fruchtgummi#1")["ok"]  # nur Zeilen ohne Namen
    erg = logik.position_dazu(sp, "d8", key, "fruchtgummi#1")
    assert erg["ok"] and erg["text"] == "Die 0,99 € zählen jetzt zu „Fruchtgummi Muster“ – zusammen 2 Stück für 1,98 €."
    b = _bon(sp, "d8")
    assert key not in [x["key"] for x in b["positionen"]]
    f = next(x for x in b["positionen"] if x["key"] == "fruchtgummi#1")
    assert (f["menge"], f["preis"], f["einzelpreis"]) == (2, 1.98, 0.99)
    assert f["dazu"] == [{"key": key, "preis": 0.99, "stueck": 1}]
    assert b["pruefung"]["stimmt"] and b["kategorien"]["suesses"] == 2.97 and "sonstiges" not in b["kategorien"]
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    assert not [x for x in logik.entscheidungen(sp, alle)["kategorie"] if x["id"].startswith("prod:d8:")]
    # wieder trennen – die Zeile steht wieder einzeln da, nichts bleibt in hand
    assert logik.position_dazu(sp, "d8", key, "")["ok"]
    assert "d8" not in sp["hand"]
    assert key in [x["key"] for x in _bon(sp, "d8")["positionen"]]
    assert not logik.position_dazu(sp, "d8", key, "")["ok"]
    # neu gelesen ohne die Zeile: die alte Zuordnung stört nicht
    assert logik.position_dazu(sp, "d8", key, "fruchtgummi#1")["ok"]
    roh = copy.deepcopy(sp["bons"]["d8"])
    roh["positionen"] = [p for p in roh["positionen"] if not logik.unlesbar(p)]
    roh["positionen"][3].update(menge=2, preis=1.98)
    assert logik.bon_uebernehmen(sp, "d8", roh, {"quelle": "lesen", "dok": "d8", "paperless_id": 108})[0] == "geaendert"
    f = next(x for x in _bon(sp, "d8")["positionen"] if x["key"] == "fruchtgummi#1")
    assert (f["menge"], f["preis"]) == (2, 1.98) and "dazu" not in f


def test_zeile_ohne_namen_waehrend_neu_lesen_und_ohne_vorschlag():
    """Ab 1.4.0: Liest Claude den Bon gerade neu, wartet der Eintrag; ohne passenden Artikel bleiben „Name und
    Kategorie …“ (Hauptknopf), „neu lesen“ und „Als Sonstiges lassen“."""
    sp = _sp()
    key = _bon_mit_luecke(sp)
    sp["bons"]["d8"]["positionen"][4]["preis"] = 0.95  # passt zu keinem Stückpreis
    sp["bons"]["d8"]["summe"] = 4.92
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    e = next(x for x in logik.entscheidungen(sp, alle)["kategorie"] if x["id"] == f"prod:d8:{key}")
    assert [a["key"] for a in e["aktionen"]] == ["kategorie", "neu_lesen", "so_lassen"] and e["aktionen"][0]["haupt"]
    assert "Claudes Notiz" not in e["hinweis"]
    sp["lesen"]["d8"] = {"status": "geplant"}
    assert not [x for x in logik.entscheidungen(sp, alle)["kategorie"] if x["id"] == e["id"]]
    grund = logik.unlesbar_lesen_grund(next(q for q in _bon(sp, "d8")["positionen"] if q["key"] == key))
    assert "0,95 €" in grund and "„2 x“" in grund


def test_kurz_an_der_wortgrenze():
    """Ab 1.4.1: Claudes Notiz zum Bon wird nie mitten im Wort abgeschnitten."""
    assert logik.kurz("kurz genug", 300) == "kurz genug"
    assert logik.kurz("eins zwei drei vier", 12) == "eins zwei …"
    assert logik.kurz("eins, zwei drei", 10) == "eins …"


def test_kategorie_unklar_knoepfe_sagen_was_sie_tun():
    """Ab 1.4.0: „Kategorie wählen …“ statt „Übernehmen“, „Als Sonstiges lassen“, Auswahl ohne Vorauswahl."""
    sp = _sp()
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    e = next(x for x in logik.entscheidungen(sp, alle)["kategorie"] if x["titel"] == "XY Spezial")
    assert [(a["key"], a["name"]) for a in e["aktionen"]] == [("kategorie", "Kategorie wählen …"),
                                                               ("so_lassen", "Als Sonstiges lassen")]
    assert "„Als Sonstiges lassen“ nimmt den Eintrag aus der Liste" in e["hinweis"]
    assert e["felder"][0]["optionen"][0]["wert"] == "" and e["felder"][0]["wert"] == ""


def test_unlesbare_von_frueher_loesen():
    """Ab 1.3.0: Vor 1.3.0 gelernte Zuordnung und gemeinsames Produkt nicht lesbarer Zeilen fallen weg."""
    sp = _sp()
    text = "(UNLESERLICHE ZEILE)"
    roh = {"haendler": "Discounter Muster", "datum": "2026-12-15", "summe": 2.19,
           "positionen": [pos(text, 2.19, "", name="Unbekannter Artikel (nicht lesbar)")]}
    logik.bon_uebernehmen(sp, "d5", roh, {"quelle": "assistent", "dok": "d5"})
    hk = logik.haendler_schluessel("Discounter Muster")
    sp["produkte"]["palt0000001"] = {"name": "Unbekannter Artikel (nicht lesbar)", "kategorie": "sonstiges", "laden": hk}
    sp["zuordnungen"][logik.zuordnung_schluessel(hk, text)] = "palt0000001"
    assert logik.unlesbare_loesen(sp) == 2
    assert "palt0000001" not in sp["produkte"] and logik.zuordnung_schluessel(hk, text) not in sp["zuordnungen"]
    assert logik.unlesbare_loesen(sp) == 0
    # was du am Produkt geändert hast, bleibt
    sp["produkte"]["palt0000002"] = {"name": "Unbekannter Artikel (nicht lesbar)", "kategorie": "haushalt", "kategorie_hand": True}
    assert logik.unlesbare_loesen(sp) == 0 and "palt0000002" in sp["produkte"]


def test_geratener_name_bleibt_nicht_in_der_zeile():
    """Ein aus dem Dateinamen geratener Name galt über die gelernte Zuordnung auch nach dem Neulesen weiter."""
    assert logik.geraten("Artikel (laut Dateiname wohl Mixer)") and not logik.geraten("Wohlfühl-Tee")
    p = logik.position_sauber({"text": "KB SPIEL", "name": "Artikel (laut Dateiname wohl Mixer)", "preis": 3}, 1)
    assert p["name"] == p["text"] == "KB SPIEL"
    sp = _sp()
    zeile = sp["bons"]["d2"]["positionen"][0]
    hk = sp["bons"]["d2"]["haendler_key"]
    zk = logik.zuordnung_schluessel(hk, zeile["text"])
    sp["produkte"]["pgeraten001"] = {"name": "Artikel (laut Dateiname wohl Mixer)", "kategorie": "elektro"}
    sp["zuordnungen"][zk] = "pgeraten001"
    assert "Mixer" in _bon(sp, "d2")["positionen"][0]["name"]
    assert logik.geratene_loesen(sp) == 1
    q = _bon(sp, "d2")["positionen"][0]
    assert "Mixer" not in q["name"] and q["produkt"] and "pgeraten001" not in sp["produkte"]
    assert logik.geratene_loesen(sp) == 0
    # was du am Produkt festgelegt hast, bleibt
    sp["produkte"]["pgeraten002"] = {"name": "Vermutlich Mixer", "kategorie": "elektro", "kategorie_hand": True}
    assert logik.geratene_loesen(sp) == 0 and "pgeraten002" in sp["produkte"]


def test_aendern_position_produkt_und_konto():
    sp = _sp()
    b = _bon(sp, "d2")
    xy = next(q for q in b["positionen"] if q["text"] == "XY SPEZIAL")
    assert xy["kategorie"] == "sonstiges"
    erg = logik.position_aendern(sp, "d2", xy["key"], kategorie="haushalt", alle=True, haushalt=HAUSHALT)
    assert erg["ok"], erg
    xy = next(q for q in _bon(sp, "d2")["positionen"] if q["text"] == "XY SPEZIAL")
    assert xy["kategorie"] == "haushalt" and xy["kategorie_von"] == "produkt_hand"
    assert xy["konto"] == "Drogerie/Kuechenbedarf"
    # Person nur für diese Position, dann für alle Käufe des Produkts
    assert logik.position_aendern(sp, "d2", xy["key"], fuer="Ben", haushalt=HAUSHALT)["ok"]
    assert next(q for q in _bon(sp, "d2")["positionen"] if q["text"] == "XY SPEZIAL")["fuer"] == "Ben Muster"
    assert not logik.position_aendern(sp, "d2", xy["key"], fuer="Unbekannt", haushalt=HAUSHALT)["ok"]
    # Kategorie im Konto für eine ganze Kategorie umstellen
    assert logik.kat_konto_setzen(sp, "obst_gemuese", "Lebensmittel/Supermarkt")["ok"]
    banane = next(q for q in _bon(sp, "d2")["positionen"] if q["text"] == "BANANE")
    assert banane["konto"] == "Lebensmittel/Supermarkt"
    # Produkte zusammenführen: Lidl-Milch zählt als REWE-Milch
    milch_a = next(q for q in _bon(sp, "d1")["positionen"] if q["text"].startswith("JA H-MILCH"))["produkt"]
    milch_c = _bon(sp, "d3")["positionen"][0]["produkt"]
    assert logik.produkt_aendern(sp, milch_c, {"zu": milch_a})["ok"]
    assert _bon(sp, "d3")["positionen"][0]["produkt"] == milch_a
    # und eine Zeile wieder als eigenes Produkt
    key = _bon(sp, "d3")["positionen"][0]["key"]
    assert logik.position_aendern(sp, "d3", key, produkt="neu")["ok"]
    assert _bon(sp, "d3")["positionen"][0]["produkt"] not in ("", milch_a)


def test_neu_auslesen_behaelt_korrekturen_und_doppelte():
    sp = _sp()
    key = next(q for q in _bon(sp, "d1")["positionen"] if q["text"] == "BANANE")["key"]
    logik.position_aendern(sp, "d1", key, kategorie="suesses")
    roh = copy.deepcopy(BON_A)
    roh["positionen"].insert(0, {"text": "TÜTE", "preis": 0.0, "name": "Tragetasche"})
    assert logik.bon_uebernehmen(sp, "d1", roh, {"quelle": "assistent", "paperless_id": 101})[0] == "geaendert"
    assert next(q for q in _bon(sp, "d1")["positionen"] if q["text"] == "BANANE")["kategorie"] == "suesses"
    assert logik.bon_uebernehmen(sp, "d1", roh, {"quelle": "assistent", "paperless_id": 101})[0] == "gleich"
    # derselbe Kassenzettel kam vorher schon über „Werte lesen“
    logik.bon_uebernehmen(sp, "p101", roh, {"quelle": "lesen", "paperless_id": 101})
    assert logik.doppelte_entfernen(sp) == ["p101"] and "p101" not in sp["bons"]


def test_kategorien_fuer_claude_nur_einkaufskategorien():
    k = logik.kategorien_fuer_claude(logik.speicher_leer(), KONTO)
    assert k["konto"] == ["Drogerie/Haarshampoo", "Drogerie/Koerperpflege", "Haustiere/Aquarium",
                          "Lebensmittel/Supermarkt"]
    assert k["kategorien"][0]["konto"] == "Lebensmittel/Obst & Gemüse"


def test_artikel_je_person_fuer_die_kostenaufstellung():
    """Ab 1.1.0: nur Artikel einer bestimmten Person, je Person und Kategorie, mit Kategorie im Konto."""
    sp = _sp()
    # ohne Artikel für eine Person: mit leerer Liste (der Kassenzettel ist gelesen)
    vorher = {b["id"]: b for b in logik.personen_fuer_kosten(logik.alle_aufbereiten(sp, konto_namen=KONTO,
                                                                                    haushalt=HAUSHALT))}
    assert vorher["d2"]["personen"] == [] and vorher["d2"]["aufteilung"]
    # BON_B: der unbekannte Artikel von Hand für Ben – für alle Käufe dieses Produkts
    b2 = _bon(sp, "d2")
    xy = next(q for q in b2["positionen"] if q["text"] == "XY SPEZIAL")
    assert logik.position_aendern(sp, "d2", xy["key"], fuer="Ben", haushalt=HAUSHALT)["ok"]
    # BON_C: ein Bon nicht mitzählen – fällt heraus, auch wenn er einer Person gilt
    assert logik.bon_aendern(sp, "d3", {"fuer": "Anna", "aus": True}, HAUSHALT)["ok"]
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    liste = {b["id"]: b for b in logik.personen_fuer_kosten(alle)}
    assert set(liste) == {"d1", "d2"}
    mia = liste["d1"]["personen"]
    assert [p["name"] for p in mia] == ["Mia Muster"]
    teil = mia[0]["teile"][0]
    assert teil["kategorie"] == "drogerie" and teil["konto"] == "Drogerie/Haarshampoo" and teil["von"] == ["claude"]
    assert teil["artikel"] == [{"name": "Muster Shampoo 300 ml", "betrag": teil["betrag"]}]
    # der Rabatt auf den ganzen Einkauf ist anteilig eingerechnet
    assert 0 < teil["betrag"] < 3.95 and mia[0]["betrag"] == teil["betrag"]
    # die ganze Aufteilung wie für peBs Kontoauszüge (damit die Kostenaufstellung den passenden Teil findet)
    assert liste["d1"]["aufteilung"] == next(b for b in alle if b["id"] == "d1")["aufteilung"]
    assert any(x["kategorie"] == "Drogerie/Haarshampoo" for x in liste["d1"]["aufteilung"])
    ben = liste["d2"]["personen"][0]
    assert ben["name"] == "Ben Muster" and ben["teile"][0]["von"] == ["hand"] and ben["betrag"] == 3.70
    assert liste["d2"]["karte"] == 5.07 and liste["d2"]["summe"] == 7.07
    # ab einem Tag
    assert [b["id"] for b in logik.personen_fuer_kosten(alle, "2026-01-01")] == ["d2"]


def test_doppelte_kassenzettel():
    """Ab 1.2.0: gleicher Laden, Tag und Betrag – Papierbon und eBon desselben Einkaufs."""
    sp = _sp()
    # derselbe Einkauf noch einmal als eBon (andere Schreibweise des Ladens, Uhrzeit 3 Minuten später, ein Artikel
    # zu wenig gelesen) und als nachgeholter Scan ohne Uhrzeit
    ebon = copy.deepcopy(BON_A)
    ebon.update(haendler="REWE", uhrzeit="18:08", positionen=ebon["positionen"][:-2])
    assert logik.bon_uebernehmen(sp, "d9", ebon, {"quelle": "assistent", "dok": "d9"})[0] == "neu"
    scan = copy.deepcopy(BON_A)
    scan.pop("uhrzeit")
    assert logik.bon_uebernehmen(sp, "p77", scan, {"quelle": "lesen", "paperless_id": 77})[0] == "neu"
    # anderer Einkauf am selben Tag mit gleichem Betrag, aber zwei Stunden später: nicht doppelt
    spaeter = copy.deepcopy(BON_A)
    spaeter["uhrzeit"] = "20:15"
    assert logik.bon_uebernehmen(sp, "d8", spaeter, {"quelle": "assistent", "dok": "d8"})[0] == "neu"
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    gruppen = logik.doppelte_finden(sp, alle)
    ids = [[b["id"] for b in g] for g in gruppen]
    # Vorschlag zuerst: Summe stimmt, die meisten Artikel, aus dem Assistenten (vor dem nachgeholten Scan)
    assert ids == [["d1", "p77", "d9"]] or ids == [["d1", "d9", "p77"]]
    assert ids[0][0] == "d1"
    e = logik.entscheidungen(sp, alle)
    assert len(e["doppelt"]) == 1 and e["anzahl"] >= 1
    eintrag = e["doppelt"][0]
    assert eintrag["id"] == "doppelt:d1,d9,p77" and len(eintrag["details"]) == 3
    assert eintrag["details"][0]["id"] == "doppelt:d1,d9,p77#d1"
    # verschiedene Einkäufe: fragt nicht mehr – der Scan ohne Uhrzeit könnte aber auch der spätere Einkauf sein
    assert logik.doppelt_entscheiden(sp, ["d1", "d9", "p77"], "verschieden", zeit="2026-12-17T22:00")["ok"]
    rest = logik.doppelte_finden(sp, logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT))
    assert [[b["id"] for b in g] for g in rest] == [["d8", "p77"]]
    assert logik.doppelt_entscheiden(sp, ["d8", "p77"], "verschieden", zeit="2026-12-17T22:01")["ok"]
    assert logik.doppelte_finden(sp, logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)) == []
    # wieder offen: einen behalten – die anderen zählen nicht mehr mit, gemerkt mit doppelt_von
    sp["verschieden"].clear()
    sp["verschieden"]["d8|p77"] = {"zeit": ""}
    erg = logik.doppelt_entscheiden(sp, ["d1", "d9", "p77"], "behalten", behalten="d9")
    assert erg["ok"] and "2 doppelten" in erg["text"]
    alle = logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)
    nach = {b["id"]: b for b in alle}
    assert not nach["d9"]["aus"] and nach["d1"]["aus"] and nach["d1"]["doppelt_von"] == "d9"
    assert nach["p77"]["doppelt_von"] == "d9" and logik.doppelte_finden(sp, alle) == []
    # wieder mitzählen nimmt auch die Markierung weg
    assert logik.bon_aendern(sp, "d1", {"aus": False})["ok"]
    assert "doppelt_von" not in sp["hand"].get("d1", {})
    assert not logik.doppelt_entscheiden(sp, ["d1"], "behalten", behalten="d1")["ok"]
    assert not logik.doppelt_entscheiden(sp, ["d1", "d9"], "behalten", behalten="d3")["ok"]


def _aufbereitet(sp):
    return {b["id"]: b for b in logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)}


def test_sichere_dubletten_von_selbst():
    """Ab 1.8.0: sicher doppelt zählt von selbst nicht mehr, der ältere bleibt; zurückholen gilt für immer."""
    sp = _sp()
    sp["bons"]["d1"]["stand"] = "2026-01-01T10:00"
    logik.bon_uebernehmen(sp, "d9", copy.deepcopy(BON_A), {"quelle": "assistent", "dok": "d9", "stand": "2026-02-01"})
    scan = copy.deepcopy(BON_A)
    scan.pop("uhrzeit")
    logik.bon_uebernehmen(sp, "d8", scan, {"quelle": "assistent", "dok": "d8", "stand": "2026-03-01"})
    assert sorted(logik.dubletten_aussortieren(sp, list(_aufbereitet(sp).values()), "z1")) == ["d8", "d9"]
    b = _aufbereitet(sp)
    assert not b["d1"]["aus"] and b["d9"]["doppelt_von"] == "d1" and b["d9"]["doppelt_auto"]
    assert logik.entscheidungen(sp, list(b.values()))["doppelt"] == []
    m = logik.dubletten_meldungen(sp, list(b.values()))
    assert {x["id"] for x in m} == {"d8", "d9"} and "Dublette" in m[0]["titel"] and m[0]["zurueck"]
    assert logik.dublette_antwort(sp, "d8", "ok")["ok"]
    assert [x["id"] for x in logik.dubletten_meldungen(sp, list(b.values()))] == ["d9"]
    assert logik.dublette_antwort(sp, "d9", "zurueck")["ok"]
    assert logik.dubletten_aussortieren(sp, list(_aufbereitet(sp).values()), "z2") == []
    assert not _aufbereitet(sp)["d9"]["aus"]
    # der behaltene ist weg: der andere zählt wieder
    sp["bons"].pop("d1")
    assert logik.dubletten_aussortieren(sp, list(_aufbereitet(sp).values()), "z3")
    b = _aufbereitet(sp)
    assert sum(1 for x in ("d8", "d9") if not b[x]["aus"]) >= 1


def test_unsichere_dubletten_werden_gefragt():
    sp = _sp()
    grund = _aufbereitet(sp)["d1"]
    anders = copy.deepcopy(grund)
    anders["uhrzeit"] = "18:12"
    assert not logik.sicher_doppelt(grund, anders)  # 7 Minuten später
    anders["uhrzeit"] = "18:05"
    assert logik.sicher_doppelt(grund, anders)
    anders["buchung"], a2 = {"uid": "2"}, {**grund, "buchung": {"uid": "1"}}
    assert not logik.sicher_doppelt(a2, anders)  # zwei Buchungen im Konto
    # ein einzelner Artikel ohne Uhrzeit, zweimal am Tag: fragen
    logik.bon_uebernehmen(sp, "d7", copy.deepcopy(BON_C), {"quelle": "assistent", "dok": "d7", "paperless_id": 7})
    alle = list(_aufbereitet(sp).values())
    assert logik.dubletten_aussortieren(sp, alle, "z") == []
    e = logik.entscheidungen(sp, alle)["doppelt"]
    assert len(e) == 1 and len(e[0]["paar"]) == 2 and e[0]["titel"].startswith("Ist das doppelt?")


def _bon_unlesbar(sp):
    roh = {"haendler": "Laden Muster", "datum": "2026-12-20", "summe": 7.0,
           "positionen": [pos("(nicht lesbar)", 4.0, "", name="Nicht lesbar"), pos("KERZE", 3.0, "haushalt", name="Kerze")]}
    logik.bon_uebernehmen(sp, "d9", roh, {"quelle": "assistent", "dok": "d9", "paperless_id": 109})
    return next(q["key"] for q in _bon(sp, "d9")["positionen"] if q.get("unlesbar"))


def test_zeile_mit_stueckzahl_und_einzelpreis_eintragen():
    """Ab 1.11.0: Stückzahl und Einzelpreis von Hand – der gelesene Betrag bleibt, wenn er dazu passt; sonst gilt der
    eingetragene, und die Meldung sagt, dass die Summe nicht mehr passt."""
    sp = _sp()
    key = _bon_unlesbar(sp)
    q = lambda: next(x for x in _bon(sp, "d9")["positionen"] if x["key"] == key)  # noqa: E731
    assert logik.position_werte(sp, "d9", key, 1, 4.0)["ok"] and "d9" not in sp["hand"]  # nichts geändert
    # nur die Stückzahl geändert: Der Betrag der Zeile bleibt
    assert "2 × 2,00 € = 4,00 €" in logik.position_werte(sp, "d9", key, 2, 4.0)["text"]
    assert (q()["menge"], q()["preis"], q()["einzelpreis"]) == (2, 4.0, 2.0)
    assert logik.position_werte(sp, "d9", key, 2, 2.0)["ok"] and q()["preis"] == 4.0
    # anderer Betrag: gilt, mit Hinweis auf die Summe
    erg = logik.position_werte(sp, "d9", key, 2, 2.5)
    assert erg["ok"] and "Achtung" in erg["text"] and q()["preis"] == 5.0
    assert not _bon(sp, "d9")["pruefung"]["stimmt"]
    assert sp["bons"]["d9"]["positionen"][0]["preis"] == 4.0  # der gelesene Bon bleibt
    for n, e in ((0, 1.0), ("x", 1.0), (1, "abc")):
        assert not logik.position_werte(sp, "d9", key, n, e)["ok"]
    assert q()["preis"] == 5.0
    logik.position_werte(sp, "d9", key, 1, 4.0)  # zurück auf das Gelesene
    assert q()["preis"] == 4.0 and _bon(sp, "d9")["pruefung"]["stimmt"]


def test_selbst_nachlesen_und_stand():
    sp = _sp()
    key = _bon_unlesbar(sp)
    alle = lambda: logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)  # noqa: E731
    assert "d9" in logik.nachlesen_faellig(sp, alle(), 99)
    st = logik.bon_stand(sp, alle(), [109, "99999", "x"])
    assert list(st) == ["109"] and st["109"]["unlesbar"] == [{"nr": 1, "preis": 4.0}] and st["109"]["zeilen"] == 2
    assert st["109"]["stimmt"] and not st["109"]["liest_neu"]
    sp["lesen"]["d9"] = {"status": "geplant"}
    assert "d9" not in logik.nachlesen_faellig(sp, alle(), 99) and logik.bon_stand(sp, alle(), [109])["109"]["liest_neu"]
    sp["lesen"].clear()
    assert logik.position_benennen(sp, "d9", key, "Vase", "haushalt")["ok"]
    assert "d9" not in logik.nachlesen_faellig(sp, alle(), 99)
    assert logik.bon_stand(sp, alle(), [109])["109"]["unlesbar"] == []


def test_lotto_eigene_kategorie_auch_nachtraeglich():
    sp = _sp()
    _bon_unlesbar(sp)
    sp["bons"]["d9"]["positionen"] = [
        {**sp["bons"]["d9"]["positionen"][0], "text": "Lotto Einzahlung", "name": "Lotto-Einzahlung",
         "kategorie": "sonstiges", "preis": 5.0}]
    q = _bon(sp, "d9")["positionen"][0]
    assert q["kategorie"] == "lotto" and q["konto"] == "Freizeit/Sonstige Freizeitausgaben"
    st = logik.bon_stand(sp, logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT), [109])["109"]
    assert st["artikel"] == [{"name": "Lotto-Einzahlung", "preis": 5.0, "kategorie": "Lotto & Glücksspiel"}]
