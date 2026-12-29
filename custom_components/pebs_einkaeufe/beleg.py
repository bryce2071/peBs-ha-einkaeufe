"""Belegformular (ab 1.14.0) – jeder Kassenbeleg als Formular, das du im peBs Assistenten jederzeit ändern kannst.

Wunsch des Nutzers vom 29.12.2026 („eindeutig und endgültig“): Kopf (Belegdatum, Zahlungsvermerk, Absender, Gesamtsumme,
MwSt., Netto, Brutto), je Zeile Stück, Einzelpreis, Gesamtpreis und Bezeichnung, daneben was es in der
Einkaufsauswertung ist (Kategorie – zum Suchen und mit „Neu anlegen“) und für wen, dazu ein großes Feld für alles, was
die Auswertung nicht braucht. Kann Claude alles zuordnen, ist der Beleg von selbst abgeschlossen; sonst steht er im
peBs Assistenten unter „Zu entscheiden“ – mit dem Foto daneben –, bis nichts mehr offen ist. Angezeigt und ausgefüllt
wird nur dort (Grundregel für alle peBs-Integrationen); hier liegen die Regeln, ohne Home Assistant.

Speicher: ``sp["beleg"][bon]`` = zu (Zeit, wenn abgeschlossen), von (claude | hand | alt), hand (du hast das Formular
gespeichert – Claudes Lesung überschreibt den Bon dann nicht mehr), geprueft (du hast „Abschließen“ gedrückt),
gelesen (der Bon, wie Claude ihn gelesen hat – für „Zurück auf Claudes Lesung“), gemeldet (was der peBs Assistent
zuletzt für Paperless bekam).
"""

from __future__ import annotations

import copy
import re
from typing import Any

from . import logik
from .const import (
    BELEG_TOLERANZ,
    BELEG_ZEILEN_MAX,
    KATEGORIE_TAGS,
    REST_MAX,
    TAG_OHNE,
    VERMERK_IDS,
    VERMERKE,
)

LIEST = ("geplant", "faellig", "laeuft")  # Claude liest den Bon gerade (neu)


def vermerk_von(b: dict[str, Any]) -> str:
    """Zahlungsvermerk eines aufbereiteten Bons: der gespeicherte, sonst aus den gelesenen Zahlungen."""
    if b.get("vermerk") in VERMERK_IDS:
        return b["vermerk"]
    arten = {z["art"] for z in b.get("zahlung") or [] if abs(z.get("betrag") or 0) >= 0.005}
    if arten == {"bar"}:
        return "bar"
    if arten == {"karte"}:
        return "karte"
    if arten == {"gutschein"}:
        return "gutschein"
    if len(arten) > 1:
        return "gemischt"
    return "bezahlt"


def _unklar(sp: dict[str, Any], b: dict[str, Any], q: dict[str, Any]) -> bool:
    """Hat die Zeile noch keine Zuordnung, zu der du oder Claude stehen? („Sonstiges“, das keiner gewählt hat)"""
    if q["typ"] != "ware" or q["kategorie"] != "sonstiges" or q.get("kategorie_von") in ("hand", "produkt_hand"):
        return False
    return not any((sp["entschieden"].get(k) or {}).get("so") for k in (q.get("produkt"), f"{b['id']}:{q['key']}") if k)


