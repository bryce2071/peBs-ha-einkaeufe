"""Reine Logik ohne Home Assistant: Bons prüfen, Produkte erkennen, aufteilen, Preise vergleichen, auswerten.

Ein Bon kommt vom peBs Assistenten (Feld „einkauf“ der Auswertung eines Kassenzettels, gelesen von Claude) bzw. aus
einem Auftrag „Werte lesen“ (ältere Kassenzettel aus Paperless). Hier wird daraus:

- je Position ein **Produkt** (lernende Zuordnung: dieselbe Bonzeile im selben Laden ist immer dasselbe Produkt),
- eine **Kategorie** (Reihenfolge: von dir an der Position › am Produkt › von Claude) und eine **Person**,
- der **Grundpreis** (€/kg, €/l, €/Stück) für den Preisvergleich – je Produkt über die Zeit und je Sorte zwischen Läden,
- die **Aufteilung** des Bons auf die Kategorien in peBs Kontoauszüge (die Buchung wird dort entsprechend aufgeteilt),
- Auswertungen (Monate, Kategorien, Personen, Läden, persönliche Teuerung) und Einträge für „Zu entscheiden“.

Alles hier arbeitet auf einfachen Dicts und ist mit ``python -m pytest tests`` ohne Home Assistant testbar.
"""

from __future__ import annotations

from collections import Counter
from datetime import date, timedelta
import hashlib
from itertools import combinations
import math
import re
from typing import Any

from .const import (
    DAZU_MAX_STUECK,
    DAZU_TOLERANZ,
    DAZU_VORSCHLAEGE,
    EINHEITEN,
    INHALT_EINHEITEN,
    KATEGORIE_IDS,
    KATEGORIEN,
    REST_MAX,
    VERMERK_IDS,
    KONTO_HAUPT_EINKAUF,
    KONTO_STANDARD,
    KONTO_UNTER_NICHT, LOTTO_NAME,
    MAX_POSITIONEN,
    DOPPELT_MINUTEN,
    DUBLETTEN_MELDUNGEN_MAX,
    SICHER_ANTEIL,
    SICHER_MINUTEN,
    SICHER_PREISE,
    SUMME_TOLERANZ,
    TYPEN,
    ZAHLARTEN,
    ZU_ENTSCHEIDEN_MAX,
)

# ---------------------------------------------------------------- Hilfen


def txt(wert: Any, laenge: int = 200) -> str:
    """Text in einer Zeile, gekürzt."""
    if wert is None:
        return ""
    return " ".join(str(wert).split())[:laenge]


def kurz(wert: Any, laenge: int) -> str:
    """Ab 1.4.1: Text in einer Zeile, an einer Wortgrenze gekürzt – mit „…“, nie mitten im Wort."""
    t = txt(wert, 100_000)
    if len(t) <= laenge:
        return t
    return t[:laenge].rsplit(" ", 1)[0].rstrip(",;:–- ") + " …"


def r2(x: float) -> float:
    return round(float(x) + 0.0, 2)


def zahl(wert: Any) -> float | None:
    """Zahl aus Zahl oder Text („1.234,56“, „3,49“, „-0,25“, „3.49“) – None, wenn nicht lesbar."""
    if isinstance(wert, bool) or wert is None:
        return None
    if isinstance(wert, (int, float)):
        return float(wert) if math.isfinite(float(wert)) else None
    s = str(wert).strip().replace("€", "").replace("EUR", "").replace(" ", "").replace("−", "-").replace("–", "-")
    if not s:
        return None
    if "," in s:
        s = s.replace(".", "").replace(",", ".")
    try:
        x = float(s)
    except ValueError:
        return None
    return x if math.isfinite(x) else None


def datum_iso(wert: Any) -> str:
    """JJJJ-MM-TT oder „“."""
    s = str(wert or "").strip()[:10]
    try:
        return date.fromisoformat(s).isoformat()
    except ValueError:
        return ""


def tage(a: str, b: str) -> int:
    return (date.fromisoformat(b) - date.fromisoformat(a)).days


def plus_tage(iso: str, n: int) -> str:
    return (date.fromisoformat(iso) + timedelta(days=n)).isoformat()


def monat(iso: str) -> str:
    return iso[:7]


def monat_plus(m: str, n: int) -> str:
    j, mo = int(m[:4]), int(m[5:7]) - 1 + n
    return f"{j + mo // 12:04d}-{mo % 12 + 1:02d}"


_UMLAUTE = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss", "é": "e", "è": "e", "à": "a", "ç": "c"})


def norm(text: Any) -> str:
    """Klein, Umlaute ausgeschrieben, nur Buchstaben, Ziffern und einzelne Leerzeichen."""
    s = str(text or "").lower().translate(_UMLAUTE)
    s = re.sub(r"(\d),(\d)", r"\1.\2", s)  # 3,5 % = 3.5 %
    s = re.sub(r"[^a-z0-9.%]+", " ", s)
    return " ".join(s.split())


def schluessel(text: Any, laenge: int = 60) -> str:
    """Kompakter Schlüssel ohne Leerzeichen und Zeichen – „JA H-MILCH 3,5% 1L“ → „jahmilch3.5%1l“."""
    return norm(text).replace(" ", "")[:laenge]


def kurz_id(*teile: Any, laenge: int = 10) -> str:
    return hashlib.sha1("|".join(str(t) for t in teile).encode()).hexdigest()[:laenge]


def euro(x: float | None) -> str:
    if x is None:
        return "–"
    s = f"{abs(x):,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
    return f"{'−' if x < 0 else ''}{s} €"


def datum_de(iso: str) -> str:
    return f"{iso[8:10]}.{iso[5:7]}.{iso[:4]}" if len(iso) >= 10 else iso


# ---------------------------------------------------------------- Läden

# Bekannte Ketten: Schlüssel → (Anzeigename, Wörter im Kontoauszug). Unbekannte Läden: die markanten Wörter des Namens.
KETTEN: dict[str, tuple[str, tuple[str, ...]]] = {
    "rewe": ("REWE", ("rewe",)), "lidl": ("Lidl", ("lidl",)), "aldisued": ("Aldi Süd", ("aldi",)),
    "aldinord": ("Aldi Nord", ("aldi",)), "aldi": ("Aldi", ("aldi",)), "edeka": ("Edeka", ("edeka", "e center")),
    "kaufland": ("Kaufland", ("kaufland",)), "netto": ("Netto", ("netto",)), "penny": ("Penny", ("penny",)),
    "norma": ("Norma", ("norma",)), "dm": ("dm", ("dm drogerie", "dm fil", "dm-drogerie", "dm ")),
    "rossmann": ("Rossmann", ("rossmann",)), "mueller": ("Müller", ("mueller", "muller")),
    "globus": ("Globus", ("globus",)), "marktkauf": ("Marktkauf", ("marktkauf",)), "real": ("real", ("real ",)),
    "hornbach": ("Hornbach", ("hornbach",)), "obi": ("OBI", ("obi ",)), "bauhaus": ("Bauhaus", ("bauhaus",)),
    "toom": ("toom", ("toom",)), "hagebau": ("hagebau", ("hagebau",)), "fressnapf": ("Fressnapf", ("fressnapf",)),
    "tedi": ("TEDi", ("tedi",)), "action": ("Action", ("action",)), "ikea": ("IKEA", ("ikea",)),
    "mediamarkt": ("MediaMarkt", ("media markt", "mediamarkt")), "saturn": ("Saturn", ("saturn",)),
    "tegut": ("tegut", ("tegut",)), "alnatura": ("Alnatura", ("alnatura",)), "denns": ("denn's", ("denns",)),
    "budni": ("Budni", ("budni",)), "nahkauf": ("nahkauf", ("nahkauf",)), "hit": ("HIT", ("hit markt",)),
}
_RECHTSFORM = re.compile(r"\b(gmbh|ag|kg|ohg|e ?k|co|se|mbh|markt|maerkte|filiale|fil|vertriebs|handels|"
                         r"handel|zentrale|deutschland|stiftung|ug)\b")
_ALLGEMEIN = {"baeckerei", "metzgerei", "getraenke", "getraenkemarkt", "supermarkt", "drogerie", "apotheke", "kiosk",
              "shop", "store", "laden", "der", "die", "das", "und", "am", "im", "zum", "zur", "von", "bei"}


def haendler_schluessel(name: Any) -> str:
    """Schlüssel eines Ladens: bekannte Ketten einheitlich („REWE Markt GmbH“ → rewe), sonst die markanten Wörter."""
    n = norm(name)
    kompakt = n.replace(" ", "")
    if kompakt.startswith("aldi"):
        return "aldisued" if "sued" in kompakt or "süd" in kompakt else "aldinord" if "nord" in kompakt else "aldi"
    for k in KETTEN:
        if k in ("aldi", "aldisued", "aldinord"):
            continue
        if kompakt == k or n.split(" ")[0] == k or (len(k) >= 4 and kompakt.startswith(k)):
            return k
    rest = _RECHTSFORM.sub(" ", n)
    woerter = [w for w in rest.split() if len(w) >= 2]
    return "".join(woerter)[:40] or kompakt[:40] or "unbekannt"


def haendler_name(name: Any, key: str) -> str:
    if key in KETTEN:
        return KETTEN[key][0]
    return txt(name, 60) or key


def haendler_woerter(name: Any, key: str) -> list[str]:
    """Woran man den Laden im Kontoauszug erkennt (klein, Umlaute ausgeschrieben)."""
    if key in KETTEN:
        return list(KETTEN[key][1])
    rest = _RECHTSFORM.sub(" ", norm(name))
    return [w for w in rest.split() if len(w) >= 4 and w not in _ALLGEMEIN][:3]


# ---------------------------------------------------------------- Bon prüfen (vom Assistenten)

_ZEIT = re.compile(r"^([01]?\d|2[0-3])[:.]([0-5]\d)")


def _einheit(wert: Any, erlaubt: tuple[str, ...]) -> str:
    s = norm(wert).replace(" ", "")
    s = {"stueck": "stk", "st": "stk", "x": "stk", "pck": "stk", "packung": "stk", "liter": "l", "gramm": "g",
         "kilogramm": "kg", "milliliter": "ml", "meter": "m", "cl": "cl"}.get(s, s)
    return s if s in erlaubt else ""


_EIGEN_ID = re.compile(r"e_[a-z0-9_]{1,40}")


def kat_ok(kid: Any, sp: dict[str, Any] | None = None) -> bool:
    """Gibt es die Kategorie – fest (const.KATEGORIEN) oder von dir angelegt (sp["kategorien"], ab 1.14.0)?"""
    return kid in KATEGORIE_IDS or (isinstance(kid, str) and kid in ((sp or {}).get("kategorien") or {}))


_GERATEN = re.compile(r"\blaut (?:datei|titel|notiz)|\b(?:vermutlich|wohl|moeglicherweise|eventuell)\b")


def geraten(name: Any) -> bool:
    """Ab 1.15.1: Vermutung statt Bezeichnung („… laut Dateiname wohl …“)? Feste Regel des Nutzers: In einer Zeile steht
    nur, was dort zu lesen ist – ein geratener Name gilt nicht, dann bleibt der gedruckte Text."""
    return bool(_GERATEN.search(norm(name)))


def position_sauber(roh: Any, nr: int) -> dict[str, Any] | None:
    """Eine Position des Bons – None, wenn sie nichts kostet und keinen Text hat."""
    if not isinstance(roh, dict):
        return None
    preis = zahl(roh.get("preis"))
    text = txt(roh.get("text"), 80)
    name = txt(roh.get("name"), 80)
    if geraten(name):  # ab 1.15.1
        name = "" if text else "(nicht lesbar)"
    name = name or text
    # ab 1.15.0: Jede Zeile des Belegs bleibt an ihrem Platz – auch wenn nur der Text oder nur der Preis zu lesen
    # war. Ohne Preis: 0 mit ``preis_fehlt`` (das Formular zeigt die Preisfelder leer), ohne Text: „(nicht lesbar)“.
    preis_fehlt = preis is None or bool(roh.get("preis_fehlt"))
    if preis is None and not (text or name):
        return None
    if preis is None:
        preis = 0.0
    if not (text or name):
        text = name = "(nicht lesbar)"
    if abs(preis) > 100_000:
        return None
    typ = norm(roh.get("typ")) or "ware"
    if typ in ("leergut", "pfandrueckgabe", "pfandbon"):
        typ = "pfand"
    if typ not in TYPEN:
        typ = "ware"
    menge = zahl(roh.get("menge"))
    einheit = _einheit(roh.get("einheit"), EINHEITEN) or "stk"
    if menge is None or menge <= 0 or menge > 10_000:
        menge = 1.0
    inhalt = zahl(roh.get("inhalt"))
    inhalt_einheit = _einheit(roh.get("inhalt_einheit"), (*INHALT_EINHEITEN, "cl"))
    if inhalt_einheit == "cl" and inhalt:
        inhalt, inhalt_einheit = inhalt * 10, "ml"
    if not inhalt or inhalt <= 0 or inhalt > 100_000 or not inhalt_einheit:
        inhalt, inhalt_einheit = None, ""
    kategorie = norm(roh.get("kategorie")).replace(" ", "_")
    p: dict[str, Any] = {
        "nr": nr, "text": text or name, "name": name, "sorte": txt(roh.get("sorte"), 60), "menge": round(menge, 3),
        "einheit": einheit, "preis": r2(preis), "typ": typ,
        # eigene Kategorien („e_…“, ab 1.14.0) prüft bon_aufbereiten – hier fehlt der Speicher
        "kategorie": kategorie if kategorie in KATEGORIE_IDS or _EIGEN_ID.fullmatch(kategorie) else
        ("pfand" if typ == "pfand" else ""),
        "konto": txt(roh.get("konto"), 80), "fuer": txt(roh.get("fuer"), 60),
    }
    if inhalt:
        p["inhalt"], p["inhalt_einheit"] = round(inhalt, 3), inhalt_einheit
    rabatt = zahl(roh.get("rabatt"))
    if rabatt:
        p["rabatt"] = r2(abs(rabatt))
    if preis_fehlt:
        p["preis_fehlt"] = True
        p["preis"] = 0.0
    return p


