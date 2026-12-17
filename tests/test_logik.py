"""Logik ohne Home Assistant: Bons prüfen, Produkte lernen, aufteilen, Preise vergleichen, entscheiden."""

from __future__ import annotations

import copy

from conftest import BON_A, HAUSHALT, bons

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
                          {"text": "", "preis": 1},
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
