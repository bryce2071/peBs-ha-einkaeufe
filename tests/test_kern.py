"""Home-Assistant-Teil mit Attrappen: Bons vom Assistenten holen, neu lesen, nachholen, Kontoauszüge, Entscheidungen."""

from __future__ import annotations

import asyncio
import copy

from conftest import BON_A, HAUSHALT, bons
import ha_attrappe

from custom_components.pebs_einkaeufe.kern import Kern


class Welt:
    """Erfundener Assistent und erfundene Kontoauszüge als Dienste."""

    def __init__(self) -> None:
        self.hass = ha_attrappe.FakeHass()
        for name in HAUSHALT:
            self.hass.states.setzen(f"person.{name.split()[0].lower()}", "home", {"friendly_name": name})
        self.dokumente = [{"id": bid, "einkauf": roh, "paperless_id": 100 + i, "titel": f"Kassenzettel {bid}",
                           "stand": "2026-12-15T10:00:00+01:00", "person": ""}
                          for i, (bid, roh) in enumerate(bons().items())]
        self.lesen: list[dict] = []
        self.auftraege: list[dict] = []
        self.zuordnung: dict = {}
        d = self.hass.services
        d.async_register("pebs_assistent", "offene_dokumente", lambda c: {})
        d.async_register("pebs_assistent", "einkauf_belege", lambda c: {"ok": True, "dokumente": self.dokumente})
        d.async_register("pebs_assistent", "werte_lesen", self._werte_lesen)
        d.async_register("pebs_assistent", "einkauf_nachholen", self._nachholen)
        d.async_register("pebs_kontoauszuege", "daten", self._konto)

    def _werte_lesen(self, call):
        if call.data.get("aktion") == "stand":
            return {"ok": True, "eintraege": copy.deepcopy(self.lesen)}
        self.auftraege.append(dict(call.data))
        return {"ok": True, "auftrag": f"q{len(self.auftraege)}"}

    def _nachholen(self, call):
        neu = [x for x in (201, 202) if x not in call.data.get("bekannte", [])]
        self.auftraege += [{"paperless_id": x} for x in neu]
        return {"ok": True, "gefunden": 2, "neu": neu, "rest": 0, "dokumenttyp": "Kassenzettel"}

    def _konto(self, call):
        return {"kategorien_namen": ["Drogerie/Haarshampoo", "Lebensmittel/Supermarkt"],
                "einkaeufe": {"zuordnung": self.zuordnung}}


def _kern(welt: Welt) -> Kern:
    return Kern(welt.hass, ha_attrappe.ConfigEntry(welt.hass))


def _alt(kern: Kern, key: str) -> dict:
    """Die einzelnen Fragen zu Kategorie und Summe (bis 1.13.0 eigene Gruppen unter „Zu entscheiden“) – seit 1.14.0
    steht dafür je Beleg ein Formular in der Gruppe „beleg“; die Antworten darauf nimmt assistent_entscheiden weiter."""
    from custom_components.pebs_einkaeufe import logik

    lesen = kern.hass.services.has_service("pebs_assistent", "werte_lesen")
    return {"eintraege": logik.entscheidungen(kern.sp, kern.bons, lesen_moeglich=lesen)[key]}