def bon_sauber(roh: Any) -> tuple[dict[str, Any] | None, list[str]]:
    """Feld „einkauf“ (vom Assistenten) prüfen und bereinigen. Rückgabe (Bon, Hinweise) – None, wenn unbrauchbar."""
    if not isinstance(roh, dict):
        return None, ["„einkauf“ ist kein Objekt."]
    hinweise: list[str] = []
    positionen = []
    for nr, x in enumerate(roh.get("positionen") or [], start=1):
        if len(positionen) >= MAX_POSITIONEN:
            hinweise.append(f"Mehr als {MAX_POSITIONEN} Positionen – der Rest fehlt.")
            break
        p = position_sauber(x, nr)
        if p is not None:
            positionen.append(p)
    summe = zahl(roh.get("summe"))
    if summe is None:
        summe = r2(sum(p["preis"] for p in positionen)) if positionen else None
        if summe is not None:
            hinweise.append("Summe fehlte – aus den Positionen gerechnet.")
    if not positionen or summe is None:
        return None, hinweise + ["Keine lesbaren Positionen."]
    zahlung = []
    for z in roh.get("zahlung") or []:
        if not isinstance(z, dict):
            continue
        art = norm(z.get("art")).replace(" ", "")
        art = {"ec": "karte", "girocard": "karte", "kreditkarte": "karte", "debitkarte": "karte", "kartenzahlung":
               "karte", "applepay": "karte", "googlepay": "karte", "bargeld": "bar", "guthaben": "gutschein",
               "pfandbon": "gutschein", "bonus": "gutschein", "coupon": "gutschein"}.get(art, art)
        betrag = zahl(z.get("betrag"))
        if betrag is None or art not in ZAHLARTEN:
            continue
        zahlung.append({"art": art, "betrag": r2(betrag)})
    uhrzeit = ""
    if m := _ZEIT.match(str(roh.get("uhrzeit") or "").strip()):
        uhrzeit = f"{int(m.group(1)):02d}:{m.group(2)}"
    sicherheit = norm(roh.get("sicherheit"))
    bon = {
        "haendler": txt(roh.get("haendler"), 60), "filiale": txt(roh.get("filiale"), 80),
        "datum": datum_iso(roh.get("datum")), "uhrzeit": uhrzeit, "summe": r2(summe), "zahlung": zahlung,
        "positionen": positionen, "sicherheit": sicherheit if sicherheit in ("hoch", "mittel", "niedrig") else "mittel",
        "hinweis": txt(roh.get("hinweis"), 300),
    }
    # ab 1.14.0 (Belegformular): MwSt., Netto, Brutto, Zahlungsvermerk und der Text, den die Auswertung nicht braucht
    for feld in ("mwst", "netto", "brutto"):
        x = zahl(roh.get(feld))
        if x is not None and abs(x) < 1_000_000:
            bon[feld] = r2(x)
    vermerk = norm(roh.get("vermerk")).replace(" ", "_")
    if vermerk in VERMERK_IDS:
        bon["vermerk"] = vermerk
    rest = str(roh.get("rest") or "").strip()[:REST_MAX]
    if rest:
        bon["rest"] = rest
    if not bon["haendler"]:
        hinweise.append("Laden fehlt.")
    return bon, hinweise


def summe_pruefen(bon: dict[str, Any], hand: dict[str, Any] | None = None) -> dict[str, Any]:
    """Stimmt die Summe der Positionen mit dem Bon überein? hand: von dir eingetragene Zeilen (ab 1.11.0)."""
    positionen = bon.get("positionen") or []
    s = r2(sum(p["preis"] for p in (mit_hand(positionen, hand) if hand else positionen)))
    diff = r2((bon.get("summe") or 0) - s)
    return {"positionen": s, "differenz": diff, "stimmt": abs(diff) <= SUMME_TOLERANZ}


# ---------------------------------------------------------------- Speicher

def speicher_leer() -> dict[str, Any]:
    return {"bons": {}, "hand": {}, "produkte": {}, "zuordnungen": {}, "kat_konto": {}, "einstellungen": {},
            "nachholen": {}, "lesen": {}, "buchungen": {}, "entschieden": {}, "verschieden": {},
            # ab 1.14.0: eigene Kategorien und der Stand je Beleg (Belegformular im peBs Assistenten, beleg.py)
            "kategorien": {}, "beleg": {}}


def speicher_sauber(roh: Any) -> dict[str, Any]:
    sp = speicher_leer()
    if isinstance(roh, dict):
        for k, leer in list(sp.items()):
            if isinstance(roh.get(k), type(leer)):
                sp[k] = roh[k]
    return sp


# ---------------------------------------------------------------- Positionen: Schlüssel, Produkte, Grundpreis

def positions_schluessel(positionen: list[dict[str, Any]]) -> list[str]:
    """Stabiler Schlüssel je Position: Text + wievielte Zeile mit diesem Text (übersteht neues Auslesen)."""
    gesehen: dict[str, int] = {}
    aus = []
    for p in positionen:
        t = schluessel(p.get("text") or p.get("name"), 40) or "x"
        gesehen[t] = gesehen.get(t, 0) + 1
        aus.append(f"{t}#{gesehen[t]}")
    return aus


def zuordnung_schluessel(haendler_key: str, text: Any) -> str:
    return f"{haendler_key}|{schluessel(text, 60)}"


# Bonzeilen, die Claude nicht lesen konnte – nur der Preis stimmt (z. B. „(nicht lesbare Zeile)“)
_UNLESBAR = re.compile(r"(?:nicht|schlecht|kaum|schwer) (?:lesbar|erkennbar|entzifferbar)|unlesbar|unleserlich")


SELBST_LESEN_GRUND = (
    "Beim ersten Lesen waren Zeilen nicht lesbar oder die Summe passte nicht. Lies jede Zeile mit den Bildern nach "
    "(Bezeichnung, Stückzahl, Einzelpreis) und achte auf Mengen („2 x“). Jede Zeile des Bons ist eine Position an ihrer "
    "Stelle; Text und Preis einer Position stammen aus derselben Zeile. Trag „(nicht lesbar)“ nur für eine Zeile ein, "
    "die auf dem Bon steht und auch im Bild nicht zu lesen ist – mit ihrem Betrag und an ihrer Stelle in der Reihenfolge.")


def unlesbar(p: dict[str, Any]) -> bool:
    """Ab 1.3.0: Platzhalter für eine nicht lesbare Bonzeile? Solche Zeilen bekommen kein gemeinsames Produkt und keine
    gelernte Zuordnung – jede ist ein anderer Artikel. Was es war, sagst du im Assistenten (Name und Kategorie)."""
    return bool(_UNLESBAR.search(norm(p.get("text"))) or _UNLESBAR.search(norm(p.get("name"))))


def mit_hand(positionen: list[dict[str, Any]], hand: dict[str, Any] | None) -> list[dict[str, Any]]:
    """Ab 1.11.0: Positionen mit der Stückzahl und dem Betrag, die du an einer nicht lesbaren Zeile eingetragen hast.
    Der gespeicherte Bon bleibt, wie Claude ihn gelesen hat."""
    aus = []
    for key, p in zip(positions_schluessel(positionen), positionen, strict=False):
        h = (hand or {}).get(key) or {}
        werte = {k: h[k] for k in ("menge", "preis") if isinstance(h.get(k), (int, float))}
        aus.append({**p, **werte} if werte else p)
    return aus


def dazu_stueck(a: dict[str, Any] | None, z: dict[str, Any] | None) -> int:
    """Ab 1.4.0: Wie viele Stück von Artikel z der Betrag der Zeile ohne Namen a ist – 0, wenn es nicht passt. Passt
    nur zu einem Artikel mit Stückzahl, und nur ein ganzes Vielfaches seines Stückpreises (meist eine übersehene
    Menge wie „2 x“)."""
    if not a or not z or a is z or a.get("typ") != "ware" or z.get("typ") != "ware":
        return 0
    if not unlesbar(a) or unlesbar(z) or z.get("einheit") != "stk":
        return 0
    menge, preis_z, preis_a = z.get("menge") or 0, z.get("preis") or 0, a.get("preis") or 0
    if menge <= 0 or preis_z <= 0 or preis_a <= 0:
        return 0
    einzel = preis_z / menge
    n = round(preis_a / einzel)
    return n if 1 <= n <= DAZU_MAX_STUECK and abs(preis_a - n * einzel) <= DAZU_TOLERANZ else 0


def _dazu_aufloesen(positionen: list[dict[str, Any]], keys: list[str], dazu: Any
                    ) -> tuple[set[str], dict[str, list[tuple[str, dict[str, Any], int]]]]:
    """Ab 1.4.0: Von dir zugezählte Zeilen ohne Namen (hand[bon]["dazu"]: Zeile → Artikel). Rückgabe (Schlüssel, die
    wegfallen, {Artikel: [(Zeile, Position, Stück)]}). Was nicht mehr passt (z. B. nach neuem Lesen), zählt nicht."""
    weg: set[str] = set()
    zusatz: dict[str, list[tuple[str, dict[str, Any], int]]] = {}
    if not isinstance(dazu, dict) or not dazu:
        return weg, zusatz
    nach_key = dict(zip(keys, positionen, strict=False))
    for von, nach in dazu.items():
        a, z = nach_key.get(von), nach_key.get(str(nach))
        n = dazu_stueck(a, z)
        if n:
            weg.add(von)
            zusatz.setdefault(str(nach), []).append((von, a, n))
    return weg, zusatz


def _dazu_kandidaten(positionen: list[dict[str, Any]], q: dict[str, Any], hinweis: Any = "") -> list[dict[str, Any]]:
    """Ab 1.4.0: Artikel desselben Bons, zu denen der Betrag der Zeile ohne Namen q passt. Zuerst, was Claudes Notiz
    zum Bon nennt, dann weniger Stück, dann die nächste Zeile davor."""
    if q not in positionen:
        return []
    i = positionen.index(q)
    woerter = set(norm(hinweis).split())
    aus = []
    for j, x in enumerate(positionen):
        n = dazu_stueck(q, x)
        if not n:
            continue
        genannt = any(len(w) >= 4 and w in woerter for w in norm(x.get("name")).split())
        abstand = i - j if j < i else j - i + 0.5
        menge = round((x.get("menge") or 0) + n, 3)
        aus.append(((not genannt, n, abstand), {"key": x["key"], "name": x.get("name") or x.get("text") or "",
                                                 "stueck": n, "menge": menge, "preis": r2(x["preis"] + q["preis"])}))
    aus.sort(key=lambda t: t[0])
    return [k for _r, k in aus]


def _pos_produkt(sp: dict[str, Any], hk: str, p: dict[str, Any], h: dict[str, Any]) -> str | None:
    """Produkt einer Position: von Hand gewählt › gelernte Zuordnung (Laden + Bonzeile) – nicht lesbare Zeilen nur von
    Hand."""
    if h.get("produkt"):
        return produkt_ziel(sp, h["produkt"])
    if unlesbar(p):
        return None
    return produkt_ziel(sp, sp["zuordnungen"].get(zuordnung_schluessel(hk, p["text"])))


def _produkt_anlegen(sp: dict[str, Any], p: dict[str, Any], datum: str, haendler_key: str) -> str:
    basis = schluessel(p.get("name") or p.get("text"), 60) or "x"
    pid = "p" + kurz_id(basis, laenge=10)
    n = 1
    while pid in sp["produkte"] and schluessel(sp["produkte"][pid].get("name"), 60) != basis:
        n += 1
        pid = "p" + kurz_id(basis, n, laenge=10)
    if pid not in sp["produkte"]:
        prod: dict[str, Any] = {"name": p.get("name") or p.get("text"), "sorte": p.get("sorte") or "",
                                "kategorie": p.get("kategorie") or "sonstiges", "angelegt": datum,
                                "laden": haendler_key}
        if p.get("inhalt"):
            prod["inhalt"], prod["inhalt_einheit"] = p["inhalt"], p["inhalt_einheit"]
        sp["produkte"][pid] = prod
    return pid


def produkt_ziel(sp: dict[str, Any], pid: str | None) -> str | None:
    """Zusammengeführte Produkte folgen ihrem Ziel (höchstens 10 Schritte, gegen Kreise)."""
    for _ in range(10):
        if not pid:
            return None
        prod = sp["produkte"].get(pid)
        if prod is None:
            return None
        if not prod.get("zu"):
            return pid
        pid = prod["zu"]
    return pid


def produkte_lernen(sp: dict[str, Any], bon_id: str) -> int:
    """Jeder Ware-Position eines Bons ein Produkt zuordnen – über die gelernte Zuordnung (Laden + Bonzeile), sonst
    über den Namen, sonst neu anlegen – und die Zuordnung merken. Ändert ``sp``; Rückgabe: neu angelegte Produkte."""
    bon = sp["bons"].get(bon_id)
    if not bon:
        return 0
    hk = bon.get("haendler_key") or haendler_schluessel(bon.get("haendler"))
    hand = (sp["hand"].get(bon_id) or {}).get("positionen") or {}
    namen = {schluessel(x.get("name"), 60): pid for pid, x in sp["produkte"].items() if not x.get("zu")}
    neu = 0
    for key, p in zip(positions_schluessel(bon["positionen"]), bon["positionen"], strict=False):
        if p["typ"] != "ware" or (hand.get(key) or {}).get("produkt") or unlesbar(p):
            continue
        zk = zuordnung_schluessel(hk, p["text"])
        pid = produkt_ziel(sp, sp["zuordnungen"].get(zk))
        if pid is None:
            pid = namen.get(schluessel(p.get("name"), 60))
            pid = produkt_ziel(sp, pid)
        if pid is None:
            vorher = len(sp["produkte"])
            pid = _produkt_anlegen(sp, p, bon.get("datum") or "", hk)
            neu += len(sp["produkte"]) - vorher
            namen[schluessel(p.get("name"), 60)] = pid
        prod = sp["produkte"][pid]
        # Kategorie und Konto von Claude ergänzen, solange du am Produkt nichts festgelegt hast
        if not prod.get("kategorie_hand") and prod.get("kategorie") in ("", "sonstiges", None) and \
                p.get("kategorie") not in ("", "sonstiges", None):
            prod["kategorie"] = p["kategorie"]
        if p.get("konto") and not prod.get("konto_claude") and not prod.get("konto"):
            prod["konto_claude"] = p["konto"]
        if p.get("sorte") and not prod.get("sorte"):
            prod["sorte"] = p["sorte"]
        if p.get("inhalt") and not prod.get("inhalt"):
            prod["inhalt"], prod["inhalt_einheit"] = p["inhalt"], p["inhalt_einheit"]
        sp["zuordnungen"][zk] = pid
    return neu


_BASIS = {"g": ("kg", 0.001), "kg": ("kg", 1.0), "ml": ("l", 0.001), "l": ("l", 1.0), "stk": ("stk", 1.0),
          "m": ("m", 1.0)}


def grundpreis(preis: float, menge: float, einheit: str, inhalt: float | None, inhalt_einheit: str
               ) -> tuple[float, str] | None:
    """€ je kg, l, Stück oder Meter – None, wenn die Menge nicht bekannt ist."""
    if einheit in ("kg", "l") and menge > 0:
        return preis / menge, einheit
    if inhalt and inhalt_einheit in _BASIS and menge > 0:
        basis, faktor = _BASIS[inhalt_einheit]
        menge_basis = menge * inhalt * faktor
        if menge_basis > 0:
            return preis / menge_basis, basis
    return None


# ---------------------------------------------------------------- Bon aufbereiten (ohne den Speicher zu ändern)