def offen(sp: dict[str, Any], b: dict[str, Any]) -> list[dict[str, Any]]:
    """Was an einem Beleg noch fehlt: [{art, text, key?}] – leer = Claude bzw. du konntet alles zuordnen."""
    aus: list[dict[str, Any]] = []
    stand = sp["beleg"].get(b["id"]) or {}
    if not b.get("haendler"):
        aus.append({"art": "absender", "text": "Der Absender fehlt – von wem ist der Beleg?"})
    if not b.get("datum"):
        aus.append({"art": "datum", "text": "Das Belegdatum fehlt."})
    if not b["pruefung"]["stimmt"] and not b.get("summe_ok"):
        diff = b["pruefung"]["differenz"]
        aus.append({"art": "summe", "text": (
            f"Die Zeilen ergeben {logik.euro(b['pruefung']['positionen'])}, die Gesamtsumme ist "
            f"{logik.euro(b['summe'])} – {logik.euro(abs(diff))} {'fehlen' if diff > 0 else 'zu viel'}.")})
    for nr, q in enumerate(b["positionen"], start=1):
        if q.get("preis_fehlt"):
            # ab 1.15.0: die Zeile steht an ihrem Platz, ihr Preis war nicht zu lesen (die Summe meldet sich dann auch)
            wie = "" if q.get("unlesbar") and not q.get("produkt") else f" („{logik.kurz(q['name'], 40)}“)"
            aus.append({"art": "preis", "key": q["key"], "text": (
                f"Zeile {nr}{wie}: Der Preis war nicht zu lesen – bitte vom Beleg ablesen.")})
        if q.get("unlesbar") and not q.get("produkt"):
            # kannst du die Zeile auch auf dem Beleg nicht lesen, genügt die Zuordnung – dann zählt nur die Kategorie
            if q.get("kategorie_von") != "hand":
                aus.append({"art": "bezeichnung", "key": q["key"], "text": (
                    f"Zeile {nr}: Die Bezeichnung fehlt – ist sie auch auf dem Beleg nicht zu lesen, genügt „Gehört zu“.")})
        elif _unklar(sp, b, q):
            aus.append({"art": "zuordnung", "key": q["key"],
                        "text": f"Zeile {nr} („{logik.kurz(q['name'], 40)}“): Wohin gehört das?"})
    if b.get("sicherheit") == "niedrig" and not stand.get("geprueft") and not aus:
        aus.append({"art": "unsicher", "text": "Claude war beim Lesen unsicher – bitte mit dem Beleg vergleichen."})
    return aus


def liest(sp: dict[str, Any], bon_id: str) -> bool:
    return (sp["lesen"].get(bon_id) or {}).get("status") in LIEST


def pflegen(sp: dict[str, Any], bons: list[dict[str, Any]], zeit: str) -> list[str]:
    """Nach jedem Rechnen: Belege ohne Offenes sind abgeschlossen (von selbst), Belege mit Offenem wieder offen.
    Beim ersten Lauf mit dem Formular gelten fertige Belege als „alt“ – an ihren Tags in Paperless ändert sich dann
    nichts. Rückgabe: Kennungen, deren Stand sich geändert hat."""
    erster = not sp["einstellungen"].get("beleg_seit")
    if erster:
        sp["einstellungen"]["beleg_seit"] = zeit
    da = {b["id"] for b in bons}
    for bid in [k for k in sp["beleg"] if k not in da]:
        sp["beleg"].pop(bid, None)
    neu: list[str] = []
    for b in bons:
        if liest(sp, b["id"]):
            continue  # Claude ist noch dran – erst danach steht fest, ob etwas offen bleibt
        stand = sp["beleg"].get(b["id"]) or {}
        fertig = bool(b.get("aus")) or not offen(sp, b)
        if fertig and not stand.get("zu"):
            sp["beleg"].setdefault(b["id"], {}).update(
                zu=zeit, von="alt" if erster else ("hand" if stand.get("hand") else "claude"))
            neu.append(b["id"])
        elif not fertig and stand.get("zu"):
            stand.pop("zu", None)
            stand.pop("von", None)
            neu.append(b["id"])
    return neu


def listen(sp: dict[str, Any], haushalt: list[str]) -> dict[str, Any]:
    """Auswahllisten des Formulars – einmal für alle Belege."""
    return {
        "kategorien": [{"wert": k["id"], "name": k["name"], "beispiele": k.get("beispiele") or "",
                        "eigen": bool(k.get("eigen"))} for k in logik.kategorien_alle(sp)],
        "personen": [{"wert": "", "name": "Familie"}] + [{"wert": h, "name": h} for h in haushalt],
        "vermerke": [{"wert": v["id"], "name": v["name"]} for v in VERMERKE],
    }