def test_bons_holen_rechnen_und_kontoauszuege():
    async def ablauf():
        welt = Welt()
        kern = _kern(welt)
        await kern.async_laden()
        ereignisse = []
        welt.hass.bus.async_listen("pebs_einkaeufe_neu", lambda e: ereignisse.append(e.data))
        welt.zuordnung = {"d1": {"uid": "fg:1", "datum": "2025-12-13", "konto": "Girokonto", "betrag": -10.65}}
        erg = await kern.aktualisieren("test")
        assert erg["ok"] and erg["neu"] == 3 and erg["bons"] == 3
        assert ereignisse == [{"bons": 3}]
        d = kern.daten()
        b1 = next(b for b in d["bons"] if b["id"] == "d1")
        assert b1["buchung"]["uid"] == "fg:1"
        assert "positionen" not in b1  # älter als 3 Monate – Positionen nur auf Wunsch
        assert "positionen" in next(b for b in d["bons"] if b["id"] == "d2")
        assert kern.daten({"ids": ["d1"], "nur_bons": True})["bons"][0]["positionen"]
        assert d["haushalt"] == sorted(HAUSHALT) and d["konto_namen"] == ["Drogerie/Haarshampoo",
                                                                           "Lebensmittel/Supermarkt"]
        # ohne Änderung kein neues Ereignis für die Kontoauszüge
        await kern.aktualisieren("test")
        assert len(ereignisse) == 1
        zeilen = (await kern.async_dienst("bons", {}))["bons"]
        assert {z["id"] for z in zeilen} == {"d1", "d2", "d3"}
        # ab 1.1.0 für peBs Kostenaufstellung: Artikel je Person (das Shampoo für Mia), mit der Buchung des Bons
        personen = await kern.async_dienst("personen", {})
        assert personen["ok"] and {b["id"] for b in personen["bons"]} == {"d1", "d2", "d3"}
        mit = [b for b in personen["bons"] if b["personen"]]
        assert [b["id"] for b in mit] == ["d1"] and mit[0]["personen"][0]["name"] == "Mia Muster"
        assert mit[0]["buchung"] == "fg:1"
        # ein Kassenzettel verschwindet aus dem Assistenten (z. B. gelöscht)
        welt.dokumente = welt.dokumente[1:]
        erg = await kern.aktualisieren("test")
        assert erg["weg"] == 1 and "d1" not in kern.sp["bons"]
        assert len(ereignisse) == 2

    asyncio.run(ablauf())


def test_neu_lesen_und_nachholen():
    async def ablauf():
        welt = Welt()
        roh = copy.deepcopy(BON_A)
        roh["positionen"].pop(0)  # eine Zeile fehlt – die Summe stimmt nicht
        welt.dokumente[0]["einkauf"] = roh
        kern = _kern(welt)
        await kern.async_laden()
        kern.sp["lesen"]["d1"] = {"status": "gescheitert"}  # von selbst hat es nicht geklappt
        await kern.aktualisieren("test")
        offen = await kern.async_dienst("assistent_offen", {})
        summe = _alt(kern, "summe")
        assert [e["id"] for e in summe["eintraege"]] == ["bon:d1"]
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "summe", "id": "bon:d1",
                                                                "aktion": "neu_lesen"})
        assert erg["ok"], erg
        auftrag = welt.auftraege[-1]
        assert auftrag["art"] == "einkauf" and auftrag["schluessel"] == "d1" and auftrag["paperless_id"] == 100
        # solange der Auftrag läuft, steht der Bon nicht mehr unter „Zu entscheiden“
        offen = await kern.async_dienst("assistent_offen", {})
        assert not _alt(kern, "summe")["eintraege"]
        # Claude hat den Bon mit Bildern gelesen – jetzt vollständig
        welt.lesen = [{"schluessel": "d1", "auftrag": "q1", "status": "beantwortet", "paperless_id": 100,
                       "beantwortet": "2026-12-17T19:40:00+01:00", "einkauf": copy.deepcopy(BON_A),
                       "antwort": "Alle Zeilen gelesen."}]
        await kern.aktualisieren("test")
        b1 = next(b for b in kern.bons if b["id"] == "d1")
        assert b1["pruefung"]["stimmt"] and b1["anzahl"] == 4
        # die ältere Auswertung im Assistenten überschreibt die neu gelesene Fassung nicht
        await kern.aktualisieren("test", teile={"dok"})
        assert next(b for b in kern.bons if b["id"] == "d1")["pruefung"]["stimmt"]
        # ältere Kassenzettel aus Paperless nachholen
        erg = await kern.async_dienst("nachholen", {})
        assert erg["ok"] and erg["neu"] == 2 and set(kern.sp["lesen"]) >= {"p201", "p202"}
        erg = await kern.async_dienst("nachholen", {})
        assert erg["neu"] == 0  # schon beauftragt
        welt.lesen.append({"schluessel": "p201", "auftrag": "q3", "status": "beantwortet", "paperless_id": 201,
                           "beantwortet": "2026-12-17T19:41:00+01:00", "einkauf": copy.deepcopy(BON_A)})
        await kern.aktualisieren("test", teile={"lesen"})
        assert kern.sp["bons"]["p201"]["quelle"] == "lesen" and not kern.sp["bons"]["p201"]["dok"]
        # ab Assistent 1.51.1 kommt die Kennung des Dokuments im Assistenten mit – auch für schon übernommene
        welt.lesen[-1]["dok"] = "d77"
        welt.lesen.append({"schluessel": "p202", "auftrag": "q4", "status": "beantwortet", "paperless_id": 202,
                           "beantwortet": "2026-12-17T19:42:00+01:00", "einkauf": copy.deepcopy(BON_A), "dok": "d78"})
        await kern.aktualisieren("test", teile={"lesen"})
        assert kern.sp["bons"]["p201"]["dok"] == "d77" and kern.sp["bons"]["p202"]["dok"] == "d78"
        assert next(b for b in kern.bons if b["id"] == "p202")["dok"] == "d78"

    asyncio.run(ablauf())