def konto_namen_einkauf(namen: list[str]) -> list[str]:
    """Kategorien aus peBs Kontoauszüge, die für einzelne Artikel in Frage kommen (für Claude und die Karte)."""
    nicht = re.compile(KONTO_UNTER_NICHT, re.IGNORECASE)
    aus = []
    for n in namen:
        haupt, _, unter = str(n).partition("/")
        if haupt.strip().lower() in KONTO_HAUPT_EINKAUF and unter and not nicht.search(unter):
            aus.append(str(n))
    return sorted(set(aus), key=str.lower)


def _person(name: Any, haushalt: list[str]) -> str:
    n = txt(name, 60)
    if not n:
        return ""
    for h in haushalt:
        if norm(h) == norm(n) or norm(h).split(" ")[0] == norm(n).split(" ")[0]:
            return h
    return ""


def konto_fuer(kategorie: str, sp: dict[str, Any]) -> str:
    """Kategorie in peBs Kontoauszüge für eine Kategorie der Positionen (deine Zuordnung vor dem Standard)."""
    return str(sp["kat_konto"].get(kategorie) or KONTO_STANDARD.get(kategorie, ""))


def bon_aufbereiten(bon_id: str, sp: dict[str, Any], *, konto_namen: list[str] | None = None,
                    haushalt: list[str] | None = None) -> dict[str, Any] | None:
    """Ein Bon mit allem, was Karte, Auswertung und peBs Kontoauszüge brauchen (Produkte, Kategorien, Personen,
    Grundpreise, Rabatte verteilt, Aufteilung) – ändert ``sp`` nicht."""
    bon = sp["bons"].get(bon_id)
    if not bon:
        return None
    haushalt = haushalt or []
    bekannte_konten = set(konto_namen or [])
    hand_bon = sp["hand"].get(bon_id) or {}
    hand = hand_bon.get("positionen") or {}
    hk = bon.get("haendler_key") or haendler_schluessel(bon.get("haendler"))
    bon_person = _person(hand_bon["fuer"], haushalt) if isinstance(hand_bon.get("fuer"), str) else \
        _person(bon.get("person"), haushalt)
    aus_pos = []
    keys = positions_schluessel(bon["positionen"])
    # ab 1.4.0: Zeilen ohne Namen, die du einem Artikel zugezählt hast, gehen in ihm auf (Betrag und Stückzahl)
    weg, zusatz = _dazu_aufloesen(bon["positionen"], keys, hand_bon.get("dazu"))
    for key, p in zip(keys, mit_hand(bon["positionen"], hand), strict=False):
        if key in weg:
            continue
        h = hand.get(key) or {}
        q: dict[str, Any] = {"key": key, **p}
        if key in zusatz:
            for von, a, n in zusatz[key]:
                q["preis"] = r2(q["preis"] + a["preis"])
                q["menge"] = round(q["menge"] + n, 3)
            q["dazu"] = [{"key": von, "preis": a["preis"], "stueck": n} for von, a, n in zusatz[key]]
        pid = None
        prod: dict[str, Any] = {}
        if p["typ"] == "ware":
            pid = _pos_produkt(sp, hk, p, h)
            prod = sp["produkte"].get(pid) or {} if pid else {}
            if unlesbar(p):
                q["unlesbar"] = True  # ab 1.3.0: Platzhalter – ohne Produkt, bis du ihm eins gibst
        q["produkt"] = pid or ""
        if prod:
            q["name"] = prod.get("name") or q["name"]
            q["sorte"] = prod.get("sorte") or q.get("sorte") or ""
            if not q.get("inhalt") and prod.get("inhalt"):
                q["inhalt"], q["inhalt_einheit"] = prod["inhalt"], prod.get("inhalt_einheit") or ""
        # Kategorie: von dir an der Position › von dir am Produkt (gilt für alle Käufe) › am Produkt (zuerst von
        # Claude, damit dasselbe Produkt immer gleich zählt) › von Claude › Sonstiges
        if kat_ok(h.get("kategorie"), sp):
            q["kategorie"], q["kategorie_von"] = h["kategorie"], "hand"
        elif kat_ok(prod.get("kategorie"), sp) and prod.get("kategorie_hand"):
            q["kategorie"], q["kategorie_von"] = prod["kategorie"], "produkt_hand"
        elif kat_ok(prod.get("kategorie"), sp) and prod["kategorie"] != "sonstiges":
            q["kategorie"], q["kategorie_von"] = prod["kategorie"], "produkt"
        elif kat_ok(p.get("kategorie"), sp):
            q["kategorie_von"] = "claude"
            if p["kategorie"] == "sonstiges" and p["typ"] == "ware" and \
                    re.search(LOTTO_NAME, f"{p.get('text') or ''} {q.get('name') or ''}", re.IGNORECASE):
                q["kategorie"] = "lotto"
        else:
            q["kategorie"], q["kategorie_von"] = ("pfand" if p["typ"] == "pfand" else "sonstiges"), ""
        if p["typ"] == "pfand":
            q["kategorie"], q["kategorie_von"] = "pfand", "typ"
        # Kategorie im Konto: von dir am Produkt › von Claude (nur, wenn die Kategorie die von Claude ist und es die
        # Kategorie im Konto gibt) › deine Zuordnung der Kategorie › Standard
        def bekannt(k: Any) -> str:
            return k if k and (not bekannte_konten or k in bekannte_konten) else ""
        claude_konto = bekannt(p.get("konto")) or bekannt(prod.get("konto_claude"))
        if prod.get("konto"):
            q["konto"], q["konto_von"] = prod["konto"], "produkt"
        elif claude_konto and p["typ"] == "ware" and q["kategorie_von"] in ("claude", "produkt") and \
                q["kategorie"] == (p.get("kategorie") or prod.get("kategorie")):
            q["konto"], q["konto_von"] = claude_konto, "claude"
        else:
            q["konto"], q["konto_von"] = konto_fuer(q["kategorie"], sp), "kategorie"
        # Person: von dir › am Produkt › von Claude › für wen der ganze Bon ist › Familie („“)
        if isinstance(h.get("fuer"), str):
            q["fuer"], q["fuer_von"] = _person(h["fuer"], haushalt), "hand"
        elif prod.get("fuer"):
            q["fuer"], q["fuer_von"] = _person(prod["fuer"], haushalt), "produkt"
        elif _person(p.get("fuer"), haushalt):
            q["fuer"], q["fuer_von"] = _person(p.get("fuer"), haushalt), "claude"
        else:
            q["fuer"], q["fuer_von"] = bon_person, "bon" if bon_person else ""
        if p["typ"] == "ware" and q["menge"] > 0 and q["einheit"] == "stk":
            q["einzelpreis"] = r2(q["preis"] / q["menge"])
        aus_pos.append(q)
    # ab 1.4.0: zu welchem Artikel passt der Betrag einer Zeile ohne Namen (für Karte und „Zu entscheiden“)?
    for q in aus_pos:
        if q.get("unlesbar") and not q["produkt"]:
            q["kandidaten"] = _dazu_kandidaten(aus_pos, q, bon.get("hinweis"))
    # Rabatte auf den ganzen Einkauf anteilig auf die Waren verteilen (Pfand bleibt, wie es ist)
    rabatt = sum(q["preis"] for q in aus_pos if q["typ"] == "rabatt")
    waren = [q for q in aus_pos if q["typ"] == "ware" and q["preis"] > 0]
    basis = sum(q["preis"] for q in waren)
    for q in aus_pos:
        q["netto"] = q["preis"] if q["typ"] != "rabatt" else 0.0
    if rabatt and basis > 0:
        verteilt = 0.0
        for q in waren:
            anteil = r2(rabatt * q["preis"] / basis)
            q["netto"] = r2(q["preis"] + anteil)
            verteilt += anteil
        if waren and abs(r2(rabatt - verteilt)) >= 0.01:  # Rundung auf die größte Position
            groesste = max(waren, key=lambda x: x["preis"])
            groesste["netto"] = r2(groesste["netto"] + rabatt - verteilt)
    elif rabatt:  # nichts zum Verteilen – als eigener Posten in der Kategorie „sonstiges“
        for q in aus_pos:
            if q["typ"] == "rabatt":
                q["netto"] = q["preis"]
    for q in aus_pos:
        if q["typ"] == "ware":
            gp = grundpreis(q["netto"], q["menge"], q["einheit"], q.get("inhalt"), q.get("inhalt_einheit") or "")
            if gp is not None and gp[0] > 0:
                q["grundpreis"], q["grund_einheit"] = round(gp[0], 4), gp[1]
    pruefung = summe_pruefen(bon, hand)
    summe = bon["summe"]
    # Aufteilung auf Kategorien im Konto (Rest: Positionen, die nicht lesbar waren – bleibt in der Kategorie der
    # Buchung)
    je_konto: dict[str, float] = {}
    je_kat: dict[str, float] = {}
    je_person: dict[str, float] = {}
    for q in aus_pos:
        if q["typ"] == "rabatt" and q["netto"] == 0:
            continue
        je_konto[q["konto"]] = je_konto.get(q["konto"], 0.0) + q["netto"]
        je_kat[q["kategorie"]] = je_kat.get(q["kategorie"], 0.0) + q["netto"]
        if q["typ"] == "ware":
            je_person[q["fuer"]] = je_person.get(q["fuer"], 0.0) + q["netto"]
    rest = r2(summe - sum(je_konto.values()))
    if abs(rest) >= 0.01:
        je_konto[""] = je_konto.get("", 0.0) + rest
    zahlung = bon.get("zahlung") or []
    karte = r2(sum(z["betrag"] for z in zahlung if z["art"] == "karte"))
    bar = r2(sum(z["betrag"] for z in zahlung if z["art"] == "bar"))
    gutschein = r2(sum(z["betrag"] for z in zahlung if z["art"] == "gutschein"))
    sonst = r2(sum(z["betrag"] for z in zahlung if z["art"] == "sonstiges"))
    if not zahlung:  # nichts erkannt: was bezahlt wurde, kam wohl per Karte (sonst passt keine Buchung)
        karte = summe
    return {
        "id": bon_id, "quelle": bon.get("quelle") or "", "dok": bon.get("dok") or "",
        "paperless_id": bon.get("paperless_id"), "titel": bon.get("titel") or "",
        "haendler": haendler_name(bon.get("haendler"), hk), "haendler_key": hk, "filiale": bon.get("filiale") or "",
        "datum": bon.get("datum") or "", "uhrzeit": bon.get("uhrzeit") or "", "summe": summe,
        "karte": karte, "bar": bar, "gutschein": gutschein, "sonstiges": sonst, "zahlung": zahlung,
        "positionen": aus_pos, "anzahl": sum(1 for q in aus_pos if q["typ"] == "ware"),
        "pruefung": pruefung, "sicherheit": bon.get("sicherheit") or "", "hinweis": bon.get("hinweis") or "",
        "person": bon_person, "aus": bool(hand_bon.get("aus")), "summe_ok": bool(hand_bon.get("summe_ok")),
        "doppelt_von": str(hand_bon.get("doppelt_von") or "") if hand_bon.get("aus") else "",
        "doppelt_auto": bool(hand_bon.get("doppelt_auto")) if hand_bon.get("aus") else False,
        "notiz": hand_bon.get("notiz") or "", "stand": bon.get("stand") or "",
        "aufteilung": [{"kategorie": k, "betrag": r2(v)} for k, v in sorted(je_konto.items(), key=lambda x: -x[1])
                       if abs(v) >= 0.005],
        "kategorien": {k: r2(v) for k, v in je_kat.items()},
        "personen": {k: r2(v) for k, v in je_person.items()},
        "woerter": haendler_woerter(bon.get("haendler"), hk),
        "buchung": sp["buchungen"].get(bon_id) or None,
        # ab 1.14.0: Kopf des Belegformulars
        "mwst": bon.get("mwst"), "netto_summe": bon.get("netto"), "brutto": bon.get("brutto"),
        "vermerk": bon.get("vermerk") or "", "rest": bon.get("rest") or "",
    }


def alle_aufbereiten(sp: dict[str, Any], *, konto_namen: list[str] | None = None,
                     haushalt: list[str] | None = None) -> list[dict[str, Any]]:
    """Alle Bons, neueste zuerst."""
    aus = []
    for bid in sp["bons"]:
        b = bon_aufbereiten(bid, sp, konto_namen=konto_namen, haushalt=haushalt)
        if b is not None:
            aus.append(b)
    aus.sort(key=lambda b: (b["datum"], b["uhrzeit"], b["id"]), reverse=True)
    return aus


# ---------------------------------------------------------------- Für peBs Kontoauszüge

def bons_fuer_konto(bons: list[dict[str, Any]], ab: str = "") -> list[dict[str, Any]]:
    """Je Bon, was peBs Kontoauszüge zum Zuordnen und Aufteilen braucht (ohne Positionen im Einzelnen)."""
    aus = []
    for b in bons:
        if b["aus"] or not b["datum"] or (ab and b["datum"] < ab):
            continue
        namen = [q["name"] for q in b["positionen"] if q["typ"] == "ware"]
        aus.append({
            "id": b["id"], "haendler": b["haendler"], "woerter": b["woerter"], "datum": b["datum"],
            "uhrzeit": b["uhrzeit"], "summe": b["summe"], "karte": b["karte"], "bar": b["bar"],
            "gutschein": b["gutschein"], "aufteilung": b["aufteilung"], "anzahl": b["anzahl"],
            "artikel": namen[:40], "mehr": max(0, len(namen) - 40), "dok": b["dok"], "paperless_id": b["paperless_id"],
            "stimmt": b["pruefung"]["stimmt"] or b["summe_ok"],
        })
    return aus


# ---------------------------------------------------------------- Für peBs Kostenaufstellung (ab 1.1.0)

