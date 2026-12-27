"""peBs-Verbund (ab 1.6.0): Kassenzettel zu Bezügen anderer Integrationen – erfundene Daten."""

from custom_components.pebs_einkaeufe import logik


def test_bezuege_und_suchen():
    b = {"id": "d1a2b3", "dok": "d1a2b3", "paperless_id": 77, "haendler": "Muster Markt", "haendler_key": "mustermarkt",
         "datum": "2026-11-20", "summe": 23.45, "anzahl": 9, "buchung": {"uid": "fg:abc"}}
    assert logik.verbund_bezuege(b) == ["dokument:d1a2b3", "paperless:77", "buchung:fg:abc", "haendler:mustermarkt"]
    t = logik.verbund_suchen([b], ["buchung:fg:abc"], "custom:k")
    assert [x["id"] for x in t] == ["d1a2b3"] and t[0]["titel"] == "Kassenzettel Muster Markt 23,45 €"
    assert t[0]["link"] == {"karte": "custom:k", "parameter": {"pebs_einkauf": "d1a2b3"}}
    assert t[0]["text"] == "20.11.2026 · 9 Artikel"
    assert logik.verbund_suchen([b], ["paperless:77"], "custom:k") and logik.verbund_suchen([b], ["dokument:D1A2B3"], "x")
    assert not logik.verbund_suchen([b], ["buchung:fg:xyz", "paperless:78"], "custom:k")
    # nachgeholter Bon aus Paperless: Kennung p<id>, ohne Dokument im Assistenten
    p = {"id": "p88", "paperless_id": 88, "haendler": "Muster", "datum": "2026-01-02", "summe": 1.0, "anzahl": 1}
    assert logik.verbund_bezuege(p) == ["paperless:88"]


def test_korrektur():
    """Ab 1.7.0: im peBs Assistenten zurücknehmen und wieder zählen."""
    b = {"id": "d1a2b3", "dok": "d1a2b3", "paperless_id": 77, "haendler": "Muster", "datum": "2026-11-20", "anzahl": 1}
    sp = {"bons": {"d1a2b3": b}, "hand": {}}
    stand, geaendert = logik.korrektur(sp, [b], {"paperless_id": 77}, "k")
    assert not geaendert and stand["annehmen"] == "lesen" and stand["posten"][0]["treffer"] == "d1a2b3"
    r, geaendert = logik.korrektur(sp, [b], {"paperless_id": 77, "id": "d1a2b3", "aktion": "weg"}, "k")
    assert r["ok"] and geaendert and sp["hand"]["d1a2b3"]["aus"]
    assert logik.korrektur(sp, [{**b, "aus": True}], {"dokument": "d1a2b3"}, "k")[0]["posten"][0]["weg"]
    assert logik.korrektur(sp, [b], {"paperless_id": 77, "id": "d1a2b3", "aktion": "zurueck"}, "k")[1]
    assert "aus" not in sp["hand"].get("d1a2b3", {})
    assert not logik.korrektur(sp, [b], {"paperless_id": 78, "id": "d1a2b3", "aktion": "weg"}, "k")[0]["ok"]