def test_dienste_aendern_und_entscheiden():
    async def ablauf():
        welt = Welt()
        kern = _kern(welt)
        await kern.async_laden()
        await kern.aktualisieren("test")
        offen = await kern.async_dienst("assistent_offen", {})
        kat = _alt(kern, "kategorie")["eintraege"]
        assert len(kat) == 1 and kat[0]["felder"][0]["typ"] == "auswahl"
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "kategorie", "id": kat[0]["id"],
                                                                "aktion": "kategorie",
                                                                "werte": {"kategorie": "haushalt"}})
        assert erg["ok"], erg
        offen = await kern.async_dienst("assistent_offen", {})
        assert not _alt(kern, "kategorie")["eintraege"]
        b2 = next(b for b in kern.daten()["bons"] if b["id"] == "d2")
        xy = next(q for q in b2["positionen"] if q["text"] == "XY SPEZIAL")
        assert xy["kategorie"] == "haushalt"
        erg = await kern.async_dienst("position", {"bon": "d2", "key": xy["key"], "fuer": "Anna"})
        assert erg["ok"]
        assert (await kern.async_dienst("bon", {"id": "d3", "aus": True}))["ok"]
        assert "d3" not in {z["id"] for z in (await kern.async_dienst("bons", {}))["bons"]}
        assert (await kern.async_dienst("konto_zuordnung", {"kategorie": "milch",
                                                             "konto": "Lebensmittel/Supermarkt"}))["ok"]
        k = await kern.async_dienst("kategorien", {})
        assert next(x for x in k["kategorien"] if x["id"] == "milch")["konto"] == "Lebensmittel/Supermarkt"
        assert (await kern.async_dienst("unbekannt", {}))["ok"] is False

    asyncio.run(ablauf())


def test_kontoauszuege_alt_oder_noch_nicht_ausgewertet():
    """Ältere peBs Kontoauszüge kennen den Teil „einkaeufe“ nicht (alt); neuere liefern ihn erst nach der nächsten
    Auswertung (None) – dann ist es nicht „zu alt“."""
    async def ablauf():
        welt = Welt()

        def alt(call):
            if "einkaeufe" in (call.data.get("teile") or []):
                raise ValueError("unbekannter Teil")
            return {"kategorien_namen": ["Lebensmittel/Supermarkt"]}

        welt.hass.services.async_register("pebs_kontoauszuege", "daten", alt)
        kern = _kern(welt)
        await kern.async_laden()
        await kern.aktualisieren("test")
        k = kern.stand["quellen"]["konto"]
        assert k["da"] and k["alt"] and not k["einkaeufe"]
        neu = {"kategorien_namen": ["Lebensmittel/Supermarkt"], "einkaeufe": None}
        welt.hass.services.async_register("pebs_kontoauszuege", "daten", lambda c: neu)
        await kern.aktualisieren("test")
        k = kern.stand["quellen"]["konto"]
        assert k["da"] and not k["alt"] and not k["einkaeufe"]

    asyncio.run(ablauf())