def personen_fuer_kosten(bons: list[dict[str, Any]], ab: str = "") -> list[dict[str, Any]]:
    """Je Bon die Artikel, die einer bestimmten Person gelten (nicht der Familie) – je Person in Teilen nach Kategorie
    und Kategorie im Konto (die Kostenaufstellung ordnet danach ihre Kategorie zu und kürzt Beleg bzw. Buchung desselben
    Bons um genau diese Artikel – bei einer aufgeteilten Buchung den Teil mit derselben Kategorie im Konto, deshalb auch
    die ganze ``aufteilung`` wie für peBs Kontoauszüge). Bons, die nicht mitzählen, fehlen; Bons ohne Artikel für eine
    Person kommen mit leerer Liste – so weiß die Kostenaufstellung, dass der Kassenzettel gelesen ist (ein Beleg „für“
    eine Person zählt dort dann nur mit den Artikeln, die wirklich für sie sind)."""
    aus = []
    for b in bons:
        if b["aus"] or not b["datum"] or (ab and b["datum"] < ab):
            continue
        je: dict[str, dict[str, Any]] = {}
        for q in b["positionen"]:
            if q["typ"] != "ware" or not q.get("fuer") or abs(q.get("netto") or 0) < 0.005:
                continue
            p = je.setdefault(q["fuer"], {"name": q["fuer"], "betrag": 0.0, "teile": {}})
            t = p["teile"].setdefault((q["kategorie"], q["konto"]), {
                "kategorie": q["kategorie"], "name": kategorie_name(q["kategorie"]), "konto": q["konto"], "betrag": 0.0,
                "artikel": [], "von": []})
            t["betrag"] += q["netto"]
            if len(t["artikel"]) < 30:
                t["artikel"].append({"name": q["name"], "betrag": r2(q["netto"])})
            if q.get("fuer_von") and q["fuer_von"] not in t["von"]:
                t["von"].append(q["fuer_von"])
            p["betrag"] += q["netto"]
        bu = b.get("buchung") or {}
        aus.append({
            "id": b["id"], "dok": b["dok"], "paperless_id": b["paperless_id"], "datum": b["datum"],
            "haendler": b["haendler"], "summe": b["summe"], "karte": b["karte"],
            "buchung": str(bu.get("uid") or ""), "buchung_betrag": bu.get("betrag"),
            "aufteilung": [dict(x) for x in b["aufteilung"]],
            "personen": [{"name": p["name"], "betrag": r2(p["betrag"]),
                          "teile": [{**t, "betrag": r2(t["betrag"])} for t in p["teile"].values()]}
                         for p in je.values()],
        })
    return aus


# ---------------------------------------------------------------- Auswertung

def _kaeufe(bons: list[dict[str, Any]]) -> dict[str, list[dict[str, Any]]]:
    """Je Produkt alle Käufe (älteste zuerst)."""
    je: dict[str, list[dict[str, Any]]] = {}
    for b in sorted(bons, key=lambda x: (x["datum"], x["uhrzeit"])):
        if b["aus"] or not b["datum"]:
            continue
        for q in b["positionen"]:
            if q["typ"] != "ware" or not q.get("produkt") or q["netto"] <= 0:
                continue
            je.setdefault(q["produkt"], []).append({
                "datum": b["datum"], "bon": b["id"], "laden": b["haendler"], "laden_key": b["haendler_key"],
                "menge": q["menge"], "einheit": q["einheit"], "preis": q["netto"], "einzelpreis": q.get("einzelpreis"),
                "grundpreis": q.get("grundpreis"), "grund_einheit": q.get("grund_einheit") or "",
            })
    return je


def _vergleichswert(kaeufe: list[dict[str, Any]]) -> tuple[str, str]:
    """Welcher Preis ist vergleichbar? „grund“ (alle haben einen Grundpreis derselben Einheit) oder „stueck“."""
    einheiten = {k["grund_einheit"] for k in kaeufe if k.get("grundpreis")}
    if len(einheiten) == 1 and all(k.get("grundpreis") for k in kaeufe):
        return "grund", next(iter(einheiten))
    if all(k.get("einzelpreis") for k in kaeufe):
        return "stueck", "stk"
    if einheiten and len(einheiten) == 1:
        return "grund", next(iter(einheiten))
    return "stueck", "stk"


def _wert(k: dict[str, Any], art: str) -> float | None:
    return k.get("grundpreis") if art == "grund" else k.get("einzelpreis")


def produkte_auswerten(sp: dict[str, Any], bons: list[dict[str, Any]], heute: str) -> list[dict[str, Any]]:
    """Je Produkt: Käufe, Ausgaben, letzter Preis gegenüber dem davor und dem Durchschnitt, günstigster Kauf."""
    je = _kaeufe(bons)
    seit12 = plus_tage(heute, -365)
    aus = []
    for pid, kaeufe in je.items():
        prod = sp["produkte"].get(pid) or {}
        art, einheit = _vergleichswert(kaeufe)
        werte = [(k, _wert(k, art)) for k in kaeufe]
        werte = [(k, w) for k, w in werte if w]
        letzter = kaeufe[-1]
        eintrag: dict[str, Any] = {
            "id": pid, "name": prod.get("name") or "", "sorte": prod.get("sorte") or "",
            "kategorie": prod.get("kategorie") or "sonstiges", "kategorie_hand": bool(prod.get("kategorie_hand")),
            "konto": prod.get("konto") or "", "fuer": prod.get("fuer") or "",
            "inhalt": prod.get("inhalt"), "inhalt_einheit": prod.get("inhalt_einheit") or "",
            "anzahl": len(kaeufe), "summe": r2(sum(k["preis"] for k in kaeufe)),
            "summe_12m": r2(sum(k["preis"] for k in kaeufe if k["datum"] >= seit12)),
            "erster": kaeufe[0]["datum"], "letzter": letzter["datum"], "laden": letzter["laden"],
            "laeden": sorted({k["laden"] for k in kaeufe}), "vergleich": art, "einheit": einheit,
            "verlauf": [{"datum": k["datum"], "laden": k["laden"], "bon": k["bon"], "preis": k["preis"],
                         "menge": k["menge"], "mengeneinheit": k["einheit"], "wert": round(w, 4) if w else None}
                        for k, w in [(k, _wert(k, art)) for k in kaeufe]][-60:],
        }
        if werte:
            eintrag["wert"] = round(werte[-1][1], 4)
            eintrag["schnitt"] = round(sum(w for _k, w in werte) / len(werte), 4)
            gk, gw = min(werte, key=lambda x: x[1])
            eintrag["guenstigst"] = {"wert": round(gw, 4), "datum": gk["datum"], "laden": gk["laden"]}
            tk, tw = max(werte, key=lambda x: x[1])
            eintrag["teuerst"] = {"wert": round(tw, 4), "datum": tk["datum"], "laden": tk["laden"]}
            if len(werte) >= 2:
                vk, vw = werte[-2]
                eintrag["vorher"] = {"wert": round(vw, 4), "datum": vk["datum"], "laden": vk["laden"]}
                eintrag["aenderung"] = round(werte[-1][1] / vw - 1, 4) if vw else None
            erster = werte[0][1]
            if len(werte) >= 2 and erster:
                eintrag["seit_erstem"] = round(werte[-1][1] / erster - 1, 4)
        aus.append(eintrag)
    aus.sort(key=lambda x: (-x["summe_12m"], -x["anzahl"], x["name"].lower()))
    return aus


def sorten_auswerten(bons: list[dict[str, Any]], sp: dict[str, Any], heute: str) -> list[dict[str, Any]]:
    """Je Sorte (z. B. „H-Milch 3,5 %“): Grundpreis je Laden in den letzten 12 Monaten – wo ist es am günstigsten?"""
    seit = plus_tage(heute, -365)
    je: dict[str, dict[str, Any]] = {}
    for b in bons:
        if b["aus"] or b["datum"] < seit:
            continue
        for q in b["positionen"]:
            if q["typ"] != "ware" or not q.get("grundpreis") or not q.get("sorte"):
                continue
            sk = schluessel(q["sorte"], 60)
            s = je.setdefault(sk, {"sorte": q["sorte"], "einheiten": {}, "produkte": set()})
            e = s["einheiten"].setdefault(q["grund_einheit"], {})
            laden = e.setdefault(b["haendler"], {"werte": [], "letzter": ""})
            laden["werte"].append(q["grundpreis"])
            laden["letzter"] = max(laden["letzter"], b["datum"])
            s["produkte"].add(q.get("produkt") or "")
    aus = []
    for sk, s in je.items():
        einheit, laeden = max(s["einheiten"].items(), key=lambda x: sum(len(v["werte"]) for v in x[1].values()))
        zeilen = [{"laden": n, "schnitt": round(sum(v["werte"]) / len(v["werte"]), 4), "min": round(min(v["werte"]), 4),
                   "anzahl": len(v["werte"]), "letzter": v["letzter"]} for n, v in laeden.items()]
        zeilen.sort(key=lambda z: z["schnitt"])
        aus.append({"id": sk, "sorte": s["sorte"], "einheit": einheit, "laeden": zeilen,
                    "anzahl": sum(z["anzahl"] for z in zeilen),
                    "produkte": sorted(p for p in s["produkte"] if p)})
    # zuerst die, bei denen es etwas zu vergleichen gibt (mehrere Läden), dann die häufigsten
    aus.sort(key=lambda x: (-(len(x["laeden"]) > 1), -x["anzahl"], x["sorte"].lower()))
    return aus


def teuerung(produkte: list[dict[str, Any]], heute: str) -> dict[str, Any]:
    """Persönliche Teuerung: Preis der zuletzt gekauften Produkte (letzte 3 Monate) gegenüber dem Preis desselben
    Produkts etwa ein Jahr davor (± 2 Monate), gewichtet mit den Ausgaben der letzten 12 Monate."""
    seit = plus_tage(heute, -92)
    paare = []
    for p in produkte:
        verlauf = [v for v in p["verlauf"] if v.get("wert")]
        neu = [v for v in verlauf if v["datum"] >= seit]
        if not neu:
            continue
        p_neu = sum(v["wert"] for v in neu) / len(neu)
        ref = plus_tage(neu[-1]["datum"], -365)
        alt = [v for v in verlauf if abs(tage(v["datum"], ref)) <= 61]
        if not alt:
            continue
        p_alt = sum(v["wert"] for v in alt) / len(alt)
        if p_alt <= 0:
            continue
        paare.append({"id": p["id"], "name": p["name"], "alt": round(p_alt, 4), "neu": round(p_neu, 4),
                      "aenderung": round(p_neu / p_alt - 1, 4), "gewicht": max(p["summe_12m"], 0.01),
                      "einheit": p["einheit"], "vergleich": p["vergleich"]})
    aus: dict[str, Any] = {"produkte": len(paare), "mindestens": 5}
    if len(paare) >= 5:
        gesamt = sum(x["gewicht"] for x in paare)
        aus["rate"] = round(sum(x["gewicht"] * (1 + x["aenderung"]) for x in paare) / gesamt - 1, 4)
    paare.sort(key=lambda x: -x["aenderung"])
    aus["teurer"] = [x for x in paare if x["aenderung"] > 0.005][:8]
    aus["billiger"] = [x for x in reversed(paare) if x["aenderung"] < -0.005][:8]
    return aus


def _zeitraeume(heute: str) -> dict[str, tuple[str, str]]:
    j = int(heute[:4])
    m = heute[:7]
    vor = monat_plus(m, -1)
    return {"monat": (f"{m}-01", heute), "vormonat": (f"{vor}-01", plus_tage(f"{m}-01", -1)),
            "jahr": (f"{j}-01-01", heute), "vorjahr": (f"{j - 1}-01-01", f"{j - 1}-12-31"),
            "12m": (plus_tage(heute, -365), heute), "alle": ("0000-01-01", heute)}


def auswerten(sp: dict[str, Any], bons: list[dict[str, Any]], heute: str) -> dict[str, Any]:
    """Zahlen für die Karte: Monate (24), Zeiträume mit Kategorien, Personen und Läden, Produkte, Sorten, Teuerung."""
    zaehlen = [b for b in bons if not b["aus"] and b["datum"]]
    m_jetzt = heute[:7]
    monate_liste = [monat_plus(m_jetzt, -i) for i in range(23, -1, -1)]
    monate = {m: {"monat": m, "summe": 0.0, "bons": 0, "kategorien": {}} for m in monate_liste}
    for b in zaehlen:
        m = monate.get(b["datum"][:7])
        if m is None:
            continue
        m["summe"] += b["summe"]
        m["bons"] += 1
        for k, v in b["kategorien"].items():
            m["kategorien"][k] = m["kategorien"].get(k, 0.0) + v
    for m in monate.values():
        m["summe"] = r2(m["summe"])
        m["kategorien"] = {k: r2(v) for k, v in m["kategorien"].items()}
    zeitraeume = {}
    for name, (von, bis) in _zeitraeume(heute).items():
        liste = [b for b in zaehlen if von <= b["datum"] <= bis]
        kat: dict[str, float] = {}
        pers: dict[str, float] = {}
        laeden: dict[str, dict[str, Any]] = {}
        pers_kat: dict[str, dict[str, float]] = {}
        for b in liste:
            for k, v in b["kategorien"].items():
                kat[k] = kat.get(k, 0.0) + v
            for q in b["positionen"]:
                if q["typ"] != "ware":
                    continue
                pk = pers_kat.setdefault(q["fuer"], {})
                pk[q["kategorie"]] = pk.get(q["kategorie"], 0.0) + q["netto"]
            for k, v in b["personen"].items():
                pers[k] = pers.get(k, 0.0) + v
            la = laeden.setdefault(b["haendler"], {"laden": b["haendler"], "summe": 0.0, "bons": 0})
            la["summe"] += b["summe"]
            la["bons"] += 1
        summe = r2(sum(b["summe"] for b in liste))
        zeitraeume[name] = {
            "von": von, "bis": bis, "summe": summe, "bons": len(liste),
            "schnitt_bon": r2(summe / len(liste)) if liste else None,
            "kategorien": [{"id": k, "summe": r2(v), "anteil": round(v / summe, 3) if summe > 0 else None}
                           for k, v in sorted(kat.items(), key=lambda x: -x[1]) if abs(v) >= 0.005],
            "personen": [{"name": k, "summe": r2(v),
                          "kategorien": [{"id": kk, "summe": r2(vv)} for kk, vv in
                                         sorted(pers_kat.get(k, {}).items(), key=lambda x: -x[1]) if abs(vv) >= 0.005]}
                         for k, v in sorted(pers.items(), key=lambda x: (x[0] == "", -x[1]))],
            "laeden": sorted(({**la, "summe": r2(la["summe"])} for la in laeden.values()), key=lambda x: -x["summe"]),
        }
    produkte = produkte_auswerten(sp, zaehlen, heute)
    return {
        "monate": list(monate.values()), "zeitraeume": zeitraeume, "produkte": produkte,
        "sorten": sorten_auswerten(zaehlen, sp, heute), "teuerung": teuerung(produkte, heute),
        "anzahl_bons": len(zaehlen), "anzahl_produkte": len(produkte),
        "erster": min((b["datum"] for b in zaehlen), default=""), "letzter": max((b["datum"] for b in zaehlen),
                                                                                 default=""),
    }


# ---------------------------------------------------------------- Zu entscheiden (im peBs Assistent)

_EIGENE: dict[str, str] = {}  # Namen deiner eigenen Kategorien (ab 1.14.0) – gesetzt von eigene_merken


def eigene_merken(sp: dict[str, Any]) -> None:
    """Namen der eigenen Kategorien für kategorie_name bereitlegen (nach dem Laden und nach jeder Änderung)."""
    _EIGENE.clear()
    _EIGENE.update({k: str(v.get("name") or k) for k, v in (sp.get("kategorien") or {}).items()})


def kategorie_name(kid: str) -> str:
    return next((k["name"] for k in KATEGORIEN if k["id"] == kid), _EIGENE.get(kid) or kid or "–")