def formular(sp: dict[str, Any], b: dict[str, Any]) -> dict[str, Any]:
    """Ein aufbereiteter Bon als Formular (Werte, wie sie jetzt zählen – mit allem, was du schon geändert hast)."""
    stand = sp["beleg"].get(b["id"]) or {}
    fehlt = offen(sp, b)
    je_key: dict[str, dict[str, Any]] = {}
    for x in fehlt:
        if x.get("key"):
            je_key.setdefault(x["key"], x)  # je Zeile die erste Meldung (Preis vor Bezeichnung vor Zuordnung)
    arten: dict[str, list[str]] = {}
    for x in fehlt:
        if x.get("key"):
            arten.setdefault(x["key"], []).append(x["art"])
    zeilen = []
    for nr, q in enumerate(b["positionen"][:BELEG_ZEILEN_MAX], start=1):
        menge = q.get("menge") or 1
        unbenannt = bool(q.get("unlesbar") and not q.get("produkt"))
        zeilen.append({
            "key": q["key"], "nr": nr, "menge": menge, "einheit": q.get("einheit") or "stk",
            "einzelpreis": None if q.get("preis_fehlt") else (logik.r2(q["preis"] / menge) if menge else q["preis"]),
            "preis": None if q.get("preis_fehlt") else q["preis"], "preis_fehlt": bool(q.get("preis_fehlt")),
            "offen_arten": arten.get(q["key"]) or [],
            "name": "" if unbenannt else q.get("name") or q.get("text") or "", "text": q.get("text") or "",
            # „Sonstiges“, das keiner gewählt hat, steht leer da – so sieht keine Zuordnung gewählt aus, die es nicht ist
            "kategorie": "" if _unklar(sp, b, q) or (unbenannt and q.get("kategorie_von") != "hand") else q["kategorie"],
            "von": q.get("kategorie_von") or "", "fuer": q.get("fuer") or "", "typ": q["typ"],
            "offen": (je_key.get(q["key"]) or {}).get("art") or "",
        })
    return {
        "id": b["id"], **logik._dok_felder(b),  # noqa: SLF001
        "kopf": {"datum": b.get("datum") or "", "uhrzeit": b.get("uhrzeit") or "", "absender": b.get("haendler") or "",
                 "filiale": b.get("filiale") or "", "vermerk": vermerk_von(b), "summe": b.get("summe"),
                 "mwst": b.get("mwst"), "netto": b.get("netto_summe"), "brutto": b.get("brutto")},
        "zeilen": zeilen, "mehr_zeilen": max(0, len(b["positionen"]) - BELEG_ZEILEN_MAX),
        "rest": b.get("rest") or "", "hinweis": b.get("hinweis") or "",
        "offen": [x["text"] for x in fehlt], "offen_arten": sorted({x["art"] for x in fehlt}),
        "pruefung": b["pruefung"], "zu": stand.get("zu") or "", "von": stand.get("von") or "",
        "hand": bool(stand.get("hand")), "liest": liest(sp, b["id"]), "aus": bool(b.get("aus")),
        "zurueck": isinstance(stand.get("gelesen"), dict), "neu_lesen": bool(b.get("paperless_id")),
    }


def eintrag(sp: dict[str, Any], b: dict[str, Any]) -> dict[str, Any]:
    """Eintrag für „Zu entscheiden“ im peBs Assistenten – das Formular steht im Feld ``beleg``."""
    f = formular(sp, b)
    return {
        "id": f"beleg:{b['id']}", "datum": b["datum"], "titel": f"{b['haendler'] or 'Beleg'} – Beleg prüfen",
        "unter": " · ".join(x for x in (f"{b['anzahl']} Artikel", logik.euro(b["summe"]),
                                         f"{len(f['offen'])} offen" if f["offen"] else "") if x),
        "betrag": -b["summe"], **logik._dok_felder(b), "beleg": f, "aktionen": [],  # noqa: SLF001
    }


def eintraege(sp: dict[str, Any], bons: list[dict[str, Any]], maximal: int) -> list[dict[str, Any]]:
    aus = [eintrag(sp, b) for b in bons
           if not b.get("aus") and not liest(sp, b["id"]) and not (sp["beleg"].get(b["id"]) or {}).get("zu")]
    aus.sort(key=lambda x: x["datum"], reverse=True)
    return aus[:maximal]


def offen_anzahl(sp: dict[str, Any], bons: list[dict[str, Any]]) -> int:
    return sum(1 for b in bons if not b.get("aus") and not liest(sp, b["id"])
               and not (sp["beleg"].get(b["id"]) or {}).get("zu"))


# ---------------------------------------------------------------- Speichern