def test_unlesbare_zeile_benennen():
    """Ab 1.3.0: Im Assistenten Kategorie und Namen einer nicht lesbaren Zeile eintragen – mit Kassenzettel im Eintrag."""
    async def ablauf():
        welt = Welt()
        roh = {"haendler": "Discounter Muster", "datum": "2026-12-15", "summe": 3.08,
               "positionen": [{"text": "BANANE", "name": "Bananen", "preis": 0.89, "kategorie": "obst_gemuese"},
                              {"text": "(UNLESERLICHE ZEILE)", "name": "Unbekannter Artikel",
                               "preis": 2.19, "kategorie": ""}]}
        welt.dokumente.append({"id": "d7", "einkauf": roh, "paperless_id": 107, "titel": "Kassenzettel",
                               "stand": "2026-12-16T10:00:00+01:00", "person": ""})
        kern = _kern(welt)
        await kern.async_laden()
        kern.sp["lesen"]["d7"] = {"status": "beantwortet"}  # die Bilder hat Claude schon nachgelesen
        await kern.aktualisieren("test")
        offen = await kern.async_dienst("assistent_offen", {})
        kat = _alt(kern, "kategorie")
        gruppe = next(g for g in offen["gruppen"] if g["key"] == "beleg")  # ab 1.14.0: ein Formular je Beleg
        assert "Formular" in gruppe["text"] and "beleg:d7" in [x["id"] for x in gruppe["eintraege"]]
        e = next(x for x in kat["eintraege"] if x["id"].startswith("prod:d7:"))
        assert e["paperless_id"] == 107 and e["dokument"] == "d7"
        assert [f["key"] for f in e["felder"]] == ["name", "menge", "einzelpreis", "kategorie"]
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "kategorie", "id": e["id"],
                                                                "aktion": "kategorie",
                                                                "werte": {"kategorie": "obst_gemuese",
                                                                          "name": "Gurken"}})
        assert erg["ok"] and "Gurken" in erg["text"], erg
        offen = await kern.async_dienst("assistent_offen", {})
        kat = _alt(kern, "kategorie")["eintraege"]
        assert not [x for x in kat if x["id"].startswith("prod:d7:")]
        b7 = next(b for b in kern.daten()["bons"] if b["id"] == "d7")
        assert [q["name"] for q in b7["positionen"]] == ["Bananen", "Gurken"]

    asyncio.run(ablauf())


