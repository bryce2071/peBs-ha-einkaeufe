"""Belegformular (ab 1.14.0): Formular aus dem Bon, Speichern, von selbst abschließen, eigene Kategorien, Tags.

Alles erfunden (Musterstadt)."""

from __future__ import annotations

import asyncio
import copy

from conftest import BON_A, HAUSHALT, bons, pos
import ha_attrappe

from custom_components.pebs_einkaeufe import beleg, logik
from custom_components.pebs_einkaeufe.kern import Kern

ZEIT = "2026-12-29T20:00:00+01:00"
KONTO = ["Drogerie/Haarshampoo", "Lebensmittel/Supermarkt"]


def _sp(extra: dict | None = None) -> dict:
    sp = logik.speicher_leer()
    for bid, roh in {**bons(), **(extra or {})}.items():
        zustand, hinweise = logik.bon_uebernehmen(sp, bid, roh, {"quelle": "assistent", "dok": bid,
                                                                  "paperless_id": int(bid[1:]) + 100})
        assert zustand == "neu", hinweise
    return sp


def _alle(sp: dict) -> list[dict]:
    return logik.alle_aufbereiten(sp, konto_namen=KONTO, haushalt=HAUSHALT)


def _bon(sp: dict, bid: str) -> dict:
    return next(b for b in _alle(sp) if b["id"] == bid)


def _werte(f: dict) -> dict:
    """Das Formular, wie die Karte es unverändert zurückschickt."""
    return {"kopf": dict(f["kopf"]), "rest": f["rest"],
            "zeilen": [{k: z[k] for k in ("key", "menge", "einzelpreis", "preis", "name", "kategorie", "fuer")}
                       for z in f["zeilen"]]}


def test_formular_und_von_selbst_abgeschlossen():
    sp = _sp()
    assert beleg.pflegen(sp, _alle(sp), ZEIT)  # erster Lauf: Fertiges gilt als „alt“
    f = beleg.formular(sp, _bon(sp, "d1"))
    assert f["kopf"] == {"datum": "2025-12-12", "uhrzeit": "18:05", "absender": "REWE", "filiale": "Musterstadt",
                         "vermerk": "karte", "summe": 10.65, "mwst": None, "netto": None, "brutto": None}
    milch = f["zeilen"][0]
    assert (milch["menge"], milch["einzelpreis"], milch["preis"], milch["kategorie"]) == (2, 0.99, 1.98, "milch")
    assert f["zeilen"][2]["fuer"] == "Mia Muster" and not f["offen"] and f["zu"] and f["von"] == "alt"
    # d2: ein Artikel ohne Zuordnung – bleibt offen, die Auswahl steht leer da
    f2 = beleg.formular(sp, _bon(sp, "d2"))
    assert not f2["zu"] and f2["offen_arten"] == ["zuordnung"] and f2["zeilen"][2]["kategorie"] == ""
    assert [e["id"] for e in beleg.eintraege(sp, _alle(sp), 40)] == ["beleg:d2"]
    assert beleg.offen_anzahl(sp, _alle(sp)) == 1
    listen = beleg.listen(sp, HAUSHALT)
    assert listen["personen"][0] == {"wert": "", "name": "Familie"} and listen["vermerke"][1]["wert"] == "bar"
    assert listen["kategorien"][-1]["wert"] == "sonstiges"


def test_speichern_zuordnung_und_abschliessen():
    sp = _sp()
    beleg.pflegen(sp, _alle(sp), ZEIT)
    b = _bon(sp, "d2")
    w = _werte(beleg.formular(sp, b))
    w["zeilen"][2]["kategorie"] = "haushalt"
    erg = beleg.speichern(sp, b, w, abschliessen=True, haushalt=HAUSHALT, zeit=ZEIT)
    assert erg == {"ok": True}
    neu = beleg.pflegen(sp, _alle(sp), ZEIT)
    assert neu == ["d2"] and sp["beleg"]["d2"]["von"] == "hand" and sp["beleg"]["d2"]["hand"]
    q = _bon(sp, "d2")["positionen"][2]
    assert q["kategorie"] == "haushalt" and q["kategorie_von"] in ("hand", "produkt_hand")
    assert not beleg.eintraege(sp, _alle(sp), 40)
    # Claudes Lesung überschreibt den von Hand gespeicherten Beleg nicht mehr
    assert beleg.von_hand(sp, "d2")
    # „Sonstiges“ ausdrücklich gewählt ist auch eine Zuordnung
    sp2 = _sp()
    beleg.pflegen(sp2, _alle(sp2), ZEIT)
    b = _bon(sp2, "d2")
    w = _werte(beleg.formular(sp2, b))
    w["zeilen"][2]["kategorie"] = "sonstiges"
    assert beleg.speichern(sp2, b, w, abschliessen=False, haushalt=HAUSHALT, zeit=ZEIT)["ok"]
    beleg.pflegen(sp2, _alle(sp2), ZEIT)
    assert sp2["beleg"]["d2"].get("zu")