def _zahl(wert: Any) -> float | None:
    if wert is None or (isinstance(wert, str) and not wert.strip()):
        return None
    return logik.zahl(wert)


def _datum(wert: Any) -> str:
    """JJJJ-MM-TT – auch aus „TT.MM.JJJJ“ (wenn das Datumsfeld des Browsers nicht greift)."""
    s = str(wert or "").strip()
    if m := re.fullmatch(r"(\d{1,2})\.(\d{1,2})\.(\d{4})", s):
        s = f"{m.group(3)}-{int(m.group(2)):02d}-{int(m.group(1)):02d}"
    return logik.datum_iso(s)


def _fehler(text: str) -> dict[str, Any]:
    return {"ok": False, "fehler": text}


def speichern(sp: dict[str, Any], b: dict[str, Any], werte: Any, *, abschliessen: bool, haushalt: list[str],
              zeit: str) -> dict[str, Any]:
    """Das ausgefüllte Formular übernehmen. ``b`` = der aufbereitete Bon (wie er im Formular stand), ``werte`` =
    {kopf, zeilen, rest}. Geprüft wird alles, bevor sich etwas ändert. Danach ist der Bon so, wie du ihn eingetragen
    hast; Claudes Lesung bleibt für „Zurück auf Claudes Lesung“ erhalten und überschreibt ihn nicht mehr."""
    bon_id = b["id"]
    alt = sp["bons"].get(bon_id)
    if not alt or not isinstance(werte, dict):
        return _fehler("Diesen Beleg gibt es nicht (mehr).")
    kopf = werte.get("kopf") if isinstance(werte.get("kopf"), dict) else {}
    roh_zeilen = werte.get("zeilen") if isinstance(werte.get("zeilen"), list) else None
    if roh_zeilen is None:
        return _fehler("Die Zeilen des Belegs fehlen.")
    if len(roh_zeilen) > BELEG_ZEILEN_MAX:
        return _fehler(f"Mehr als {BELEG_ZEILEN_MAX} Zeilen – bitte in peBs Einkäufe ändern.")
    if len(b["positionen"]) > BELEG_ZEILEN_MAX:
        return _fehler("Dieser Beleg hat mehr Zeilen, als das Formular zeigt – er lässt sich hier nicht speichern.")
    # --- Kopf
    datum = _datum(kopf.get("datum")) if kopf.get("datum") else ""
    if kopf.get("datum") and not datum:
        return _fehler("Belegdatum: bitte als Datum eintragen (TT.MM.JJJJ).")
    summe = _zahl(kopf.get("summe"))
    if summe is None:
        return _fehler("Gesamtsumme: bitte den Betrag eintragen.")
    extra: dict[str, float] = {}
    for feld, name in (("mwst", "MwSt."), ("netto", "Netto"), ("brutto", "Brutto")):
        if str(kopf.get(feld) if kopf.get(feld) is not None else "").strip():
            x = _zahl(kopf.get(feld))
            if x is None:
                return _fehler(f"{name}: bitte einen Betrag eintragen oder das Feld leer lassen.")
            extra[feld] = logik.r2(x)
    vermerk = str(kopf.get("vermerk") or "")
    if vermerk and vermerk not in VERMERK_IDS:
        return _fehler("Zahlungsvermerk: bitte aus der Liste wählen.")
    uhrzeit = ""
    if m := logik._ZEIT.match(str(kopf.get("uhrzeit") or "").strip()):  # noqa: SLF001
        uhrzeit = f"{int(m.group(1)):02d}:{m.group(2)}"
    # --- Zeilen
    alte = {q["key"]: (q, p) for q, p in zip(b["positionen"], _roh_positionen(sp, b), strict=False)}
    neue: list[dict[str, Any]] = []
    wahl: list[dict[str, Any]] = []
    for nr, z in enumerate(roh_zeilen, start=1):
        if not isinstance(z, dict):
            continue
        name = logik.txt(z.get("name"), 80)
        menge, einzel, preis = _zahl(z.get("menge")), _zahl(z.get("einzelpreis")), _zahl(z.get("preis"))
        q, p = alte.get(str(z.get("key") or "")) or (None, None)
        if not name and preis is None and einzel is None and q is None:
            continue  # leere neue Zeile – eine Zeile vom Beleg bleibt an ihrem Platz, auch wenn noch alles fehlt
        if menge is None or menge <= 0:
            menge = 1.0
        if preis is None and einzel is not None:
            preis = logik.r2(menge * einzel)
        preis_fehlt = preis is None
        if preis_fehlt:
            # ab 1.15.0: kein Abbruch – die Zeile bleibt an ihrem Platz und als „Preis fehlt“ offen
            preis = 0.0
        if einzel is not None and abs(menge * einzel - preis) > BELEG_TOLERANZ + 0.005 * abs(preis):
            return _fehler(f"Zeile {nr}: {_menge_text(menge)} × {logik.euro(einzel)} sind "
                           f"{logik.euro(menge * einzel)}, als Gesamtpreis steht {logik.euro(preis)}.")
        kat = str(z.get("kategorie") or "")
        if kat and not logik.kat_ok(kat, sp):
            return _fehler(f"Zeile {nr}: Diese Zuordnung gibt es nicht – bitte aus der Liste wählen oder neu anlegen.")
        fuer = z.get("fuer")
        if fuer and not logik._person(fuer, haushalt):  # noqa: SLF001
            return _fehler(f"Zeile {nr}: Diese Person gibt es im Haushalt nicht.")
        pos: dict[str, Any] = dict(p) if p else {"typ": "pfand" if kat == "pfand" else "ware", "einheit": "stk",
                                                 "sorte": "", "konto": "", "fuer": "", "kategorie": ""}
        geaendert = q is None or bool(name and logik.norm(name) != logik.norm(q.get("name")))
        if q is not None and q.get("unlesbar") and not q.get("produkt") and not name:
            geaendert = False  # die Bezeichnung bleibt offen
        if geaendert and name:
            # eine andere Bezeichnung ist ein anderer Artikel: Text und Name neu, so findet oder lernt er sein Produkt
            pos.update(text=name, name=name, sorte="" if q is None else pos.get("sorte") or "")
            if q is not None:
                pos.pop("inhalt", None)
                pos.pop("inhalt_einheit", None)
                pos["konto"] = ""
        elif not name and q is None:
            return _fehler(f"Zeile {nr}: Die Bezeichnung fehlt.")
        pos.update(menge=round(menge, 3), preis=logik.r2(preis))
        pos.pop("rabatt", None)
        if preis_fehlt:
            pos["preis_fehlt"] = True
        else:
            pos.pop("preis_fehlt", None)
        if kat == "pfand":
            pos["typ"] = "pfand"
        elif kat and pos.get("typ") == "pfand":
            pos["typ"] = "ware"
        neue.append(pos)
        wahl.append({"kategorie": kat, "fuer": fuer, "q": q, "neu_name": geaendert and bool(name)})
    if not neue:
        return _fehler("Der Beleg hat keine Zeile – trag mindestens eine ein (Bezeichnung und Gesamtpreis).")
    # --- alles geprüft: übernehmen
    stand = sp["beleg"].setdefault(bon_id, {})
    if not isinstance(stand.get("gelesen"), dict):
        stand["gelesen"] = {"bon": copy.deepcopy(alt), "hand": copy.deepcopy(sp["hand"].get(bon_id) or {})}
    for nr, pos in enumerate(neue, start=1):
        pos["nr"] = nr
    bon = {**alt, "positionen": neue, "summe": logik.r2(summe), "datum": datum or alt.get("datum") or "",
           "uhrzeit": uhrzeit, "haendler": logik.txt(kopf.get("absender"), 60),
           "filiale": logik.txt(kopf.get("filiale"), 80) if "filiale" in kopf else alt.get("filiale") or "",
           "sicherheit": "hoch", "rest": str(werte.get("rest") or "").strip()[:REST_MAX]}
    bon["haendler_key"] = logik.haendler_schluessel(bon["haendler"])
    for feld in ("mwst", "netto", "brutto"):
        if feld in extra:
            bon[feld] = extra[feld]
        else:
            bon.pop(feld, None)
    if vermerk:
        bon["vermerk"] = vermerk
        if vermerk in ("bar", "karte", "gutschein"):
            bon["zahlung"] = [{"art": vermerk, "betrag": logik.r2(summe)}]
        elif vermerk != "gemischt":
            bon["zahlung"] = []
    if not bon["rest"]:
        bon.pop("rest", None)
    sp["bons"][bon_id] = bon
    # Zuordnungen von Hand je Zeile neu aufbauen (die Schlüssel hängen am Text) – Mengen und Beträge stehen jetzt im Bon
    hand_bon = sp["hand"].setdefault(bon_id, {})
    alt_hand = hand_bon.get("positionen") or {}
    hand_bon.pop("dazu", None)
    hand_bon.pop("summe_ok", None)
    neu_hand: dict[str, dict[str, Any]] = {}
    for key, pos, w in zip(logik.positions_schluessel(neue), neue, wahl, strict=True):
        q = w["q"]
        h: dict[str, Any] = {}
        if q is not None and not w["neu_name"]:
            h = {k: v for k, v in (alt_hand.get(q["key"]) or {}).items() if k in ("produkt", "kategorie", "fuer")}
        kat = w["kategorie"]
        if kat and kat != "pfand" and (q is None or w["neu_name"] or kat != q["kategorie"] or kat == "sonstiges"
                                       or (q.get("unlesbar") and not q.get("produkt"))):
            h["kategorie"] = kat
            pid = q.get("produkt") if q is not None and not w["neu_name"] else ""
            prod = sp["produkte"].get(pid) if pid else None
            if prod is not None and not prod.get("kategorie_hand") and prod.get("kategorie") in ("", "sonstiges", None) \
                    and kat != "sonstiges":
                prod["kategorie"], prod["kategorie_hand"] = kat, True  # gilt dann für alle Käufe dieses Produkts
        elif not kat:
            h.pop("kategorie", None)
        if isinstance(w["fuer"], str):
            person = logik._person(w["fuer"], haushalt) if w["fuer"] else ""  # noqa: SLF001
            if q is None or w["neu_name"] or person != (q.get("fuer") or ""):
                h["fuer"] = person
        if pos["typ"] == "ware" and kat and kat != "sonstiges" and pos.get("kategorie") in ("", "sonstiges", None):
            pos["kategorie"] = kat  # ein neues Produkt aus dieser Zeile lernt die Kategorie gleich mit
        if h:
            neu_hand[key] = h
    if neu_hand:
        hand_bon["positionen"] = neu_hand
    else:
        hand_bon.pop("positionen", None)
    if not hand_bon:
        sp["hand"].pop(bon_id, None)
    stand.update(hand=True, zeit=zeit)
    if abschliessen:
        stand["geprueft"] = True
    else:
        stand.pop("geprueft", None)
    (sp["lesen"].get(bon_id) or {}).pop("selbst", None)
    logik.produkte_lernen(sp, bon_id)
    return {"ok": True}