def test_zeile_ohne_namen_zuzaehlen_und_neu_lesen():
    """Ab 1.4.0: Im Assistenten „Noch 1 × …“ (Zeile ohne Namen geht im Artikel auf), über den Dienst „position“ mit
    dazu wieder trennen, „Claude neu lesen lassen“ mit eigenem Hinweis an Claude."""
    async def ablauf():
        welt = Welt()
        roh = {"haendler": "Discounter Muster", "datum": "2026-12-15", "summe": 2.87,
               "hinweis": "Eine Position fehlt im Text (evtl. zweite Packung Fruchtgummi).",
               "positionen": [{"text": "BANANE", "name": "Bananen", "preis": 0.89, "kategorie": "obst_gemuese"},
                              {"text": "FRUCHTGUMMI", "name": "Fruchtgummi Muster", "preis": 0.99,
                               "kategorie": "suesses"},
                              {"text": "(nicht lesbare Position, 7 %)", "name": "Nicht lesbarer Artikel",
                               "preis": 0.99, "kategorie": ""}]}
        welt.dokumente.append({"id": "d7", "einkauf": roh, "paperless_id": 107, "titel": "Kassenzettel",
                               "stand": "2026-12-16T10:00:00+01:00", "person": ""})
        kern = _kern(welt)
        await kern.async_laden()
        kern.sp["lesen"]["d7"] = {"status": "beantwortet"}  # die Bilder hat Claude schon nachgelesen
        await kern.aktualisieren("test")

        async def eintrag():
            offen = await kern.async_dienst("assistent_offen", {})
            kat = _alt(kern, "kategorie")
            return kat, next((x for x in kat["eintraege"] if x["id"].startswith("prod:d7:")), None)

        kat, e = await eintrag()
        assert [a["key"] for a in e["aktionen"]] == ["dazu:fruchtgummi#1", "kategorie", "neu_lesen", "so_lassen"]
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "kategorie", "id": e["id"],
                                                                "aktion": "dazu:fruchtgummi#1"})
        assert erg["ok"] and "2 Stück für 1,98 €" in erg["text"], erg
        assert (await eintrag())[1] is None
        b7 = next(b for b in kern.daten()["bons"] if b["id"] == "d7")
        assert [(q["name"], q["menge"], q["preis"]) for q in b7["positionen"]] == [("Bananen", 1, 0.89),
                                                                                   ("Fruchtgummi Muster", 2, 1.98)]
        # wieder trennen über den Dienst der Karte
        key = e["id"].split(":", 2)[2]
        erg = await kern.async_dienst("position", {"bon": "d7", "key": key, "dazu": ""})
        assert erg["ok"], erg
        _kat, e = await eintrag()
        assert e is not None
        # neu lesen lassen: Auftrag an den Assistenten mit Hinweis zur Zeile ohne Namen; der Eintrag wartet
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "kategorie", "id": e["id"],
                                                                "aktion": "neu_lesen"})
        assert erg["ok"], erg
        auftrag = welt.auftraege[-1]
        assert auftrag["schluessel"] == "d7" and auftrag["paperless_id"] == 107
        assert "0,99 €" in auftrag["hinweis"] and "„2 x“" in auftrag["hinweis"]
        assert (await eintrag())[1] is None

    asyncio.run(ablauf())


def test_doppelte_kassenzettel_entscheiden():
    """Ab 1.2.0: derselbe Einkauf zweimal (Papierbon und eBon) – im Assistenten und über den Dienst entscheiden."""
    async def ablauf():
        welt = Welt()
        ebon = copy.deepcopy(BON_A)
        ebon.update(haendler="REWE", uhrzeit="18:12")
        welt.dokumente.append({"id": "d9", "einkauf": ebon, "paperless_id": 109, "titel": "eBon",
                               "stand": "2026-12-16T10:00:00+01:00", "person": ""})
        kern = _kern(welt)
        await kern.async_laden()
        await kern.aktualisieren("test")
        d = kern.daten()
        assert d["doppelt"] == [["d1", "d9"]] and d["offen_doppelt"] == 1
        offen = await kern.async_dienst("assistent_offen", {})
        doppelt = next(g for g in offen["gruppen"] if g["key"] == "doppelt")["eintraege"]
        assert [e["id"] for e in doppelt] == ["doppelt:d1,d9"]
        # „Diesen behalten“ an der Zeile des eBons
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "doppelt", "id": "doppelt:d1,d9#d9",
                                                                "aktion": "behalten"})
        assert erg["ok"], erg
        d = kern.daten()
        assert d["doppelt"] == [] and next(b for b in d["bons"] if b["id"] == "d1")["doppelt_von"] == "d9"
        # der doppelte fällt auch für peBs Kontoauszüge und die Kostenaufstellung heraus
        assert "d1" not in {z["id"] for z in (await kern.async_dienst("bons", {}))["bons"]}
        assert "d1" not in {z["id"] for z in (await kern.async_dienst("personen", {}))["bons"]}
        # wieder mitzählen – dann ist er wieder „doppelt?“; über den Dienst als verschiedene Einkäufe merken
        assert (await kern.async_dienst("bon", {"id": "d1", "aus": False}))["ok"]
        assert kern.daten()["doppelt"] == [["d1", "d9"]]
        erg = await kern.async_dienst("doppelt", {"ids": ["d1", "d9"], "aktion": "verschieden"})
        assert erg["ok"] and kern.daten()["doppelt"] == []
        # Vorschlag aus dem Assistenten (ohne Zeile): der erste der Gruppe bleibt
        kern.sp["verschieden"].clear()
        await kern._nach_aenderung()
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "doppelt", "id": "doppelt:d1,d9",
                                                                "aktion": "behalten"})
        assert erg["ok"] and next(b for b in kern.daten()["bons"] if b["id"] == "d9")["doppelt_von"] == "d1"

    asyncio.run(ablauf())