def kategorien_alle(sp: dict[str, Any]) -> list[dict[str, Any]]:
    """Feste Kategorien und deine eigenen (vor „Pfand“ und „Sonstiges“) – für Karte, Formular und Claude."""
    eigene = [{"id": k, "name": str(v.get("name") or k), "icon": "mdi:shape-plus-outline", "bereich": "sonstiges",
               "beispiele": str(v.get("beispiele") or ""), "eigen": True}
              for k, v in sorted((sp.get("kategorien") or {}).items(), key=lambda x: norm(x[1].get("name")))]
    fest = [dict(k) for k in KATEGORIEN]
    return [k for k in fest if k["id"] not in ("pfand", "sonstiges")] + eigene + \
        [k for k in fest if k["id"] in ("pfand", "sonstiges")]


def kategorie_anlegen(sp: dict[str, Any], name: Any) -> dict[str, Any]:
    """Ab 1.14.0: eine eigene Kategorie anlegen (im Belegformular: „Neu anlegen“). Gibt es den Namen schon – fest oder
    eigen –, kommt diese zurück."""
    name = txt(name, 40)
    if len(name) < 2:
        return {"ok": False, "fehler": "Bitte einen Namen für die neue Kategorie eintragen."}
    for k in kategorien_alle(sp):
        if norm(k["name"]) == norm(name):
            return {"ok": True, "id": k["id"], "name": k["name"], "neu": False}
    if len(sp.setdefault("kategorien", {})) >= 200:
        return {"ok": False, "fehler": "Zu viele eigene Kategorien."}
    basis = "e_" + (schluessel(name, 30).replace(" ", "_").replace("-", "_") or "x")
    basis = re.sub(r"[^a-z0-9_]", "", basis)[:36] or "e_x"
    kid, n = basis, 1
    while kid in sp["kategorien"]:
        n += 1
        kid = f"{basis}_{n}"
    sp["kategorien"][kid] = {"name": name}
    eigene_merken(sp)
    return {"ok": True, "id": kid, "name": name, "neu": True}


def _kategorie_optionen(leer: bool = False) -> list[dict[str, str]]:
    """Auswahl der Kategorien; leer = zuerst „– bitte wählen –“ (sonst sieht eine Kategorie gewählt aus, die noch keiner
    gewählt hat)."""
    aus = [{"wert": k["id"], "name": k["name"]} for k in KATEGORIEN if k["id"] != "pfand"]
    return ([{"wert": "", "name": "– bitte wählen –"}] + aus) if leer else aus


def _dok_felder(b: dict[str, Any]) -> dict[str, Any]:
    """Wo der peBs Assistent den Kassenzettel eines Eintrags zeigt: `dokument` = Kennung des Dokuments im Assistenten
    (ab Assistent 1.52.0), `paperless_id` = Kennung in Paperless (auch ältere Assistenten)."""
    aus: dict[str, Any] = {}
    if isinstance(b.get("paperless_id"), int) and b["paperless_id"] > 0:
        aus["paperless_id"] = b["paperless_id"]
    if b.get("dok"):
        aus["dokument"] = str(b["dok"])
    return aus


def _fundstelle(b: dict[str, Any], q: dict[str, Any]) -> str:
    """Wo Claude eine Zeile eingetragen hat – zwischen welchen gelesenen Zeilen (ab 1.4.0 ohne Betrag, der las sich wie
    der Preis der Nachbarzeile)."""
    pos = b.get("positionen") or []
    i = next((n for n, x in enumerate(pos) if x.get("key") == q.get("key")), -1)
    if i < 0:
        return ""
    vor = txt(pos[i - 1].get("text"), 40) if i > 0 else ""
    nach = txt(pos[i + 1].get("text"), 40) if i + 1 < len(pos) else ""
    if vor and nach:
        return f"Claude hat sie zwischen „{vor}“ und „{nach}“ eingetragen."
    if nach:
        return f"Claude hat sie als erste Zeile eingetragen, vor „{nach}“."
    if vor:
        return f"Claude hat sie als letzte Zeile eingetragen, nach „{vor}“."
    return ""


_MWST = re.compile(r"(?<![\d.,])(7|19)\s*%")


def _zeile_nr(b: dict[str, Any], q: dict[str, Any]) -> tuple[int, int]:
    """Ab 1.11.0: die wievielte Zeile mit Preis auf dem Bon das ist (von oben gezählt) und wie viele es gibt."""
    pos = b.get("positionen") or []
    return next((n for n, x in enumerate(pos, start=1) if x.get("key") == q.get("key")), 0), len(pos)


def _ausschnitt(b: dict[str, Any], q: dict[str, Any]) -> dict[str, Any]:
    """Ab 1.11.0: damit der peBs Assistent (ab 1.101.0) genau diese Zeile als Bild zeigt – er sucht die Preise aller
    Zeilen der Reihe nach im erkannten Text und schneidet die Zeile aus."""
    nr, _ = _zeile_nr(b, q)
    if not nr or not b.get("paperless_id"):
        return {}
    return {"ausschnitt": {"paperless_id": b["paperless_id"], "nr": nr,
                           "preise": [x.get("preis") for x in b["positionen"]][:MAX_POSITIONEN]}}


def _mwst_text(q: dict[str, Any]) -> str:
    """„7 %“ bzw. „19 %“ im Platzhalter-Text von Claude = Steuersatz der fehlenden Zeile (A/B im Steuerblock)."""
    m = _MWST.search(f"{q.get('text') or ''} {q.get('name') or ''}")
    if not m:
        return ""
    return " (Mehrwertsteuer 7 % – meist Lebensmittel)" if m.group(1) == "7" else " (Mehrwertsteuer 19 %)"


def _dazu_knopf(k: dict[str, Any]) -> str:
    return f"Noch {k['stueck']} × {txt(k['name'], 28)}"


def unlesbar_eintrag(b: dict[str, Any], q: dict[str, Any], *, lesen_moeglich: bool = True) -> dict[str, Any]:
    """Ab 1.4.0: Eintrag „Zu entscheiden“ für eine Zeile ohne Namen (Claude konnte sie nicht lesen – oder hat sie
    eingetragen, weil Geld zur Summe fehlte). Sagt in Worten, was passiert ist und was jeder Knopf tut."""
    preis = euro(q["preis"])
    kandidaten = (q.get("kandidaten") or [])[:DAZU_VORSCHLAEGE]
    neu_lesen = bool(lesen_moeglich and b.get("paperless_id"))
    was = (f"Claude hat {preis}{_mwst_text(q)} ohne Namen eingetragen. Entweder war eine Zeile auf dem Bon nicht zu "
           "lesen – oder beim Lesen fehlte Geld zur Summe, oft weil eine Menge wie „2 x“ übersehen wurde. Im zweiten "
           "Fall gibt es die Zeile auf dem Bon gar nicht.")
    nr, von = _zeile_nr(b, q)
    wo = f"Zeile {nr} von {von}" if nr else ""
    zeilen = [" ".join(x for x in (was, _fundstelle(b, q)) if x)]
    if b.get("hinweis"):
        zeilen.append(f"Claudes Notiz zum Bon: „{kurz(b['hinweis'], 300)}“")
    zeilen.append("Was die Knöpfe tun:")
    zeilen += [f"· „{_dazu_knopf(k)}“: Die {preis} gehören zu diesem Artikel – zusammen "
               f"{_stueck_text(k['menge'])} Stück für {euro(k['preis'])}." for k in kandidaten]
    zeilen.append("· „Zeile eintragen …“: Felder für Bezeichnung, Stückzahl, Einzelpreis und Kategorie öffnen sich – "
                  "für einen Artikel, den du auf dem Kassenzettel lesen kannst.")
    if neu_lesen:
        zeilen.append("· „Claude neu lesen lassen“: Claude liest den Kassenzettel beim nächsten Lauf mit den Bildern "
                      "noch einmal.")
    zeilen.append(f"· „Als Sonstiges lassen“: Die {preis} bleiben ohne Namen unter Sonstiges, der Eintrag "
                  "verschwindet.")
    aktionen = [{"key": f"dazu:{k['key']}", "name": _dazu_knopf(k), "icon": "mdi:plus-circle-outline",
                 "haupt": i == 0} for i, k in enumerate(kandidaten)]
    aktionen.append({"key": "kategorie", "name": "Zeile eintragen …", "icon": "mdi:pencil-outline",
                     "formular": True, "haupt": not kandidaten})
    if neu_lesen:
        aktionen.append({"key": "neu_lesen", "name": "Claude neu lesen lassen", "icon": "mdi:image-search-outline"})
    aktionen.append({"key": "so_lassen", "name": "Als Sonstiges lassen", "icon": "mdi:tag-outline"})
    return {
        "id": f"prod:{b['id']}:{q['key']}", "datum": b["datum"], "titel": f"{wo}: nicht lesbar" if wo else "Artikel ohne Namen",
        "unter": f"{b['haendler']} · {preis} · von Claude eingetragen als „{q['text']}“",
        "betrag": -r2(q.get("netto", q["preis"])),
        "hinweis": "\n".join(zeilen),
        **_dok_felder(b), **_ausschnitt(b, q),
        "felder": [{"key": "name", "name": "Bezeichnung (wie auf dem Kassenzettel)", "typ": "text", "wert": "",
                    "hinweis": "leer lassen, wenn du sie auch dort nicht lesen kannst – dann zählt nur die Kategorie"},
                   {"key": "menge", "name": "Stückzahl", "typ": "zahl", "schritt": 1,
                    "wert": round(q.get("menge") or 1)},
                   {"key": "einzelpreis", "name": "Einzelpreis", "typ": "zahl", "schritt": 0.01, "einheit": "€",
                    "wert": r2(q["preis"] / (q.get("menge") or 1)),
                    "hinweis": f"Stückzahl mal Einzelpreis = Betrag der Zeile (gelesen: {preis})"},
                   {"key": "kategorie", "name": "Kategorie", "typ": "auswahl", "pflicht": True, "wert": "",
                    "optionen": _kategorie_optionen(leer=True)}],
        "aktionen": aktionen,
    }


def unlesbar_lesen_grund(q: dict[str, Any] | None) -> str:
    """Ab 1.4.0: Hinweis an Claude, wenn du den Bon wegen einer Zeile ohne Namen neu lesen lässt."""
    if not q:
        return ""
    return (f"Beim letzten Lesen stand hier {euro(q['preis'])} als Zeile „{txt(q.get('text'), 60)}“ ohne Namen – die "
            "gibt es auf dem Bon vermutlich so nicht. Lies jede Zeile mit den Bildern nach, achte auf Mengen („2 x“, "
            "„x 2“, Menge mal Einzelpreis) und trag keine Zeile ein, die nicht auf dem Bon steht; fehlt danach noch "
            "etwas, lass die Differenz stehen und schreib in den Hinweis, was vermutlich fehlt.")


def entscheidungen(sp: dict[str, Any], bons: list[dict[str, Any]], *, lesen_moeglich: bool = True,
                   pfad: str = "") -> dict[str, Any]:
    """Einträge für „Zu entscheiden“: Bons, deren Summe nicht stimmt, Produkte ohne Kategorie und (ab 1.2.0)
    Kassenzettel, die wohl doppelt da sind."""
    summe_falsch = []
    for b in bons:
        if b["aus"] or b["summe_ok"] or b["pruefung"]["stimmt"]:
            continue
        lesen = sp["lesen"].get(b["id"]) or {}
        if lesen.get("status") in ("geplant", "faellig", "laeuft"):
            continue
        aktionen = []
        if lesen_moeglich and b.get("paperless_id"):
            aktionen.append({"key": "neu_lesen", "name": "Claude mit Bildern neu lesen lassen",
                             "icon": "mdi:image-search-outline", "haupt": True})
        aktionen += [{"key": "summe_ok", "name": "So lassen", "icon": "mdi:check"},
                     {"key": "aus", "name": "Bon nicht mitzählen", "icon": "mdi:eye-off-outline",
                      "frage": "Diesen Bon nicht mehr mitzählen?"}]
        diff = b["pruefung"]["differenz"]
        summe_falsch.append({
            "id": f"bon:{b['id']}", "datum": b["datum"], "titel": f"{b['haendler']} – Kassenzettel",
            "unter": f"{b['anzahl']} Artikel · Bon {euro(b['summe'])} · Positionen {euro(b['pruefung']['positionen'])}",
            "betrag": -b["summe"],
            "hinweis": (f"Die Positionen ergeben {euro(abs(diff))} {'weniger' if diff > 0 else 'mehr'} als die Summe "
                        "auf dem Bon – vermutlich ist eine Zeile nicht lesbar gewesen. Der Rest bleibt in der "
                        "Kategorie der Buchung." + (f" {lesen.get('antwort')}" if lesen.get("antwort") else "")),
            **_dok_felder(b),
            "aktionen": aktionen,
            "details": [{"id": f"pos:{b['id']}:{q['key']}", "titel": q["name"], "text": q["text"],
                         "betrag": -q["preis"]} for q in b["positionen"]][:60],
            "details_titel": "Positionen",
        })
    # Produkte ohne Kategorie (Claude war unsicher) – je Produkt einmal, gilt dann für alle Käufe
    ohne: dict[str, dict[str, Any]] = {}
    for b in bons:
        if b["aus"]:
            continue
        for q in b["positionen"]:
            if q["typ"] != "ware" or q["kategorie"] != "sonstiges" or q["kategorie_von"] in ("hand", "produkt_hand"):
                continue
            pid = q.get("produkt") or f"{b['id']}:{q['key']}"
            if (sp["entschieden"].get(pid) or {}).get("so"):
                continue
            if q.get("unlesbar") and not q.get("produkt") and \
                    (sp["lesen"].get(b["id"]) or {}).get("status") in ("geplant", "faellig", "laeuft"):
                continue  # ab 1.4.0: Claude liest den Bon gerade neu
            e = ohne.setdefault(pid, {"q": q, "b": b, "anzahl": 0, "summe": 0.0})
            e["anzahl"] += 1
            e["summe"] += q["netto"]
    kat_offen = []
    for pid, e in ohne.items():
        q, b = e["q"], e["b"]
        if q.get("unlesbar") and not q.get("produkt"):
            # ab 1.3.0 einzeln, ab 1.4.0 mit „Noch 1 × …“, neu lesen und Erklärung der Knöpfe
            kat_offen.append(unlesbar_eintrag(b, q, lesen_moeglich=lesen_moeglich))
            continue
        kat_offen.append({
            "id": f"prod:{pid}", "datum": b["datum"], "titel": q["name"],
            "unter": f"{b['haendler']} · Bonzeile „{q['text']}“"
                     + (f" · {e['anzahl']} Käufe" if e["anzahl"] > 1 else ""),
            "betrag": -r2(e["summe"]),
            "hinweis": ("Claude konnte diesem Produkt keine Kategorie geben. „Kategorie wählen …“ öffnet die Auswahl – "
                        "deine Wahl gilt für alle Käufe dieses Produkts. „Als Sonstiges lassen“ nimmt den Eintrag aus "
                        "der Liste, das Produkt bleibt unter Sonstiges. Unter „Dokument anzeigen“ siehst du den "
                        "Kassenzettel."),
            **_dok_felder(b),
            "felder": [{"key": "kategorie", "name": "Kategorie", "typ": "auswahl", "pflicht": True, "wert": "",
                        "optionen": _kategorie_optionen(leer=True)}],
            "aktionen": [{"key": "kategorie", "name": "Kategorie wählen …", "icon": "mdi:shape-outline",
                          "formular": True, "haupt": True},
                         {"key": "so_lassen", "name": "Als Sonstiges lassen", "icon": "mdi:tag-outline"}],
        })
    kat_offen.sort(key=lambda x: x["datum"], reverse=True)
    summe_falsch.sort(key=lambda x: x["datum"], reverse=True)
    doppelt = [_doppelt_eintrag(g) for g in doppelte_finden(sp, bons)]
    return {"summe": summe_falsch[:ZU_ENTSCHEIDEN_MAX], "kategorie": kat_offen[:ZU_ENTSCHEIDEN_MAX],
            "doppelt": doppelt[:ZU_ENTSCHEIDEN_MAX], "anzahl": len(summe_falsch) + len(kat_offen) + len(doppelt)}