def _menge_text(menge: float) -> str:
    return f"{menge:g}".replace(".", ",")


def _roh_positionen(sp: dict[str, Any], b: dict[str, Any]) -> list[dict[str, Any]]:
    """Die gespeicherten Positionen in der Reihenfolge der aufbereiteten (zugezählte Zeilen ohne Namen fehlen dort)."""
    bon = sp["bons"].get(b["id"]) or {}
    je = dict(zip(logik.positions_schluessel(bon.get("positionen") or []), bon.get("positionen") or [], strict=False))
    return [je.get(q["key"]) or {} for q in b["positionen"]]


def zuruecksetzen(sp: dict[str, Any], bon_id: str) -> dict[str, Any]:
    """„Zurück auf Claudes Lesung“: der Bon, wie Claude ihn gelesen hat, mit deinen Zuordnungen von damals."""
    stand = sp["beleg"].get(bon_id) or {}
    g = stand.get("gelesen")
    if bon_id not in sp["bons"] or not isinstance(g, dict):
        return _fehler("Zu diesem Beleg gibt es keine frühere Lesung.")
    sp["bons"][bon_id] = g["bon"]
    if g.get("hand"):
        sp["hand"][bon_id] = g["hand"]
    else:
        sp["hand"].pop(bon_id, None)
    for k in ("gelesen", "hand", "geprueft", "zeit", "zu", "von"):
        stand.pop(k, None)
    logik.produkte_lernen(sp, bon_id)
    return {"ok": True, "text": "Der Beleg steht wieder so da, wie Claude ihn gelesen hat."}