def test_speichern_kopf_zeilen_und_pruefungen():
    sp = _sp()
    beleg.pflegen(sp, _alle(sp), ZEIT)
    b = _bon(sp, "d1")
    w = _werte(beleg.formular(sp, b))
    # Stück mal Einzelpreis passt nicht zum Gesamtpreis → nichts geändert
    w["zeilen"][0]["menge"] = "3"
    erg = beleg.speichern(sp, b, w, abschliessen=False, haushalt=HAUSHALT, zeit=ZEIT)
    assert not erg["ok"] and "Zeile 1" in erg["fehler"] and not sp["beleg"]["d1"].get("hand")
    w["zeilen"][0].update(menge="3", einzelpreis="0,99", preis="")  # Gesamtpreis leer: wird gerechnet
    w["zeilen"][3]["name"] = "Sprudel Muster 6x1,5 l"  # andere Bezeichnung = anderer Artikel
    w["zeilen"].append({"menge": "1", "einzelpreis": "", "preis": "0,25", "name": "Tragetasche", "kategorie": "haushalt",
                        "fuer": ""})
    w["zeilen"].append({"menge": "", "einzelpreis": "", "preis": "", "name": "", "kategorie": ""})  # leere Zeile
    w["kopf"].update(summe="11,89", mwst="1,02", netto="10,87", brutto="11,89", vermerk="bar", absender="Muster Markt",
                     datum="13.12.2025")
    w["rest"] = "Vielen Dank für Ihren Einkauf\nMusterstadt"
    erg = beleg.speichern(sp, b, w, abschliessen=True, haushalt=HAUSHALT, zeit=ZEIT)
    assert erg["ok"], erg
    bon = sp["bons"]["d1"]
    assert (bon["summe"], bon["mwst"], bon["netto"], bon["brutto"], bon["vermerk"]) == (11.89, 1.02, 10.87, 11.89, "bar")
    assert bon["zahlung"] == [{"art": "bar", "betrag": 11.89}] and bon["datum"] == "2025-12-13"
    assert bon["haendler"] == "Muster Markt" and bon["haendler_key"] == logik.haendler_schluessel("Muster Markt")
    assert bon["rest"].startswith("Vielen Dank") and len(bon["positionen"]) == 7
    neu = _bon(sp, "d1")
    assert neu["pruefung"]["stimmt"] and neu["bar"] == 11.89 and neu["karte"] == 0
    assert neu["positionen"][0]["menge"] == 3 and neu["positionen"][0]["preis"] == 2.97
    assert neu["positionen"][3]["name"] == "Sprudel Muster 6x1,5 l" and neu["positionen"][3]["kategorie"] == "getraenke"
    assert neu["positionen"][6]["name"] == "Tragetasche" and neu["positionen"][6]["kategorie"] == "haushalt"
    assert neu["positionen"][2]["fuer"] == "Mia Muster"  # unverändert übernommen
    f = beleg.formular(sp, neu)
    assert f["rest"].startswith("Vielen Dank") and f["kopf"]["vermerk"] == "bar" and f["hand"] and f["zurueck"]
    # zurück auf Claudes Lesung
    assert beleg.zuruecksetzen(sp, "d1")["ok"]
    assert sp["bons"]["d1"]["summe"] == 10.65 and not beleg.von_hand(sp, "d1")
    # unbekannte Zuordnung, fehlende Summe, fremde Person
    b = _bon(sp, "d1")
    for aendern, wort in ((lambda x: x["zeilen"][0].update(kategorie="gibtsnicht"), "Zuordnung"),
                          (lambda x: x["kopf"].update(summe=""), "Gesamtsumme"),
                          (lambda x: x["zeilen"][0].update(fuer="Niemand"), "Person"),
                          (lambda x: x.update(zeilen=[]), "keine Zeile")):
        w = _werte(beleg.formular(sp, b))
        aendern(w)
        erg = beleg.speichern(sp, b, w, abschliessen=False, haushalt=HAUSHALT, zeit=ZEIT)
        assert not erg["ok"] and wort in erg["fehler"], erg