# ---------------------------------------------------------------- Doppelte Kassenzettel (ab 1.2.0)

def paar_schluessel(ids: list[str]) -> str:
    return "|".join(sorted(str(i) for i in ids))


def _minuten(uhrzeit: Any) -> int | None:
    m = _ZEIT.match(str(uhrzeit or ""))
    return int(m.group(1)) * 60 + int(m.group(2)) if m else None


def _gleich(a: dict[str, Any], b: dict[str, Any], sp: dict[str, Any]) -> bool:
    """Derselbe Einkauf? Gleicher Laden, Tag und Betrag stehen schon fest – dazu die Uhrzeit (wenn beide eine haben)
    und kein Paar, das du als verschieden markiert hast."""
    if paar_schluessel([a["id"], b["id"]]) in sp["verschieden"]:
        return False
    ma, mb = _minuten(a.get("uhrzeit")), _minuten(b.get("uhrzeit"))
    return ma is None or mb is None or abs(ma - mb) <= DOPPELT_MINUTEN


def _rang(b: dict[str, Any]) -> tuple[Any, ...]:
    """Welcher von gleichen Kassenzetteln bleibt: der, dessen Summe stimmt, mit mehr Artikeln, aus dem Assistenten, mit
    Uhrzeit – sonst der zuerst gelesene."""
    return (not (b["pruefung"]["stimmt"] or b["summe_ok"]), -b["anzahl"], b.get("quelle") != "assistent",
            not b.get("uhrzeit"), str(b.get("stand") or "9999"), b["id"])


def doppelte_finden(sp: dict[str, Any], bons: list[dict[str, Any]]) -> list[list[dict[str, Any]]]:
    """Kassenzettel, die wohl derselbe Einkauf sind: gleicher Laden, Tag und Betrag (auf den Cent), bei bekannter
    Uhrzeit höchstens DOPPELT_MINUTEN auseinander – etwa Papierbon und eBon oder zweimal gescannt. Als verschieden
    markierte Paare und Bons, die nicht mitzählen, nicht. Je Gruppe zuerst der Vorschlag, der bleibt (_rang)."""
    je: dict[tuple[str, str, int], list[dict[str, Any]]] = {}
    for b in bons:
        if b["aus"] or not b["datum"] or not b["summe"]:
            continue
        je.setdefault((b["haendler_key"], b["datum"], round(b["summe"] * 100)), []).append(b)
    gruppen: list[list[dict[str, Any]]] = []
    for liste in je.values():
        if len(liste) < 2:
            continue
        haufen: list[list[dict[str, Any]]] = []
        for b in sorted(liste, key=_rang):
            ziel = next((h for h in haufen if all(_gleich(b, x, sp) for x in h)), None)
            if ziel is None:
                haufen.append([b])
            else:
                ziel.append(b)
        gruppen += [h for h in haufen if len(h) > 1]
    gruppen.sort(key=lambda h: (h[0]["datum"], h[0]["id"]), reverse=True)
    return gruppen


def doppelt_entscheiden(sp: dict[str, Any], ids: list[str], aktion: str, *, behalten: str = "", zeit: str = ""
                        ) -> dict[str, Any]:
    """Gleiche Kassenzettel: einen behalten (die anderen zählen nicht mehr mit, gemerkt mit doppelt_von) oder als
    verschiedene Einkäufe merken (dann fragt keiner mehr)."""
    ids = [i for i in dict.fromkeys(str(x) for x in ids or []) if i in sp["bons"]]
    if len(ids) < 2:
        return {"ok": False, "fehler": "Diese Kassenzettel gibt es nicht mehr."}
    if aktion == "verschieden":
        for a, b in combinations(ids, 2):
            sp["verschieden"][paar_schluessel([a, b])] = {"zeit": zeit}
        return {"ok": True, "text": "Gemerkt: verschiedene Einkäufe – alle zählen."}
    if aktion != "behalten":
        return {"ok": False, "fehler": "Unbekannte Aktion."}
    if behalten not in ids:
        return {"ok": False, "fehler": "Bitte wählen, welcher Kassenzettel bleibt."}
    for i in ids:
        if i != behalten:
            h = sp["hand"].setdefault(i, {})
            h.pop("doppelt_auto", None)
            h["aus"] = True
            h["doppelt_von"] = behalten
    n = len(ids) - 1
    wer = "Der doppelte Kassenzettel zählt" if n == 1 else f"Die {n} doppelten Kassenzettel zählen"
    return {"ok": True, "text": f"{wer} nicht mehr mit."}


def _preise(b: dict[str, Any]) -> Counter[int]:
    return Counter(round(q["preis"] * 100) for q in b["positionen"])


def sicher_doppelt(a: dict[str, Any], b: dict[str, Any]) -> bool:
    """Ab 1.8.0: ohne Zweifel derselbe Einkauf? Laden, Tag und Betrag stehen schon fest (doppelte_finden). Dazu müssen
    die Preise der Artikel passen: mit gleicher Uhrzeit (auf die Minute) mindestens SICHER_ANTEIL davon, sonst alle, und
    dann genug verschiedene – zweimal derselbe Kaffee am Tag ist kein Doppel. Zwei Buchungen im Konto, verschiedene
    Personen oder Uhrzeiten mehr als SICHER_MINUTEN auseinander: nie von selbst."""
    ba, bb = (a.get("buchung") or {}).get("uid"), (b.get("buchung") or {}).get("uid")
    if (ba and bb and ba != bb) or (a.get("person") and b.get("person") and a["person"] != b["person"]):
        return False
    pa, pb = _preise(a), _preise(b)
    if not pa or not pb:
        return False
    ma, mb = _minuten(a.get("uhrzeit")), _minuten(b.get("uhrzeit"))
    if ma is not None and ma == mb:
        return sum((pa & pb).values()) >= SICHER_ANTEIL * max(sum(pa.values()), sum(pb.values()))
    if ma is not None and mb is not None and abs(ma - mb) > SICHER_MINUTEN:
        return False
    return pa == pb and len(pa) >= SICHER_PREISE


def dubletten_aussortieren(sp: dict[str, Any], bons: list[dict[str, Any]], zeit: str) -> list[str]:
    """Ab 1.8.0: sicher doppelte Kassenzettel zählen von selbst nicht mehr mit (nur eine Meldung, keine Frage). Es
    bleibt der ältere – außer nur der andere hat eine stimmende Summe oder deine Änderungen an Artikeln. Fehlt der
    behaltene inzwischen, zählt der andere wieder. Rückgabe: Kennungen, bei denen sich etwas geändert hat."""
    geaendert = []
    for bid, h in sp["hand"].items():
        if h.get("doppelt_von") and h.get("doppelt_auto") and h["doppelt_von"] not in sp["bons"] and bid in sp["bons"]:
            for k in ("aus", "doppelt_von", "doppelt_auto", "doppelt_gesehen"):
                h.pop(k, None)
            geaendert.append(bid)

    def rang(b: dict[str, Any]) -> tuple[Any, ...]:
        return (not (b["pruefung"]["stimmt"] or b["summe_ok"]),
                not (sp["hand"].get(b["id"]) or {}).get("positionen"), str(b.get("stand") or "9999"), b["id"])

    for g in doppelte_finden(sp, bons):
        bleibt, *andere = sorted(g, key=rang)
        for b in andere:
            if sicher_doppelt(bleibt, b):
                h = sp["hand"].setdefault(b["id"], {})
                h.update(aus=True, doppelt_von=bleibt["id"], doppelt_auto=zeit)
                h.pop("doppelt_gesehen", None)
                geaendert.append(b["id"])
    return geaendert