def neu_lesen_erlauben(sp: dict[str, Any], bon_id: str) -> None:
    """Vor „Claude neu lesen lassen“: die neue Lesung darf den von Hand gespeicherten Bon ersetzen."""
    stand = sp["beleg"].get(bon_id) or {}
    for k in ("hand", "geprueft", "zu", "von"):
        stand.pop(k, None)


def von_hand(sp: dict[str, Any], bon_id: str) -> bool:
    return bool((sp["beleg"].get(bon_id) or {}).get("hand"))


# ---------------------------------------------------------------- Tags in Paperless (setzt der peBs Assistent)

def tags_regeln(sp: dict[str, Any]) -> dict[str, list[str]]:
    """Tags je Kategorie: der Standard, darüber deine Änderungen (einstellungen.tags), eigene Kategorien = ihr Name."""
    aus = {k: list(v) for k, v in KATEGORIE_TAGS.items()}
    for kid, x in (sp.get("kategorien") or {}).items():
        aus[kid] = [str(x.get("name") or kid)]
    for kid, namen in (sp["einstellungen"].get("tags") or {}).items():
        if kid in aus and isinstance(namen, list):
            aus[kid] = [logik.txt(n, 60) for n in namen if logik.txt(n, 60)][:4]
    return aus


def tags_setzen(sp: dict[str, Any], kategorie: str, namen: Any) -> dict[str, Any]:
    """Tags einer Kategorie ändern (Liste oder Text mit Komma; None = wieder der Standard)."""
    if not logik.kat_ok(kategorie, sp):
        return _fehler("Unbekannte Kategorie.")
    merk = sp["einstellungen"].setdefault("tags", {})
    if namen is None:
        merk.pop(kategorie, None)
    else:
        if isinstance(namen, str):
            namen = namen.split(",")
        merk[kategorie] = [logik.txt(n, 60) for n in namen or [] if logik.txt(n, 60)][:4]
    if not merk:
        sp["einstellungen"].pop("tags", None)
    return {"ok": True, "tags": tags_regeln(sp)[kategorie]}