def test_nicht_lesbare_zeile_und_summe():
    roh = copy.deepcopy(BON_A)
    roh["positionen"][1] = pos("(nicht lesbar)", 1.20, "", name="(nicht lesbar)")
    roh["summe"] = 12.65  # zwei Euro fehlen
    sp = _sp({"d9": roh})
    sp["lesen"]["d9"] = {"status": "beantwortet"}  # Claude hat schon mit den Bildern nachgelesen
    beleg.pflegen(sp, _alle(sp), ZEIT)
    b = _bon(sp, "d9")
    f = beleg.formular(sp, b)
    assert f["offen_arten"] == ["bezeichnung", "summe"] and f["zeilen"][1]["name"] == "" and f["zeilen"][1]["offen"]
    # auch auf dem Beleg nicht lesbar: die Zuordnung allein genügt für diese Zeile
    sp_b = copy.deepcopy(sp)
    w = _werte(f)
    w["zeilen"][1]["kategorie"] = "obst_gemuese"
    assert beleg.speichern(sp_b, b, w, abschliessen=True, haushalt=HAUSHALT, zeit=ZEIT)["ok"]
    assert beleg.formular(sp_b, _bon(sp_b, "d9"))["offen_arten"] == ["summe"]
    w = _werte(f)
    w["zeilen"][1].update(name="Äpfel lose", kategorie="obst_gemuese")
    w["zeilen"].append({"menge": "1", "preis": "2,00", "name": "Zeitung", "kategorie": "neu"})
    assert not beleg.speichern(sp, b, w, abschliessen=True, haushalt=HAUSHALT, zeit=ZEIT)["ok"]  # „neu“ gibt es nicht
    neu = logik.kategorie_anlegen(sp, "Zeitungen & Lose")
    assert neu["ok"] and neu["neu"] and neu["id"].startswith("e_")
    assert logik.kategorie_anlegen(sp, "zeitungen & lose")["id"] == neu["id"]  # derselbe Name noch einmal
    assert logik.kategorie_anlegen(sp, "Getränke")["id"] == "getraenke"  # gibt es schon fest
    w["zeilen"][-1]["kategorie"] = neu["id"]
    assert beleg.speichern(sp, b, w, abschliessen=True, haushalt=HAUSHALT, zeit=ZEIT)["ok"]
    assert beleg.pflegen(sp, _alle(sp), ZEIT) == ["d9"]
    fertig = _bon(sp, "d9")
    assert fertig["pruefung"]["stimmt"] and not any(q.get("unlesbar") for q in fertig["positionen"])
    assert fertig["positionen"][1]["name"] == "Äpfel lose" and 1.8 < fertig["kategorien"][neu["id"]] <= 2.0
    assert logik.kategorie_name(neu["id"]) == "Zeitungen & Lose"
    # Tags: je Kategorie, die größte zuerst; eigene Kategorien mit ihrem Namen
    tags = beleg.tags_fuer(sp, fertig)
    assert tags[0] == "Lebensmittel" and "Drogerie" in tags and "Zeitungen & Lose" in tags
    assert beleg.tags_setzen(sp, "drogerie", "Körperpflege, Drogerie")["tags"] == ["Körperpflege", "Drogerie"]
    assert "Körperpflege" in beleg.tags_fuer(sp, fertig)
    assert beleg.tags_setzen(sp, "drogerie", None)["tags"] == ["Drogerie"]


def test_meldungen_an_den_assistenten():
    sp = _sp()
    beleg.pflegen(sp, _alle(sp), ZEIT)  # d1 und d3 „alt“, d2 offen
    m = {x["bon"]: x for x in beleg.meldungen(sp, _alle(sp), 60)}
    assert m["d2"] == {"paperless_id": 102, "bon": "d2", "stand": "offen"}
    assert m["d1"]["stand"] == "abgeschlossen" and "tags" not in m["d1"]  # alt: an den Tags ändert sich nichts
    for x in m.values():
        beleg.gemeldet(sp, x)
    assert not beleg.meldungen(sp, _alle(sp), 60)
    b = _bon(sp, "d2")
    w = _werte(beleg.formular(sp, b))
    w["zeilen"][2]["kategorie"] = "lotto"
    assert beleg.speichern(sp, b, w, abschliessen=True, haushalt=HAUSHALT, zeit=ZEIT)["ok"]
    beleg.pflegen(sp, _alle(sp), ZEIT)
    neu = beleg.meldungen(sp, _alle(sp), 60)
    assert [x["bon"] for x in neu] == ["d2"] and neu[0]["stand"] == "abgeschlossen"
    assert neu[0]["tags"] == ["Lotto", "Lebensmittel"]