def dubletten_meldungen(sp: dict[str, Any], bons: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Meldungen „war eine Dublette“ für den peBs Assistenten (ab 1.91.0), bis du sie mit „OK“ wegtippst."""
    je = {b["id"]: b for b in bons}
    aus = []
    for bid, h in sp["hand"].items():
        b = je.get(bid)
        if b is None or not h.get("doppelt_auto") or not h.get("aus") or h.get("doppelt_gesehen"):
            continue
        aus.append((str(h["doppelt_auto"]), {
            "id": bid, "titel": f"Kassenzettel {b['haendler']} vom {datum_de(b['datum'])} war eine Dublette",
            "text": f"{euro(b['summe'])} · {b['anzahl']} Artikel · zählt nur noch einmal", "zurueck": True,
            **_dok_felder(b)}))
    return [m for _z, m in sorted(aus, key=lambda x: (x[0], x[1]["id"]), reverse=True)][:DUBLETTEN_MELDUNGEN_MAX]


def dublette_antwort(sp: dict[str, Any], bid: str, aktion: str) -> dict[str, Any]:
    """„OK“ bzw. „Doch keine – zurückholen“ an einer Meldung."""
    h = sp["hand"].get(bid) or {}
    if not h.get("doppelt_auto"):
        return {"ok": False, "fehler": "Diese Meldung gibt es nicht mehr."}
    if aktion == "ok":
        h["doppelt_gesehen"] = True
        return {"ok": True, "text": "Gesehen."}
    if aktion == "zurueck":
        return bon_aendern(sp, bid, {"aus": False})
    return {"ok": False, "fehler": "Unbekannte Aktion."}


def _woher(b: dict[str, Any]) -> str:
    if b.get("quelle") == "lesen":
        return f"aus Paperless nachgeholt (Nr. {b['paperless_id']})" if b.get("paperless_id") else \
            "aus Paperless nachgeholt"
    return "im peBs Assistenten" + (f" (Paperless Nr. {b['paperless_id']})" if b.get("paperless_id") else "")


def _doppelt_eintrag(g: list[dict[str, Any]]) -> dict[str, Any]:
    erster = g[0]
    gid = ",".join(sorted(b["id"] for b in g))
    zeilen = []
    for nr, b in enumerate(g, start=1):
        p = b["pruefung"]
        zeilen.append({
            "id": f"doppelt:{gid}#{b['id']}", "datum": b["datum"],
            "titel": f"{nr}. {b.get('titel') or b['haendler']}" + (f" · {b['uhrzeit']}" if b.get("uhrzeit") else ""),
            "text": f"{b['anzahl']} Artikel · {_woher(b)}", "betrag": -b["summe"],
            "angaben": [["Summe", "stimmt" if p["stimmt"] or b["summe_ok"] else
                         f"die Artikel ergeben {euro(p['positionen'])}"],
                        ["Gelesen", datum_de(str(b.get("stand") or "")[:10])]],
            **_dok_felder(b),  # ab 1.3.0: jeden Kassenzettel einzeln ansehen (Assistent ab 1.52.0)
            "aktionen": [{"key": "behalten", "name": "Diesen behalten", "icon": "mdi:check"}],
        })
    return {
        "id": f"doppelt:{gid}", "datum": erster["datum"],
        "titel": "Ist das doppelt? " + f"{erster['haendler']}" + (f" – {len(g)} Kassenzettel" if len(g) > 2 else ""),
        "unter": f"{datum_de(erster['datum'])}" + (f" {erster['uhrzeit']}" if erster.get("uhrzeit") else "")
                 + f" · je {euro(erster['summe'])}",
        "betrag": -erster["summe"],
        "hinweis": "Gleicher Laden, Tag und Betrag, aber nicht sicher derselbe Einkauf (Uhrzeit oder Artikel weichen ab "
                   "oder fehlen). Bis du entscheidest, zählen alle. „Ja“ behält den ersten (Summe stimmt, die meisten "
                   "Artikel); „Diesen behalten“ in den Details wählt selbst.",
        # ab 1.8.0: beide Kassenzettel direkt unter der Frage (Assistent ab 1.91.0)
        "paar": [{"titel": "Bleibt bei „Ja“" if nr == 0 else "Zählt bei „Ja“ nicht mehr mit",
                  "text": f"{b.get('titel') or b['haendler']} · {_woher(b)}",
                  "angaben": [["Uhrzeit", b.get("uhrzeit") or "keine", b.get("uhrzeit") != erster.get("uhrzeit")],
                              ["Artikel", str(b["anzahl"]), b["anzahl"] != erster["anzahl"]],
                              ["Summe", euro(b["summe"])]], **_dok_felder(b)} for nr, b in enumerate(g[:4])],
        **_dok_felder(erster),
        "aktionen": [{"key": "behalten", "name": "Ja, doppelt", "icon": "mdi:check", "haupt": True},
                     {"key": "verschieden", "name": "Nein, verschiedene Einkäufe", "icon": "mdi:call-split"}],
        "details": zeilen, "details_titel": f"Die {len(g)} Kassenzettel",
    }


# ---------------------------------------------------------------- Ändern (Dienste)

def position_aendern(sp: dict[str, Any], bon_id: str, key: str, *, kategorie: str | None = None,
                     fuer: str | None = None, produkt: str | None = None, alle: bool = False,
                     haushalt: list[str] | None = None) -> dict[str, Any]:
    """Kategorie, Person oder Produkt einer Position ändern. alle = für alle Käufe dieses Produkts (am Produkt)."""
    bon = sp["bons"].get(bon_id)
    if not bon:
        return {"ok": False, "fehler": "Diesen Bon gibt es nicht."}
    keys = positions_schluessel(bon["positionen"])
    if key not in keys:
        return {"ok": False, "fehler": "Diese Position gibt es nicht (mehr)."}
    p = bon["positionen"][keys.index(key)]
    hk = bon.get("haendler_key") or haendler_schluessel(bon.get("haendler"))
    hand_pos = sp["hand"].setdefault(bon_id, {}).setdefault("positionen", {})
    h = hand_pos.setdefault(key, {})
    pid = _pos_produkt(sp, hk, p, h)
    texte = []
    if kategorie is not None:
        if kategorie and not kat_ok(kategorie, sp):
            return {"ok": False, "fehler": "Unbekannte Kategorie."}
        if alle and pid and kategorie:
            prod = sp["produkte"][pid]
            prod["kategorie"], prod["kategorie_hand"] = kategorie, True
            h.pop("kategorie", None)
            texte.append(f"Kategorie „{kategorie_name(kategorie)}“ gilt jetzt für alle Käufe von „{prod['name']}“.")
        elif kategorie:
            h["kategorie"] = kategorie
            texte.append(f"Kategorie „{kategorie_name(kategorie)}“ für diese Position.")
        else:
            h.pop("kategorie", None)
            texte.append("Kategorie wieder automatisch.")
    if fuer is not None:
        name = _person(fuer, haushalt or []) if fuer else ""
        if fuer and fuer != "*" and not name:
            return {"ok": False, "fehler": "Diese Person gibt es im Haushalt nicht."}
        if fuer == "*":  # zurück auf automatisch
            h.pop("fuer", None)
            if alle and pid:
                sp["produkte"][pid].pop("fuer", None)
            texte.append("Person wieder automatisch.")
        elif alle and pid:
            sp["produkte"][pid]["fuer"] = name
            h.pop("fuer", None)
            texte.append(f"„{sp['produkte'][pid]['name']}“ zählt jetzt immer für {name or 'die Familie'}.")
        else:
            h["fuer"] = name
            texte.append(f"Diese Position zählt für {name or 'die Familie'}.")
    if produkt is not None:
        if produkt == "neu":  # die Bonzeile ist ein eigenes Produkt (z. B. falsch zusammengelegt)
            basis = schluessel(f"{p.get('name') or p['text']} {hk}", 60)
            ziel = "p" + kurz_id(basis, "neu", laenge=10)
            sp["produkte"].setdefault(ziel, {"name": p.get("name") or p["text"], "sorte": p.get("sorte") or "",
                                             "kategorie": p.get("kategorie") or "sonstiges",
                                             "angelegt": bon.get("datum") or "", "laden": hk})
            produkt = ziel
        ziel = produkt_ziel(sp, produkt) if produkt else None
        if produkt and not ziel:
            return {"ok": False, "fehler": "Dieses Produkt gibt es nicht."}
        if ziel and unlesbar(p):
            # nicht lesbare Zeile: nur diese Position – keine Zuordnung für den Laden (die nächste ist etwas anderes)
            h["produkt"] = ziel
            texte.append(f"Diese Zeile ist „{sp['produkte'][ziel]['name']}“.")
        elif ziel:
            sp["zuordnungen"][zuordnung_schluessel(hk, p["text"])] = ziel
            h.pop("produkt", None)
            texte.append(f"Die Bonzeile „{p['text']}“ ist ab jetzt immer „{sp['produkte'][ziel]['name']}“.")
    if not h:
        hand_pos.pop(key, None)
    if not hand_pos:
        sp["hand"].get(bon_id, {}).pop("positionen", None)
    if not sp["hand"].get(bon_id):
        sp["hand"].pop(bon_id, None)
    return {"ok": True, "text": " ".join(texte) or "Gespeichert."}


def position_benennen(sp: dict[str, Any], bon_id: str, key: str, name: Any, kategorie: str) -> dict[str, Any]:
    """Ab 1.3.0: Eine Zeile, die Claude nicht lesen konnte, selbst benennen (aus „Zu entscheiden“). Gibt es schon ein
    Produkt mit diesem Namen, zählt die Zeile dort; sonst entsteht es mit dieser Kategorie. Nur diese Position – die
    Bonzeile bekommt keine Zuordnung für den Laden."""
    name = txt(name, 80)
    if not name:
        return {"ok": False, "fehler": "Bitte einen Namen eintippen."}
    if not kat_ok(kategorie, sp):
        return {"ok": False, "fehler": "Unbekannte Kategorie."}
    bon = sp["bons"].get(bon_id)
    if not bon:
        return {"ok": False, "fehler": "Diesen Bon gibt es nicht."}
    keys = positions_schluessel(bon["positionen"])
    if key not in keys:
        return {"ok": False, "fehler": "Diese Position gibt es nicht (mehr)."}
    p = bon["positionen"][keys.index(key)]
    if p["typ"] != "ware":
        return {"ok": False, "fehler": "Nur Artikel lassen sich benennen."}
    hk = bon.get("haendler_key") or haendler_schluessel(bon.get("haendler"))
    basis = schluessel(name, 60)
    # vorhandenes Produkt mit diesem Namen (ein zusammengeführtes zählt bei seinem Ziel)
    pid = next((z for z in (produkt_ziel(sp, x) for x, prod in sp["produkte"].items()
                            if schluessel(prod.get("name"), 60) == basis) if z), None)
    h = sp["hand"].setdefault(bon_id, {}).setdefault("positionen", {}).setdefault(key, {})
    if pid:
        prod = sp["produkte"][pid]
        h["produkt"] = pid
        if prod.get("kategorie") == kategorie:
            h.pop("kategorie", None)
        else:  # das Produkt gibt es schon mit anderer Kategorie – deine Wahl gilt für diesen Kauf
            h["kategorie"] = kategorie
        return {"ok": True, "text": f"Diese Zeile zählt jetzt als „{prod['name']}“ ({kategorie_name(kategorie)})."}
    pid = _produkt_anlegen(sp, {"name": name, "kategorie": kategorie}, bon.get("datum") or "", hk)
    sp["produkte"][pid]["kategorie_hand"] = True
    h["produkt"] = pid
    h.pop("kategorie", None)
    return {"ok": True, "text": f"Neues Produkt „{name}“ ({kategorie_name(kategorie)}) – gilt auch für künftige Käufe "
                                "mit diesem Namen."}


def position_werte(sp: dict[str, Any], bon_id: str, key: str, menge: Any, einzelpreis: Any) -> dict[str, Any]:
    """Ab 1.11.0: Stückzahl und Einzelpreis einer nicht lesbaren Zeile selbst eintragen (aus „Zu entscheiden“). Nur was
    vom Gelesenen abweicht, wird gemerkt. Prüft vor dem Ändern – bei „ok: false“ bleibt alles, wie es ist."""
    bon = sp["bons"].get(bon_id)
    keys = positions_schluessel(bon["positionen"]) if bon else []
    if key not in keys:
        return {"ok": False, "fehler": "Diese Position gibt es nicht (mehr)."}
    p = bon["positionen"][keys.index(key)]
    n = zahl(menge) if menge not in (None, "") else p["menge"]
    if n is None or not 0 < n <= 1000:
        return {"ok": False, "fehler": "Stückzahl: bitte eine Zahl über 0."}
    e = zahl(einzelpreis) if einzelpreis not in (None, "") else p["preis"] / n
    if e is None or abs(e) > 100_000:
        return {"ok": False, "fehler": "Einzelpreis: bitte einen Betrag eintippen."}
    # nur die Stückzahl geändert: Der Betrag der Zeile bleibt (Einzelpreis = Betrag durch Stückzahl)
    unveraendert = abs(r2(e) - r2(p["preis"] / (p["menge"] or 1))) < 0.005
    preis = p["preis"] if unveraendert or abs(r2(n * e) - p["preis"]) <= 0.01 * n / 2 + 0.001 else r2(n * e)
    werte = {**({"menge": round(n, 3)} if abs(n - p["menge"]) > 0.0005 else {}),
             **({"preis": preis} if abs(preis - p["preis"]) >= 0.005 else {})}
    alt = ((sp["hand"].get(bon_id) or {}).get("positionen") or {}).get(key) or {}
    if werte or "menge" in alt or "preis" in alt:
        h = sp["hand"].setdefault(bon_id, {}).setdefault("positionen", {}).setdefault(key, {})
        h.pop("menge", None)
        h.pop("preis", None)
        h.update(werte)
    text = f"{_stueck_text(n)} × {euro(r2(preis / n))} = {euro(preis)}."
    pruefung = summe_pruefen(bon, (sp["hand"].get(bon_id) or {}).get("positionen"))
    if "preis" in werte and not pruefung["stimmt"]:
        text += f" Achtung: Die Zeilen ergeben jetzt {euro(pruefung['positionen'])}, auf dem Bon stehen {euro(bon['summe'])}."
    return {"ok": True, "text": text}


def unlesbare_offen(sp: dict[str, Any], b: dict[str, Any]) -> list[dict[str, Any]]:
    """Ab 1.11.0: Zeilen eines Bons, die Claude nicht lesen konnte und zu denen du noch nichts gesagt hast."""
    return [q for q in b.get("positionen") or [] if q.get("unlesbar") and not q.get("produkt")
            and q.get("kategorie_von") != "hand" and not (sp["entschieden"].get(f"{b['id']}:{q['key']}") or {}).get("so")]


def nachlesen_faellig(sp: dict[str, Any], bons: list[dict[str, Any]], maximal: int = 3) -> list[str]:
    """Ab 1.11.0: Bons, die Claude von selbst noch einmal mit den Bildern lesen soll – nicht lesbare Zeilen oder die
    Summe passt nicht. Je Bon nur einmal (danach steht er in „lesen“) und nie, wenn du schon etwas eingetragen hast."""
    aus = []
    for b in sorted(bons, key=lambda x: x.get("datum") or "", reverse=True):
        if b["aus"] or not b.get("paperless_id") or b["id"] in sp["lesen"] or sp["hand"].get(b["id"]):
            continue
        if unlesbare_offen(sp, b) or not (b["pruefung"]["stimmt"] or b["summe_ok"]):
            aus.append(b["id"])
    return aus[:maximal]


def bon_stand(sp: dict[str, Any], bons: list[dict[str, Any]], paperless_ids: Any) -> dict[str, dict[str, Any]]:
    """Ab 1.11.0 für die Paperless-Ordnung (peBs Strom & Wasser): Ist der Kassenzettel angekommen, ist jede Zeile
    gelesen, stimmt die Summe, liest Claude gerade neu? Je Paperless-Kennung – unbekannte fehlen."""
    ids = {int(x) for x in paperless_ids or [] if str(x).isdigit()}
    aus: dict[str, dict[str, Any]] = {}
    for b in bons:
        if b.get("paperless_id") not in ids:
            continue
        offen = unlesbare_offen(sp, b)
        lesen = sp["lesen"].get(b["id"]) or {}
        aus[str(b["paperless_id"])] = {
            "bon": b["id"], "haendler": b["haendler"], "datum": b["datum"], "summe": b["summe"], "zeilen":
            len(b["positionen"]), "unlesbar": [{"nr": _zeile_nr(b, q)[0], "preis": q["preis"]} for q in offen],
            "stimmt": bool(b["pruefung"]["stimmt"] or b["summe_ok"]), "differenz": b["pruefung"]["differenz"],
            "liest_neu": lesen.get("status") in ("geplant", "faellig", "laeuft"), "zaehlt": not b["aus"],
            "buchung": bool(b.get("buchung")),
            # ab 1.12.0: was der Bon enthält und wie es zählt – für die Fakten je Dokument in der Paperless-Ordnung
            "artikel": [{"name": q.get("name") or q.get("text") or "", "preis": q["preis"],
                         "kategorie": kategorie_name(q["kategorie"])} for q in b["positionen"][:40]]}
    return aus


def _stueck_text(menge: Any) -> str:
    m = float(menge or 0)
    return str(round(m)) if abs(m - round(m)) < 0.001 else f"{m:.3f}".rstrip("0").replace(".", ",")


def position_dazu(sp: dict[str, Any], bon_id: str, key: str, ziel: str) -> dict[str, Any]:
    """Ab 1.4.0: Eine Zeile ohne Namen (nicht lesbar) zu einem Artikel desselben Bons zählen – ihr Betrag ist ein ganzes
    Vielfaches seines Stückpreises, meist eine übersehene Menge wie „2 x“. ziel = Schlüssel des Artikels, „“ trennt
    sie wieder. Gespeichert in hand[bon]["dazu"]; der gelesene Bon selbst bleibt unverändert."""
    bon = sp["bons"].get(bon_id)
    if not bon:
        return {"ok": False, "fehler": "Diesen Bon gibt es nicht."}
    h = sp["hand"].get(bon_id) or {}
    dazu = h.get("dazu") if isinstance(h.get("dazu"), dict) else {}
    if not ziel:
        if key not in dazu:
            return {"ok": False, "fehler": "Diese Zeile ist keinem Artikel zugezählt."}
        dazu.pop(key)
        if not dazu:
            h.pop("dazu", None)
        if not h:
            sp["hand"].pop(bon_id, None)
        return {"ok": True, "text": "Die Zeile steht wieder einzeln im Bon."}
    keys = positions_schluessel(bon["positionen"])
    if key not in keys or ziel not in keys:
        return {"ok": False, "fehler": "Diese Position gibt es nicht (mehr)."}
    a, z = bon["positionen"][keys.index(key)], bon["positionen"][keys.index(ziel)]
    if a.get("typ") != "ware" or not unlesbar(a):
        return {"ok": False, "fehler": "Nur eine Zeile ohne Namen lässt sich einem Artikel zuzählen."}
    if not dazu_stueck(a, z):
        return {"ok": False, "fehler": f"{euro(a['preis'])} passen nicht zum Stückpreis von „{z.get('name')}“ – trag "
                                       "die Zeile lieber mit Name und Kategorie ein."}
    sp["hand"].setdefault(bon_id, {}).setdefault("dazu", {})[key] = ziel
    b = bon_aufbereiten(bon_id, sp)
    q = next((x for x in (b or {}).get("positionen") or [] if x["key"] == ziel), None)
    if not q:
        return {"ok": True, "text": "Gespeichert."}
    return {"ok": True, "text": f"Die {euro(a['preis'])} zählen jetzt zu „{q['name']}“ – zusammen "
                                f"{_stueck_text(q['menge'])} Stück für {euro(q['preis'])}."}


def unlesbare_loesen(sp: dict[str, Any]) -> int:
    """Ab 1.3.0: Vor 1.3.0 bekamen nicht lesbare Zeilen ein gemeinsames Produkt und eine Zuordnung je Laden – die
    Zuordnungen fallen weg und das Produkt, wenn nichts mehr darauf zeigt und du nichts daran geändert hast. Rückgabe:
    entfernte Zuordnungen und Produkte."""
    weg = 0
    for bon in sp["bons"].values():
        hk = bon.get("haendler_key") or haendler_schluessel(bon.get("haendler"))
        for p in bon.get("positionen") or []:
            if p.get("typ") == "ware" and unlesbar(p) and sp["zuordnungen"].pop(zuordnung_schluessel(hk, p["text"]),
                                                                                None):
                weg += 1
    benutzt = set(sp["zuordnungen"].values())
    benutzt |= {hp.get("produkt") for h in sp["hand"].values() for hp in (h.get("positionen") or {}).values()}
    benutzt |= {prod.get("zu") for prod in sp["produkte"].values()}
    for pid, prod in list(sp["produkte"].items()):
        if pid in benutzt or not unlesbar({"name": prod.get("name")}):
            continue
        if any(prod.get(k) for k in ("kategorie_hand", "konto", "fuer", "zu")):
            continue
        sp["produkte"].pop(pid)
        weg += 1
    return weg


def geratene_loesen(sp: dict[str, Any]) -> int:
    """Ab 1.15.1: Hatte Claude einen Namen geraten, blieb er über die gelernte Zuordnung auch nach dem Neulesen in der
    Zeile stehen. Solche Produkte fallen samt Zuordnungen weg (nicht, wenn du etwas daran festgelegt hast), die Zeilen
    zeigen den gedruckten Text, und die Bons lernen neu. Rückgabe: entfernte Produkte und geänderte Zeilen."""
    weg = 0
    neu_lernen: set[str] = set()
    for bid, bon in sp["bons"].items():
        for p in bon.get("positionen") or []:
            if geraten(p.get("name")) and p.get("text") != p.get("name"):
                p["name"] = p.get("text") or "(nicht lesbar)"
                neu_lernen.add(bid)
                weg += 1
    von_hand = {hp.get("produkt") for h in sp["hand"].values() for hp in (h.get("positionen") or {}).values()}
    von_hand |= {prod.get("zu") for prod in sp["produkte"].values()}
    pids = {pid for pid, prod in sp["produkte"].items() if geraten(prod.get("name")) and pid not in von_hand
            and not any(prod.get(k) for k in ("kategorie_hand", "konto", "fuer", "zu"))}
    if pids:
        for zk in [k for k, x in sp["zuordnungen"].items() if x in pids]:
            sp["zuordnungen"].pop(zk)
        for pid in pids:
            sp["produkte"].pop(pid)
        weg += len(pids)
        neu_lernen |= set(sp["bons"])  # welche Bons das Produkt hatten, steht nur in den Zuordnungen
    for bid in neu_lernen:
        produkte_lernen(sp, bid)
    return weg


def produkt_aendern(sp: dict[str, Any], pid: str, werte: dict[str, Any]) -> dict[str, Any]:
    """Produkt umbenennen, Sorte, Kategorie, Kategorie im Konto, Packungsgröße, Person – oder mit einem anderen
    zusammenführen (zu = Kennung des Ziels: alle Käufe zählen dann dort)."""
    pid = produkt_ziel(sp, pid) or ""
    prod = sp["produkte"].get(pid)
    if prod is None:
        return {"ok": False, "fehler": "Dieses Produkt gibt es nicht."}
    if werte.get("zu"):
        ziel = produkt_ziel(sp, str(werte["zu"]))
        if not ziel or ziel == pid:
            return {"ok": False, "fehler": "Mit sich selbst oder einem unbekannten Produkt geht es nicht."}
        prod["zu"] = ziel
        for zk, x in list(sp["zuordnungen"].items()):
            if x == pid:
                sp["zuordnungen"][zk] = ziel
        for h in sp["hand"].values():
            for hp in (h.get("positionen") or {}).values():
                if hp.get("produkt") == pid:
                    hp["produkt"] = ziel
        return {"ok": True, "text": f"„{prod['name']}“ zählt jetzt als „{sp['produkte'][ziel]['name']}“."}
    if "name" in werte:
        name = txt(werte["name"], 80)
        if not name:
            return {"ok": False, "fehler": "Der Name darf nicht leer sein."}
        prod["name"] = name
    if "sorte" in werte:
        prod["sorte"] = txt(werte["sorte"], 60)
    if "kategorie" in werte:
        if not kat_ok(werte["kategorie"], sp):
            return {"ok": False, "fehler": "Unbekannte Kategorie."}
        prod["kategorie"], prod["kategorie_hand"] = werte["kategorie"], True
    if "konto" in werte:
        konto = txt(werte["konto"], 80)
        if konto and "/" not in konto:
            return {"ok": False, "fehler": "Kategorie im Konto bitte als „Haupt/Unter“."}
        if konto:
            prod["konto"] = konto
        else:
            prod.pop("konto", None)
    if "inhalt" in werte:
        inhalt = zahl(werte.get("inhalt"))
        einheit = _einheit(werte.get("inhalt_einheit"), INHALT_EINHEITEN)
        if inhalt and inhalt > 0 and einheit:
            prod["inhalt"], prod["inhalt_einheit"] = round(inhalt, 3), einheit
        else:
            prod.pop("inhalt", None)
            prod.pop("inhalt_einheit", None)
    if "fuer" in werte:
        if werte["fuer"]:
            prod["fuer"] = txt(werte["fuer"], 60)
        else:
            prod.pop("fuer", None)
    return {"ok": True, "text": "Produkt gespeichert."}


def kat_konto_setzen(sp: dict[str, Any], kategorie: str, konto: str | None) -> dict[str, Any]:
    if not kat_ok(kategorie, sp):
        return {"ok": False, "fehler": "Unbekannte Kategorie."}
    konto = txt(konto, 80)
    if konto and "/" not in konto:
        return {"ok": False, "fehler": "Kategorie im Konto bitte als „Haupt/Unter“."}
    if konto and konto != KONTO_STANDARD.get(kategorie):
        sp["kat_konto"][kategorie] = konto
    else:
        sp["kat_konto"].pop(kategorie, None)
    return {"ok": True, "text": f"„{kategorie_name(kategorie)}“ zählt im Konto als „{konto_fuer(kategorie, sp) or
                                                                                  'Kategorie der Buchung'}“."}


def kategorien_fuer_claude(sp: dict[str, Any], konto_namen: list[str]) -> dict[str, Any]:
    """Was Claude zum Auslesen braucht: Kategorien (mit Beispielen und Standard im Konto) und die Kategorien im Konto,
    die für einzelne Artikel genauer passen dürfen."""
    return {
        "kategorien": [{"id": k["id"], "name": k["name"], "beispiele": k["beispiele"],
                        "konto": konto_fuer(k["id"], sp)} for k in kategorien_alle(sp)],
        "konto": konto_namen_einkauf(konto_namen),
    }


def bon_aendern(sp: dict[str, Any], bon_id: str, werte: dict[str, Any], haushalt: list[str] | None = None
                ) -> dict[str, Any]:
    """Am ganzen Bon: nicht mitzählen (aus), Summe so lassen (summe_ok), Notiz, für wen (fuer, „*“ = automatisch)."""
    if bon_id not in sp["bons"]:
        return {"ok": False, "fehler": "Diesen Bon gibt es nicht."}
    h = sp["hand"].setdefault(bon_id, {})
    texte = []
    for feld, an, aus_ in (("aus", "Bon zählt nicht mehr mit.", "Bon zählt wieder mit."),
                           ("summe_ok", "Summe so gelassen.", "Summe wird wieder geprüft.")):
        if feld in werte:
            if werte[feld]:
                h[feld] = True
                texte.append(an)
            else:
                h.pop(feld, None)
                if feld == "aus":
                    von = h.pop("doppelt_von", None)
                    if h.pop("doppelt_auto", None) and von:  # ab 1.8.0: sonst wäre er gleich wieder von selbst weg
                        sp["verschieden"][paar_schluessel([bon_id, von])] = {"zeit": ""}
                    h.pop("doppelt_gesehen", None)
                texte.append(aus_)
    if "notiz" in werte:
        notiz = txt(werte.get("notiz"), 500)
        if notiz:
            h["notiz"] = notiz
        else:
            h.pop("notiz", None)
        texte.append("Notiz gespeichert." if notiz else "Notiz entfernt.")
    if "fuer" in werte:
        if werte["fuer"] == "*":
            h.pop("fuer", None)
            texte.append("Person wieder automatisch.")
        else:
            name = _person(werte["fuer"], haushalt or []) if werte["fuer"] else ""
            if werte["fuer"] and not name:
                return {"ok": False, "fehler": "Diese Person gibt es im Haushalt nicht."}
            h["fuer"] = name
            texte.append(f"Der Bon zählt für {name or 'die Familie'}.")
    if not h:
        sp["hand"].pop(bon_id, None)
    return {"ok": True, "text": " ".join(texte) or "Gespeichert."}


def _ohne_zeit(bon: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in bon.items() if k not in ("stand", "empfangen")}


def bon_uebernehmen(sp: dict[str, Any], bon_id: str, roh: Any, meta: dict[str, Any]) -> tuple[str, list[str]]:
    """Einen Bon (Feld „einkauf“) übernehmen. meta: quelle (assistent | lesen), dok, paperless_id, titel, person,
    stand. Rückgabe: neu | geaendert | gleich | fehler und Hinweise."""
    bon, hinweise = bon_sauber(roh)
    if bon is None:
        return "fehler", hinweise
    bon.update({"quelle": txt(meta.get("quelle"), 20), "dok": txt(meta.get("dok"), 20),
                "paperless_id": meta.get("paperless_id") if isinstance(meta.get("paperless_id"), int) else None,
                "titel": txt(meta.get("titel"), 120), "person": txt(meta.get("person"), 60),
                "stand": txt(meta.get("stand"), 40), "haendler_key": haendler_schluessel(bon["haendler"])})
    if not bon["datum"]:
        bon["datum"] = datum_iso(meta.get("datum"))
    alt = sp["bons"].get(bon_id)
    if alt is not None and _ohne_zeit(alt) == _ohne_zeit(bon):
        return "gleich", hinweise
    sp["bons"][bon_id] = bon
    produkte_lernen(sp, bon_id)
    return ("geaendert" if alt is not None else "neu"), hinweise


def doppelte_entfernen(sp: dict[str, Any]) -> list[str]:
    """Derselbe Kassenzettel aus zwei Quellen (Werte lesen und später im Assistenten): der aus dem Assistenten
    bleibt."""
    vom_assistenten = {b.get("paperless_id") for bid, b in sp["bons"].items()
                       if b.get("quelle") == "assistent" and b.get("paperless_id")}
    weg = [bid for bid, b in sp["bons"].items()
           if b.get("quelle") == "lesen" and b.get("paperless_id") in vom_assistenten]
    for bid in weg:
        sp["bons"].pop(bid, None)
        sp["hand"].pop(bid, None)
        sp["lesen"].pop(bid, None)
    return weg


# ---------------------------------------------------------------- peBs-Verbund (ab 1.6.0)

def verbund_bezuege(b: dict[str, Any]) -> list[str]:
    """Bezüge eines aufbereiteten Kassenzettels für die Zentrale im peBs Assistenten: Dokument im Assistenten,
    Paperless-Kennung, Buchung in peBs Kontoauszüge, schwach der Laden."""
    aus: list[str] = []
    dok = str(b.get("dok") or (b.get("id") if str(b.get("id") or "").startswith("d") else "") or "")
    if re.fullmatch(r"d[0-9a-z]{2,39}", dok):
        aus.append(f"dokument:{dok}")
    if b.get("paperless_id"):
        aus.append(f"paperless:{b['paperless_id']}")
    uid = str((b.get("buchung") or {}).get("uid") or "")
    if uid:
        aus.append(f"buchung:{uid}")
    if b.get("haendler_key"):
        aus.append(f"haendler:{str(b['haendler_key'])[:60]}")
    return aus


def verbund_suchen(bons: list[dict[str, Any]], bezuege: Any, karte: str) -> list[dict[str, Any]]:
    """Kassenzettel zu Bezügen anderer Integrationen (Dokument, Paperless-Kennung, Buchung)."""
    wunsch = {}
    for t in bezuege if isinstance(bezuege, list) else []:
        art, _, wert = str(t or "").partition(":")
        art = art.strip().lower()
        if art in ("dokument", "paperless") and wert.strip():
            wunsch[f"{art}:{wert.strip().lower()}"] = str(t)
        elif art == "buchung" and wert.strip():
            wunsch[f"buchung:{wert.strip()}"] = str(t)
    if not wunsch:
        return []
    aus = []
    for b in bons:
        eigene = [x if x.startswith("buchung:") else x.lower() for x in verbund_bezuege(b)]
        treffer = next((wunsch[k] for k in eigene if k in wunsch), None)
        if not treffer:
            continue
        d = str(b.get("datum") or "")
        teile = [f"{d[8:10]}.{d[5:7]}.{d[:4]}" if len(d) >= 10 else "", f"{b.get('anzahl') or 0} Artikel",
                 "nicht mitgezählt" if b.get("aus") else ""]
        summe = b.get("summe")
        aus.append({"art": "kassenzettel", "id": b["id"],
                    "titel": f"Kassenzettel {b.get('haendler') or ''}".strip()
                             + (f" {summe:.2f} €".replace(".", ",") if isinstance(summe, (int, float)) else ""),
                    "text": " · ".join(t for t in teile if t), "datum": d[:10] or None,
                    "betrag": summe, "bezug": treffer, "stark": True,
                    "link": {"karte": karte, "parameter": {"pebs_einkauf": b["id"]}}})
        if len(aus) >= 25:
            break
    return aus


LESEN_HINWEIS = ("Es ist ein Kassenzettel bzw. ein Einkauf. Füll das Feld einkauf nach einkauf_anleitung mit allen "
                 "Positionen.")


def korrektur(sp: dict[str, Any], bons: list[dict[str, Any]], d: dict[str, Any], karte: str) -> tuple[dict[str, Any], bool]:
    """Ab 1.7.0, Dienst ``verbund_korrektur`` (Vertrag in docs/verbund.md des peBs Assistenten): stand, weg (Bon zählt
    nicht mit), zurueck → (Antwort, geändert)."""
    bezuege = [f"{a}:{w}" for a, w in (("dokument", d.get("dokument")), ("paperless", d.get("paperless_id"))) if w]
    eigene = {t["id"]: t for t in verbund_suchen(bons, bezuege, karte)}
    je_id = {b["id"]: b for b in bons}
    aktion = str(d.get("aktion") or "stand")
    if aktion == "stand":
        return {"ok": True, "annehmen": "lesen", "lesen_hinweis": LESEN_HINWEIS, "posten": [
            {"id": i, "treffer": i, "titel": t["titel"], "weg": bool(je_id[i].get("aus")),
             "text": "zählt nicht mit" if je_id[i].get("aus") else "", "weg_text": "Kein Einkauf"}
            for i, t in eigene.items()]}, False
    bid = str(d.get("id") or "")
    if bid not in eigene:
        return {"ok": False, "fehler": "Diesen Kassenzettel gibt es nicht mehr."}, False
    if aktion not in ("weg", "zurueck"):
        return {"ok": False, "fehler": f"Unbekannte Aktion „{aktion}“."}, False
    r = bon_aendern(sp, bid, {"aus": aktion == "weg"})
    return r, bool(r.get("ok"))