def test_sichere_dublette_nur_meldung():
    """Ab 1.8.0: von selbst aussortiert, nur gemeldet; „Zurückholen“ über den Assistenten hält auch nach dem Neulesen."""
    async def ablauf():
        welt = Welt()
        welt.dokumente.append({"id": "d9", "einkauf": copy.deepcopy(BON_A), "paperless_id": 109, "titel": "eBon",
                               "stand": "2026-12-16T10:00:00+01:00", "person": ""})
        kern = _kern(welt)
        await kern.async_laden()
        await kern.aktualisieren("test")
        assert next(b for b in kern.daten()["bons"] if b["id"] == "d9")["aus"]
        r = await kern.async_dienst("assistent_offen", {})
        assert [m["id"] for m in r["meldungen"]] == ["d9"]
        assert next(g for g in r["gruppen"] if g["key"] == "doppelt")["eintraege"] == []
        erg = await kern.async_dienst("assistent_entscheiden", {"gruppe": "meldung", "id": "d9", "aktion": "zurueck"})
        assert erg["ok"]
        await kern.aktualisieren("test")
        assert not next(b for b in kern.daten()["bons"] if b["id"] == "d9")["aus"]
        assert (await kern.async_dienst("assistent_offen", {}))["meldungen"] == []

    asyncio.run(ablauf())


def test_selbst_mit_bildern_nachlesen():
    """Ab 1.11.0: Ein Bon mit nicht lesbaren Zeilen geht einmal von selbst an Claude; bis zur Antwort keine Frage. Kommt
    keine, stehen die Zeilen nach SELBST_LESEN_H doch zum Eintragen da – mit Stückzahl und Einzelpreis."""
    async def ablauf():
        welt = Welt()
        roh = {"haendler": "Laden Muster", "datum": "2026-12-15", "summe": 4.0,
               "positionen": [{"text": "(nicht lesbar)", "name": "Nicht lesbar", "preis": 4.0, "kategorie": ""}]}
        welt.dokumente.append({"id": "d7", "einkauf": roh, "paperless_id": 107, "titel": "Kassenzettel",
                               "stand": "2026-12-16T10:00:00+01:00", "person": ""})
        kern = _kern(welt)
        await kern.async_laden()
        await kern.aktualisieren("test")
        await kern.aktualisieren("test")
        assert [a["schluessel"] for a in welt.auftraege].count("d7") == 1

        async def eintrag():
            offen = await kern.async_dienst("assistent_offen", {})
            kat = _alt(kern, "kategorie")["eintraege"]
            return next((x for x in kat if x["id"].startswith("prod:d7:")), None)

        assert await eintrag() is None
        st = await kern.async_dienst("bon_stand", {"paperless_ids": [107]})
        assert st["bons"]["107"]["liest_neu"] and st["bons"]["107"]["unlesbar"]
        kern.sp["lesen"]["d7"]["seit"] = "2026-01-01T00:00:00+01:00"
        await kern.aktualisieren("test")
        e = await eintrag()
        assert e and [a["schluessel"] for a in welt.auftraege].count("d7") == 1
        erg = await kern.async_dienst("assistent_entscheiden", {
            "gruppe": "kategorie", "id": e["id"], "aktion": "kategorie",
            "werte": {"kategorie": "haushalt", "name": "Kerze", "menge": 2, "einzelpreis": 2.0}})
        assert erg["ok"] and "2 × 2,00 €" in erg["text"], erg
        st = await kern.async_dienst("bon_stand", {"paperless_ids": [107]})
        assert st["bons"]["107"]["unlesbar"] == [] and st["bons"]["107"]["stimmt"]

    asyncio.run(ablauf())