class Welt:
    def __init__(self) -> None:
        self.hass = ha_attrappe.FakeHass()
        for name in HAUSHALT:
            self.hass.states.setzen(f"person.{name.split()[0].lower()}", "home", {"friendly_name": name})
        self.dokumente = [{"id": bid, "einkauf": roh, "paperless_id": 100 + i, "titel": f"Kassenzettel {bid}",
                           "stand": "2026-12-15T10:00:00+01:00", "person": ""}
                          for i, (bid, roh) in enumerate(bons().items())]
        self.gemeldet: list[dict] = []
        d = self.hass.services
        d.async_register("pebs_assistent", "offene_dokumente", lambda c: {})
        d.async_register("pebs_assistent", "einkauf_belege", lambda c: {"ok": True, "dokumente": self.dokumente})
        d.async_register("pebs_assistent", "beleg_stand", self._stand)

    def _stand(self, call):
        self.gemeldet += copy.deepcopy(call.data["belege"])
        return {"ok": True, "ok_ids": [b["paperless_id"] for b in call.data["belege"]]}


def test_kern_formular_im_assistenten():
    async def ablauf():
        welt = Welt()
        kern = Kern(welt.hass, ha_attrappe.ConfigEntry(welt.hass))
        await kern.async_laden()
        await kern.aktualisieren("test")
        offen = await kern.async_dienst("assistent_offen", {})
        gruppe = next(g for g in offen["gruppen"] if g["key"] == "beleg")
        assert [g["key"] for g in offen["gruppen"]] == ["beleg", "doppelt"]
        assert [e["id"] for e in gruppe["eintraege"]] == ["beleg:d2"] and offen["beleg_listen"]["kategorien"]
        e = gruppe["eintraege"][0]
        assert e["beleg"]["zeilen"][2]["kategorie"] == "" and e["paperless_id"] == 101 and e["dokument"] == "d2"
        assert {m["paperless_id"]: m["stand"] for m in welt.gemeldet} == {100: "abgeschlossen", 101: "offen",
                                                                          102: "abgeschlossen"}
        assert kern.offen_anzahl() == 1 and kern.daten()["offen_beleg"] == 1
        # neue Kategorie direkt im Formular anlegen, dann speichern und abschließen
        neu = await kern.async_dienst("beleg", {"aktion": "kategorie_neu", "name": "Bastelkram"})
        assert neu["ok"] and any(k["wert"] == neu["id"] for k in neu["listen"]["kategorien"])
        w = {"kopf": dict(e["beleg"]["kopf"]), "rest": "", "zeilen": [dict(z) for z in e["beleg"]["zeilen"]]}
        w["zeilen"][2]["kategorie"] = neu["id"]
        welt.gemeldet.clear()
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "beleg", "id": "beleg:d2",
                                                                "aktion": "abschliessen", "werte": w})
        assert erg["ok"] and erg["abgeschlossen"] and "abgeschlossen" in erg["text"], erg
        assert welt.gemeldet == [{"paperless_id": 101, "stand": "abgeschlossen", "tags": ["Bastelkram", "Lebensmittel"]}]
        offen = await kern.async_dienst("assistent_offen", {})
        assert not next(g for g in offen["gruppen"] if g["key"] == "beleg")["eintraege"]
        # die Auswertung im Assistenten überschreibt den von Hand gespeicherten Beleg nicht
        welt.dokumente[1]["stand"] = "2026-12-30T10:00:00+01:00"
        welt.dokumente[1]["einkauf"]["positionen"][2]["name"] = "Etwas anderes"
        await kern.aktualisieren("test")
        geholt = await kern.async_dienst("beleg", {"aktion": "holen", "dokument": "d2"})
        assert geholt["ok"] and geholt["beleg"]["zeilen"][2]["name"] == "XY Spezial" and geholt["beleg"]["zu"]
        # jederzeit ändern: ein abgeschlossener Beleg mit falscher Summe kommt wieder
        w = {"kopf": dict(geholt["beleg"]["kopf"]), "rest": "", "zeilen": [dict(z) for z in geholt["beleg"]["zeilen"]]}
        w["kopf"]["summe"] = 9.07
        erg = await kern.async_dienst("beleg", {"aktion": "speichern", "paperless_id": 101, "werte": w})
        assert erg["ok"] and not erg["abgeschlossen"] and "Noch offen" in erg["text"]
        offen = await kern.async_dienst("assistent_offen", {})
        assert [x["id"] for x in next(g for g in offen["gruppen"] if g["key"] == "beleg")["eintraege"]] == ["beleg:d2"]
        assert welt.gemeldet[-1] == {"paperless_id": 101, "stand": "offen"}
        assert (await kern.async_dienst("beleg", {"aktion": "holen", "dokument": "gibtsnicht"}))["ok"] is False
        assert (await kern.async_dienst("beleg", {"aktion": "tags"}))["tags"]["lotto"] == ["Lotto"]

    asyncio.run(ablauf())
