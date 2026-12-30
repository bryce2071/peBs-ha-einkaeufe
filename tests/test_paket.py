"""Paket: Versionsnummern gleich, Dienste übersetzt, Übersetzungen gleich aufgebaut, Karte passt zur Integration."""

import json
import re

import yaml
from conftest import PAKET

from custom_components.pebs_einkaeufe.const import (
    DIENSTE, KATEGORIEN, KONTO_STANDARD, NUR_ANTWORT, TYPEN, ZAHLARTEN,
)

KARTE = PAKET / "frontend" / "pebs-einkaeufe-karte.js"


def test_versionen_gleich():
    manifest = json.loads((PAKET / "manifest.json").read_text())["version"]
    const = re.search(r'^VERSION: Final = "([^"]+)"', (PAKET / "const.py").read_text(), re.M).group(1)
    js = re.search(r'const VERSION = "([^"]+)"', KARTE.read_text()).group(1)
    assert manifest == const == js


def test_dienste_vollstaendig_und_uebersetzt():
    dienste = yaml.safe_load((PAKET / "services.yaml").read_text())
    assert set(dienste) == set(DIENSTE) and set(NUR_ANTWORT) <= set(DIENSTE)
    for sprache in ("de", "en"):
        t = json.loads((PAKET / "translations" / f"{sprache}.json").read_text())
        for name, inhalt in dienste.items():
            assert name in t["services"], (sprache, name)
            for feld in ((inhalt or {}).get("fields") or {}):
                assert feld in t["services"][name]["fields"], (sprache, name, feld)


def test_uebersetzungen_gleiche_schluessel_ohne_klammern():
    def schluessel(d, p=""):
        aus = set()
        for k, v in d.items():
            aus.add(p + k)
            if isinstance(v, dict):
                aus |= schluessel(v, p + k + ".")
        return aus

    def texte(x):
        if isinstance(x, dict):
            for v in x.values():
                yield from texte(v)
        elif isinstance(x, str):
            yield x

    de = json.loads((PAKET / "translations" / "de.json").read_text())
    en = json.loads((PAKET / "translations" / "en.json").read_text())
    assert schluessel(de) == schluessel(en)
    for t in (de, en):
        assert not [s for s in texte(t) if "{" in s or "}" in s]


def test_kategorien_eindeutig_mit_symbol_und_konto():
    ids = [k["id"] for k in KATEGORIEN]
    assert len(ids) == len(set(ids)) and ids[-1] == "sonstiges"
    assert all(k["icon"].startswith("mdi:") and k["bereich"] in ("lebensmittel", "haushalt", "sonstiges")
               for k in KATEGORIEN)
    assert set(KONTO_STANDARD) == set(ids)
    assert all(not v or v.count("/") == 1 for v in KONTO_STANDARD.values())
    assert "ware" in TYPEN and "karte" in ZAHLARTEN


def test_karte_nutzt_nur_vorhandene_dienste():
    js = KARTE.read_text()
    genutzt = set(re.findall(r'_dienst\("([a-z_]+)"', js)) | set(re.findall(r'_speichern\(knopf, "([a-z_]+)"', js))
    assert genutzt and genutzt <= set(DIENSTE), genutzt - set(DIENSTE)


def test_karte_kennt_die_kategorien_nicht_fest():
    """Die Karte bekommt die Kategorien von der Integration – keine eigene Liste, die auseinanderlaufen kann."""
    js = KARTE.read_text()
    for k in KATEGORIEN:
        if k["id"] not in ("sonstiges", "pfand"):
            assert f'"{k["name"]}"' not in js, k["name"]


def test_gemeinsame_bausteine_vollstaendig():
    """Die Bausteine, die in allen peBs-Karten gleich sind, sind da (Position halten, Rückmeldung, Aktualisieren, ✕,
    Markieren, Weitergeben) – und die Karte rollt nie selbst ganz nach oben."""
    js = KARTE.read_text()
    for baustein in ("class PebsPosition", "class PebsSpeichern", "class PebsAktualisieren", "class PebsLeeren",
                     "class PebsMarkieren", "class PebsWeitergeben"):
        assert baustein in js
    # Der gemeinsame Baustein „Auf- und Zuklappen“ (PebsKlappen) holt nach dem Zuklappen nur die Überschrift wieder ins
    # Bild, wenn sie hinausgeschoben war – die Karte selbst rollt weiter nie.
    a, e = js.find("class PebsKlappen"), js.find("Ende „Auf- und Zuklappen“")
    ohne_klappen = js[:a] + js[e:] if a >= 0 and e > a else js
    assert "PebsPosition.anbinden(this.shadowRoot)" in js and "scrollIntoView" not in ohne_klappen
    assert "class PebsKlappen" in js and "class PebsLeiste" in js
    assert "window.pebsEinkaeufe" in js and 'customElements.define(TAG' in js