def tags_fuer(sp: dict[str, Any], b: dict[str, Any]) -> list[str]:
    """Tags eines Belegs aus seinen Kategorien – der Tag mit dem größten Betrag zuerst (mehrere Kategorien mit
    demselben Tag zählen zusammen)."""
    regeln = tags_regeln(sp)
    je: dict[str, float] = {}
    for kid, betrag in (b.get("kategorien") or {}).items():
        for name in regeln.get(kid) or []:
            je[name] = je.get(name, 0.0) + abs(betrag)
    aus = [name for name, _ in sorted(je.items(), key=lambda x: -x[1])]
    return (aus or [TAG_OHNE])[:8]


def meldungen(sp: dict[str, Any], bons: list[dict[str, Any]], maximal: int) -> list[dict[str, Any]]:
    """Was der peBs Assistent wissen muss, je Beleg in Paperless: offen (bleibt im Posteingang, keine Tags) oder
    abgeschlossen mit den Tags aus den Kategorien. Nur, was sich seit der letzten Meldung geändert hat. Belege, die es
    schon vor dem Formular gab („alt“), gehen ohne Tags hinaus – an ihnen ändert sich in Paperless nichts."""
    aus = []
    for b in bons:
        pid = b.get("paperless_id")
        if not isinstance(pid, int) or pid <= 0:
            continue
        stand = sp["beleg"].get(b["id"]) or {}
        zu = bool(stand.get("zu")) and not liest(sp, b["id"])  # liest Claude gerade neu, gilt der Beleg als offen
        m: dict[str, Any] = {"paperless_id": pid, "bon": b["id"], "stand": "abgeschlossen" if zu else "offen"}
        if zu and stand.get("von") != "alt" and not b.get("aus"):
            m["tags"] = tags_fuer(sp, b)
        if stand.get("gemeldet") != _marke(m):
            aus.append(m)
    return aus[:maximal]


def _marke(m: dict[str, Any]) -> str:
    return f"{m['stand']}|{'¦'.join(m['tags']) if 'tags' in m else '-'}"


def gemeldet(sp: dict[str, Any], m: dict[str, Any]) -> None:
    sp["beleg"].setdefault(m["bon"], {})["gemeldet"] = _marke(m)
