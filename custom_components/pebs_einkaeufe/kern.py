"""Ablauf in Home Assistant: Bons vom peBs Assistenten holen, Buchungen von peBs Kontoauszüge, rechnen, Dienste."""

from __future__ import annotations

import asyncio
from collections.abc import Callable
import copy
from datetime import timedelta
import logging
import time
from typing import Any

from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.dispatcher import async_dispatcher_connect, async_dispatcher_send
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util

from . import beleg, logik, quellen
from .const import (
    ASSISTENT_BELEG_STAND,
    ASSISTENT_DOMAIN,
    ASSISTENT_EREIGNIS_WERTE,
    ASSISTENT_SIGNAL,
    BELEG_MELDEN_MAX,
    DOMAIN,
    EREIGNIS_NEU,
    INTERVALL_MIN,
    KARTE_TYP,
    KATEGORIE_IDS,
    KONTO_SIGNAL,
    KONTO_STANDARD,
    NACHHOLEN_JE_LAUF,
    NACHLAUF_S,
    SELBST_LESEN_H,
    NAME,
    SIGNAL_NEU,
    SPEICHER_SCHLUESSEL,
    SPEICHER_VERSION,
    START_VERZOEGERUNG_S,
    VERBUND_NAME,
    VERSION,
    ZU_ENTSCHEIDEN_MAX,
)
from .nach_start import async_call_later, async_track_time_interval

_LOGGER = logging.getLogger(__name__)
ORTE_S = 10 * 60
POSITIONEN_TAGE = 92  # so weit zurück liefert „daten“ die Positionen jedes Bons (ältere auf Wunsch)
VERLAUF_MAX = 24  # Preise je Produkt in „daten“ (alle auf Wunsch)


def _karten(knoten: Any, tiefe: int = 0) -> Any:
    """Alle Karten unter einer Ansicht (auch in Abschnitten, Stapeln und bedingten Karten)."""
    if tiefe > 10:
        return
    if isinstance(knoten, list):
        for x in knoten:
            yield from _karten(x, tiefe + 1)
    elif isinstance(knoten, dict):
        if tiefe and isinstance(knoten.get("type"), str):
            yield knoten
        for wert in knoten.values():
            if isinstance(wert, (dict, list)):
                yield from _karten(wert, tiefe + 1)


class Kern:
    """Hält Speicher, Bons und Auswertung."""

    def __init__(self, hass: HomeAssistant, entry: ConfigEntry) -> None:
        self.hass = hass
        self.entry = entry
        self.store: Store = Store(hass, SPEICHER_VERSION, SPEICHER_SCHLUESSEL)
        self.sp: dict[str, Any] = logik.speicher_leer()
        self.konto_namen: list[str] = []
        self.bons: list[dict[str, Any]] = []
        self.statistik: dict[str, Any] = {}
        self.stand: dict[str, Any] = {"zeit": None, "laeuft": False, "fehler": [], "quellen": {}}
        self._abmelden: list[Callable[[], None]] = []
        self._sperre = asyncio.Lock()
        self._nachlauf: dict[str, Callable[[], None]] = {}
        self._orte: dict[str, Any] = {}
        self._orte_zeit = 0.0
        self._meldet = False  # ab 1.14.0: Belege gehen gerade an den peBs Assistenten
        self._fuer_konto = ""  # Fingerabdruck der Bons für peBs Kontoauszüge (Ereignis nur bei Änderung)

    # ------------------------------------------------------------ Start und Speicher

    async def async_laden(self) -> None:
        self.sp = logik.speicher_sauber(await self.store.async_load())
        self.konto_namen = list(self.sp["einstellungen"].get("konto_namen") or [])
        logik.eigene_merken(self.sp)  # ab 1.14.0: Namen deiner eigenen Kategorien
        # ab 1.3.0: nicht lesbare Zeilen ohne gemeinsames Produkt; ab 1.15.1: geratene Namen weg
        if logik.unlesbare_loesen(self.sp) + logik.geratene_loesen(self.sp):
            self._speichern()
        await self._rechnen()

    async def async_start(self) -> None:
        self._abmelden.append(async_call_later(self.hass, START_VERZOEGERUNG_S, self._zeitplan))
        self._abmelden.append(async_track_time_interval(self.hass, self._zeitplan, timedelta(minutes=INTERVALL_MIN)))
        for signal, teil in ((ASSISTENT_SIGNAL, "dok"), (KONTO_SIGNAL, "konto")):
            self._abmelden.append(async_dispatcher_connect(
                self.hass, signal, callback(lambda *_a, t=teil: self._anstossen(t))))
        self._abmelden.append(self.hass.bus.async_listen(ASSISTENT_EREIGNIS_WERTE, self._werte_gelesen))

    @callback
    def async_stop(self) -> None:
        for weg in self._abmelden:
            weg()
        self._abmelden.clear()
        for weg in self._nachlauf.values():
            weg()
        self._nachlauf.clear()

    def _speichern(self) -> None:
        self.store.async_delay_save(lambda: self.sp, 2)

    @callback
    def _werte_gelesen(self, event: Any) -> None:
        if (event.data or {}).get("herkunft") == DOMAIN:
            self._anstossen("lesen")

    @callback
    def _anstossen(self, teil: str) -> None:
        """Eine Quelle hat Neues – kurz sammeln, dann nur sie neu lesen (der Assistent meldet sich oft)."""
        if teil in self._nachlauf:
            return

        async def los(_jetzt: Any = None) -> None:
            self._nachlauf.pop(teil, None)
            await self.aktualisieren(f"neu:{teil}", teile={teil})

        self._nachlauf[teil] = async_call_later(self.hass, NACHLAUF_S * (3 if teil == "konto" else 1), los)

    async def _zeitplan(self, *_: Any) -> None:
        await self.aktualisieren("zeitplan")

    def haushalt(self) -> list[str]:
        """Personen im Haushalt: die Personen in Home Assistant (Anzeigename), wie im peBs Assistent."""
        namen: list[str] = []
        for zustand in self.hass.states.async_all("person"):
            name = str(zustand.attributes.get("friendly_name") or zustand.entity_id.split(".", 1)[-1]).strip()
            if name and name not in namen:
                namen.append(name)
        return sorted(namen)

    # ------------------------------------------------------------ Lesen und Rechnen

    async def aktualisieren(self, grund: str = "hand", teile: set[str] | None = None) -> dict[str, Any]:
        """Quellen lesen (teile: dok, lesen, konto – ohne: alle) und neu rechnen."""
        async with self._sperre:
            teile = teile or {"dok", "lesen", "konto"}
            self.stand["laeuft"] = True
            async_dispatcher_send(self.hass, SIGNAL_NEU)
            fehler: list[str] = []
            stand: dict[str, Any] = dict(self.stand.get("quellen") or {})
            zahlen = {"neu": 0, "geaendert": 0, "weg": 0}
            if "dok" in teile:
                try:
                    dok = await quellen.belege_holen(self.hass)
                    if dok.get("da"):
                        self._belege_uebernehmen(dok["dokumente"], zahlen)
                    stand["assistent"] = {"da": bool(dok.get("da")), "alt": bool(dok.get("alt")),
                                          "kassenzettel": len(dok.get("dokumente") or [])}
                except quellen.QuelleFehler as err:
                    fehler.append(str(err))
            if "lesen" in teile:
                try:
                    lesen = await quellen.lesen_holen(self.hass)
                    if lesen.get("da"):
                        self._lesen_uebernehmen(lesen["eintraege"], zahlen)
                    stand["lesen"] = {"da": bool(lesen.get("da")), "auftraege": len(lesen.get("eintraege") or []),
                                      "naechster_lauf": lesen.get("naechster_lauf") or ""}
                except quellen.QuelleFehler as err:
                    fehler.append(str(err))
            if logik.doppelte_entfernen(self.sp):
                zahlen["weg"] += 1
            if "konto" in teile:
                try:
                    ko = await quellen.konto_holen(self.hass)
                    if ko.get("da"):
                        if ko.get("namen"):
                            self.konto_namen = ko["namen"]
                            self.sp["einstellungen"]["konto_namen"] = ko["namen"]
                        if ko.get("einkaeufe") is not None:
                            self.sp["buchungen"] = {k: v for k, v in ko["einkaeufe"].items() if k in self.sp["bons"]}
                    stand["konto"] = {"da": bool(ko.get("da")), "alt": bool(ko.get("alt")),
                                      "zugeordnet": len(self.sp["buchungen"]),
                                      "einkaeufe": ko.get("einkaeufe") is not None}
                except quellen.QuelleFehler as err:
                    fehler.append(str(err))
            await self._rechnen()
            # ab 1.8.0: sicher doppelte Kassenzettel von selbst aussortieren (nur Meldung, keine Frage)
            if logik.dubletten_aussortieren(self.sp, self.bons, dt_util.now().isoformat(timespec="seconds")):
                await self._rechnen()
            # ab 1.11.0: nicht Lesbares einmal von selbst mit den Bildern nachlesen lassen
            await self._selbst_nachlesen()
            self._belege_pflegen()
            self._speichern()
            self.stand.update(zeit=dt_util.now().isoformat(timespec="seconds"), laeuft=False, fehler=fehler,
                              quellen=stand, grund=grund)
            if fehler:
                _LOGGER.warning("%s: %s", NAME, "; ".join(fehler))
        async_dispatcher_send(self.hass, SIGNAL_NEU)
        self._konto_melden()
        await self._belege_melden()
        return {"ok": not fehler, "fehler": "; ".join(fehler), **zahlen, "bons": len(self.sp["bons"])}

    def _belege_uebernehmen(self, dokumente: list[dict[str, Any]], zahlen: dict[str, int]) -> None:
        """Kassenzettel aus dem Assistenten: neue übernehmen, geänderte erneuern, verschwundene entfernen. Ein Bon, den
        Claude nach einem Auftrag „neu lesen“ gelesen hat, bleibt so, bis der Assistent ihn neu auswertet."""
        da: set[str] = set()
        for d in dokumente:
            bid = str(d.get("id") or "")
            if not bid or not isinstance(d.get("einkauf"), dict):
                continue
            da.add(bid)
            if beleg.von_hand(self.sp, bid):
                continue  # ab 1.14.0: im Belegformular von Hand gespeichert – bleibt, bis du Claude neu lesen lässt
            gelesen = self.sp["lesen"].get(bid) or {}
            if gelesen.get("uebernommen") and str(gelesen["uebernommen"]) >= str(d.get("stand") or ""):
                continue  # die Version aus „neu lesen“ ist neuer als die Auswertung
            zustand, _h = logik.bon_uebernehmen(self.sp, bid, d["einkauf"], {
                "quelle": "assistent", "dok": bid, "paperless_id": d.get("paperless_id"), "titel": d.get("titel"),
                "person": d.get("person"), "stand": d.get("stand"), "datum": d.get("datum")})
            if zustand in ("neu", "geaendert"):
                zahlen[zustand] += 1
        for bid, bon in list(self.sp["bons"].items()):
            if bon.get("quelle") == "assistent" and bid not in da:
                self.sp["bons"].pop(bid, None)
                self.sp["beleg"].pop(bid, None)
                zahlen["weg"] += 1

    def _lesen_uebernehmen(self, eintraege: list[dict[str, Any]], zahlen: dict[str, int]) -> None:
        """Antworten auf „Werte lesen“: ältere Kassenzettel (p…) und neu gelesene Bons."""
        for e in eintraege:
            bid = str(e.get("schluessel") or "")
            if not bid:
                continue
            merk = self.sp["lesen"].setdefault(bid, {})
            merk.update(auftrag=e.get("auftrag"), status=e.get("status"), antwort=e.get("antwort") or "",
                        fehler=e.get("fehler") or "", paperless_id=e.get("paperless_id"))
            # liegt der Kassenzettel auch als Dokument im Assistenten (ab Assistent 1.51.1: dok), dort öffnen
            dok = str(e.get("dok") or "")
            if dok and bid in self.sp["bons"] and not self.sp["bons"][bid].get("dok"):
                self.sp["bons"][bid]["dok"] = dok
            if e.get("status") != "beantwortet" or not isinstance(e.get("einkauf"), dict):
                continue
            if merk.get("uebernommen") == (e.get("beantwortet") or "x"):
                continue
            if beleg.von_hand(self.sp, bid):  # ab 1.14.0: dein Formular geht einer älteren Antwort vor
                merk["uebernommen"] = e.get("beantwortet") or dt_util.now().isoformat(timespec="seconds")
                continue
            alt = self.sp["bons"].get(bid) or {}
            zustand, hinweise = logik.bon_uebernehmen(self.sp, bid, e["einkauf"], {
                "quelle": alt.get("quelle") or "lesen", "dok": alt.get("dok") or dok,
                "paperless_id": e.get("paperless_id"), "titel": alt.get("titel") or e.get("titel") or "",
                "person": alt.get("person") or "", "stand": e.get("beantwortet") or ""})
            merk["uebernommen"] = e.get("beantwortet") or dt_util.now().isoformat(timespec="seconds")
            if zustand == "fehler":
                merk["fehler"] = "; ".join(hinweise) or "Claude hat keine Positionen gelesen."
            elif zustand in ("neu", "geaendert"):
                zahlen[zustand] += 1
                (self.sp["hand"].get(bid) or {}).pop("summe_ok", None)

    @staticmethod
    def _rechnen_sync(sp: dict[str, Any], konto_namen: list[str], haushalt: list[str], heute: str
                      ) -> tuple[list[dict[str, Any]], dict[str, Any]]:
        bons = logik.alle_aufbereiten(sp, konto_namen=konto_namen, haushalt=haushalt)
        return bons, logik.auswerten(sp, bons, heute)

    async def _rechnen(self) -> None:
        self._rechnung = getattr(self, "_rechnung", 0) + 1
        nr = self._rechnung
        bons, statistik = await self.hass.async_add_executor_job(
            self._rechnen_sync, copy.deepcopy(self.sp), list(self.konto_namen), self.haushalt(),
            dt_util.now().date().isoformat())
        if nr == self._rechnung:
            self.bons, self.statistik = bons, statistik

    def _konto_melden(self) -> None:
        """peBs Kontoauszüge holt die Bons neu, wenn sich etwas geändert hat, das dort zählt."""
        abdruck = logik.kurz_id(repr(logik.bons_fuer_konto(self.bons)), laenge=16)
        if abdruck != self._fuer_konto:
            erst = not self._fuer_konto
            self._fuer_konto = abdruck
            if not erst or self.bons:
                self.hass.bus.async_fire(EREIGNIS_NEU, {"bons": len(self.bons)})

    async def _nach_aenderung(self) -> None:
        await self._rechnen()
        self._belege_pflegen()
        self._speichern()
        async_dispatcher_send(self.hass, SIGNAL_NEU)
        self._konto_melden()
        await self._belege_melden()

    # ------------------------------------------------------------ Belegformular (ab 1.14.0, Regeln in beleg.py)

    def _belege_pflegen(self) -> None:
        """Belege ohne Offenes schließen sich selbst ab, Belege mit Offenem stehen wieder im peBs Assistenten."""
        beleg.pflegen(self.sp, self.bons, dt_util.now().isoformat(timespec="seconds"))

    async def _belege_melden(self) -> None:
        """Dem peBs Assistenten sagen, welche Belege offen sind (bleiben im Paperless-Posteingang) und welche
        abgeschlossen – mit den Tags aus ihren Kategorien, die er dann in Paperless setzt. Nur Geändertes; was nicht
        ankommt, geht beim nächsten Lauf noch einmal."""
        if not self.hass.services.has_service(ASSISTENT_DOMAIN, ASSISTENT_BELEG_STAND):
            return
        liste = beleg.meldungen(self.sp, self.bons, BELEG_MELDEN_MAX)
        if not liste or self._meldet:
            return
        self._meldet = True
        try:
            async with asyncio.timeout(120):
                erg = await self.hass.services.async_call(
                    ASSISTENT_DOMAIN, ASSISTENT_BELEG_STAND,
                    {"herkunft": DOMAIN, "belege": [{k: v for k, v in m.items() if k != "bon"} for m in liste]},
                    blocking=True, return_response=True)
        except Exception as err:  # noqa: BLE001 – der Assistent darf das Rechnen hier nicht aufhalten
            _LOGGER.warning("%s: Belege nicht an den peBs Assistenten gemeldet: %s", NAME, err)
            return
        finally:
            self._meldet = False
        fertig = {int(x) for x in (erg or {}).get("ok_ids") or [] if str(x).isdigit()}
        for m in liste:
            if m["paperless_id"] in fertig:
                beleg.gemeldet(self.sp, m)
        if fertig:
            self._speichern()

    def _bon(self, bid: str) -> dict[str, Any] | None:
        return next((b for b in self.bons if b["id"] == bid), None)

    def _bon_suchen(self, d: dict[str, Any]) -> dict[str, Any] | None:
        """Beleg zu id, Dokument im Assistenten oder Paperless-Kennung."""
        bid = str(d.get("id") or "")
        if bid.startswith("beleg:"):
            bid = bid[len("beleg:"):]
        if bid:
            return self._bon(bid)
        dok = str(d.get("dokument") or "")
        pid = d.get("paperless_id")
        pid = int(pid) if str(pid or "").isdigit() else 0
        return next((b for b in self.bons if (dok and (b["id"] == dok or b.get("dok") == dok))
                     or (pid and b.get("paperless_id") == pid)), None)

    async def _beleg_dienst(self, d: dict[str, Any]) -> dict[str, Any]:
        """Dienst ``beleg`` – das Belegformular des peBs Assistenten: holen, speichern, abschliessen, zuruecksetzen,
        neu_lesen, nicht_zaehlen, kategorie_neu, tags."""
        aktion = str(d.get("aktion") or "holen")
        if aktion == "kategorie_neu":
            erg = logik.kategorie_anlegen(self.sp, d.get("name"))
            if erg.get("ok"):
                if erg.get("neu"):
                    await self._nach_aenderung()
                erg["listen"] = beleg.listen(self.sp, self.haushalt())
            return erg
        if aktion == "tags":
            if "kategorie" in d:
                erg = beleg.tags_setzen(self.sp, str(d.get("kategorie") or ""), d.get("tags"))
                if erg.get("ok"):
                    await self._nach_aenderung()
                return erg
            return {"ok": True, "tags": beleg.tags_regeln(self.sp)}
        b = self._bon_suchen(d)
        if b is None:
            return {"ok": False, "fehler": "Zu diesem Dokument gibt es keinen gelesenen Beleg."}
        bid = b["id"]
        if aktion == "holen":
            return {"ok": True, "beleg": beleg.formular(self.sp, b), "listen": beleg.listen(self.sp, self.haushalt())}
        jetzt = dt_util.now().isoformat(timespec="seconds")
        if aktion in ("speichern", "abschliessen"):
            erg = beleg.speichern(self.sp, b, d.get("werte"), abschliessen=aktion == "abschliessen",
                                  haushalt=self.haushalt(), zeit=jetzt)
            if not erg.get("ok"):
                return erg
            await self._nach_aenderung()
            neu = self._bon(bid)
            f = beleg.formular(self.sp, neu) if neu else None
            if f and f["zu"]:
                text = "Gespeichert – der Beleg ist abgeschlossen."
            elif f and f["offen"]:
                text = "Gespeichert. Noch offen: " + " ".join(f["offen"][:4])
            else:
                text = "Gespeichert."
            return {"ok": True, "text": text, "beleg": f, "abgeschlossen": bool(f and f["zu"]),
                    "offen": (f or {}).get("offen") or []}
        if aktion == "zuruecksetzen":
            erg = beleg.zuruecksetzen(self.sp, bid)
        elif aktion == "neu_lesen":
            if not b.get("paperless_id"):
                return {"ok": False, "fehler": "Der Beleg liegt nicht in Paperless – Claude kann ihn nicht neu lesen."}
            beleg.neu_lesen_erlauben(self.sp, bid)
            return await self._nachlesen(bid, logik.SELBST_LESEN_GRUND, sofort=True)
        elif aktion == "nicht_zaehlen":
            erg = logik.bon_aendern(self.sp, bid, {"aus": True})
        else:
            return {"ok": False, "fehler": f"Unbekannte Aktion „{aktion}“."}
        if erg.get("ok"):
            await self._nach_aenderung()
            neu = self._bon(bid)
            erg["beleg"] = beleg.formular(self.sp, neu) if neu else None
        return erg

    # ------------------------------------------------------------ Ausgaben

    def offen_anzahl(self) -> int:
        # ab 1.14.0: Belege, die noch zu prüfen sind (Formular im peBs Assistenten), und fragliche Doppel
        return beleg.offen_anzahl(self.sp, self.bons) + len(logik.doppelte_finden(self.sp, self.bons))

    def _bon_fuer_karte(self, b: dict[str, Any], mit_positionen: bool) -> dict[str, Any]:
        aus = {k: v for k, v in b.items() if k not in ("positionen", "woerter")}
        if mit_positionen:
            aus["positionen"] = b["positionen"]
        return aus

    def daten(self, d: dict[str, Any] | None = None) -> dict[str, Any]:
        """Alles für die Karte. Positionen nur für Bons der letzten Monate bzw. für ids (sonst wird es zu groß)."""
        d = d or {}
        heute = dt_util.now().date().isoformat()
        ab = logik.datum_iso(d.get("positionen_ab")) or logik.plus_tage(heute, -POSITIONEN_TAGE)
        bis = logik.datum_iso(d.get("positionen_bis")) or heute
        ids = {str(x) for x in d.get("ids") or []}
        bons = [self._bon_fuer_karte(b, b["id"] in ids or ab <= (b["datum"] or heute) <= bis) for b in self.bons]
        if d.get("nur_bons"):
            return {"bons": [b for b in bons if b["id"] in ids]}
        produkt = str(d.get("produkt") or "")
        statistik = dict(self.statistik)
        statistik["produkte"] = [p if p["id"] == produkt else {**p, "verlauf": p["verlauf"][-VERLAUF_MAX:]}
                                 for p in self.statistik.get("produkte") or []]
        e = logik.entscheidungen(self.sp, self.bons)
        belege_offen = beleg.offen_anzahl(self.sp, self.bons)
        return {
            "version": VERSION, "heute": heute, "stand": self.stand, "bons": bons, "positionen_ab": ab,
            "statistik": statistik,
            "kategorien": [{**k, "konto": logik.konto_fuer(k["id"], self.sp),
                            "konto_standard": KONTO_STANDARD.get(k["id"], "")} for k in logik.kategorien_alle(self.sp)],
            "konto_namen": logik.konto_namen_einkauf(self.konto_namen), "haushalt": self.haushalt(),
            # ab 1.14.0 zählt je Beleg, nicht mehr je Artikel bzw. Summe: geprüft wird im Formular des Assistenten
            "offen": belege_offen + len(e["doppelt"]), "offen_beleg": belege_offen,
            "offen_summe": len(e["summe"]), "offen_kategorie": len(e["kategorie"]),
            "beleg": {bid: {k: x[k] for k in ("zu", "von", "hand") if x.get(k)}
                      for bid, x in self.sp["beleg"].items()},
            "tags": beleg.tags_regeln(self.sp),
            # ab 1.2.0: Gruppen gleicher Kassenzettel, der vorgeschlagene zuerst
            "offen_doppelt": len(e["doppelt"]),
            "doppelt": [[b["id"] for b in g] for g in logik.doppelte_finden(self.sp, self.bons)],
            "lesen": {bid: {k: v for k, v in x.items() if k in ("status", "antwort", "fehler", "auftrag")}
                      for bid, x in self.sp["lesen"].items()},
            "nachholen": self.sp["nachholen"],
            "assistent": self.hass.services.has_service("pebs_assistent", "einkauf_belege"),
            "kontoauszuege": self.hass.services.has_service("pebs_kontoauszuege", "daten"),
        }

    # ------------------------------------------------------------ Dienste

    async def async_dienst(self, name: str, d: dict[str, Any]) -> dict[str, Any]:
        if name == "daten":
            return self.daten(d)
        if name == "aktualisieren":
            return await self.aktualisieren("hand")
        if name == "verbund_suchen":  # peBs-Verbund (ab 1.6.0), nur lesen
            return {"ok": True, "name": VERBUND_NAME, "karte": KARTE_TYP,
                    "treffer": logik.verbund_suchen(self.bons, d.get("bezuege"), KARTE_TYP)}
        if name == "verbund_korrektur":  # ab 1.7.0: im peBs Assistenten zurücknehmen bzw. wieder zählen
            erg, geaendert = logik.korrektur(self.sp, self.bons, d, KARTE_TYP)
            if geaendert:
                await self._nach_aenderung()
            return {"name": VERBUND_NAME, **erg}
        if name == "kategorien":
            return {"ok": True, **logik.kategorien_fuer_claude(self.sp, self.konto_namen)}
        if name == "bons":
            ab = logik.datum_iso(d.get("ab"))
            return {"ok": True, "version": VERSION, "bons": logik.bons_fuer_konto(self.bons, ab)}
        if name == "bon_stand":  # ab 1.11.0 für die Paperless-Ordnung (peBs Strom & Wasser), nur lesen
            return {"ok": True, "version": VERSION, "bons": logik.bon_stand(self.sp, self.bons, d.get("paperless_ids"))}
        if name == "personen":  # ab 1.1.0 für peBs Kostenaufstellung: Artikel je Person
            ab = logik.datum_iso(d.get("ab"))
            return {"ok": True, "version": VERSION, "bons": logik.personen_fuer_kosten(self.bons, ab)}
        if name == "position" and "dazu" in d:  # ab 1.4.0: Zeile ohne Namen einem Artikel zuzählen („“ = trennen)
            erg = logik.position_dazu(self.sp, str(d.get("bon") or ""), str(d.get("key") or ""),
                                      str(d.get("dazu") or ""))
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "position":
            erg = logik.position_aendern(
                self.sp, str(d.get("bon") or ""), str(d.get("key") or ""),
                kategorie=d.get("kategorie") if "kategorie" in d else None,
                fuer=d.get("fuer") if "fuer" in d else None,
                produkt=d.get("produkt") if "produkt" in d else None,
                alle=bool(d.get("alle")), haushalt=self.haushalt())
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "produkt":
            werte = {k: d[k] for k in ("name", "sorte", "kategorie", "konto", "inhalt", "inhalt_einheit", "fuer", "zu")
                     if k in d}
            if "inhalt" in d and "inhalt_einheit" not in d:
                werte["inhalt_einheit"] = ""
            erg = logik.produkt_aendern(self.sp, str(d.get("id") or ""), werte)
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "bon":
            werte = {k: d[k] for k in ("aus", "summe_ok", "notiz", "fuer") if k in d}
            erg = logik.bon_aendern(self.sp, str(d.get("id") or ""), werte, self.haushalt())
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "doppelt":  # ab 1.2.0: gleiche Kassenzettel – einen behalten oder verschiedene Einkäufe
            erg = logik.doppelt_entscheiden(self.sp, [str(x) for x in d.get("ids") or []], str(d.get("aktion") or ""),
                                            behalten=str(d.get("behalten") or ""),
                                            zeit=dt_util.now().isoformat(timespec="seconds"))
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "konto_zuordnung":
            erg = logik.kat_konto_setzen(self.sp, str(d.get("kategorie") or ""), d.get("konto"))
            if erg.get("ok"):
                await self._nach_aenderung()
            return erg
        if name == "nachlesen":
            return await self._nachlesen(str(d.get("id") or ""), str(d.get("grund") or ""),
                                         sofort=bool(d.get("sofort")))
        if name == "nachholen":
            return await self._nachholen(sofort=bool(d.get("sofort")))
        if name == "beleg":
            return await self._beleg_dienst(d)
        if name == "assistent_offen":
            return self._assistent_offen()
        if name == "assistent_entscheiden":
            return await self._assistent_entscheiden(d)
        return {"ok": False, "fehler": f"Unbekannter Dienst {name}."}

    async def _nachlesen(self, bid: str, grund: str, sofort: bool = False) -> dict[str, Any]:
        """Claude liest einen Bon noch einmal – mit den Seitenbildern aus Paperless (Werte lesen im Assistenten)."""
        bon = self.sp["bons"].get(bid)
        if not bon:
            return {"ok": False, "fehler": "Diesen Bon gibt es nicht."}
        if not bon.get("paperless_id"):
            return {"ok": False, "fehler": "Der Bon liegt nicht in Paperless – Claude kann ihn nicht neu lesen."}
        b = next((x for x in self.bons if x["id"] == bid), None)
        hinweis = grund or ("Die Summe der Positionen passt nicht zur Summe auf dem Bon (Positionen "
                            f"{logik.euro((b or {}).get('pruefung', {}).get('positionen'))}, Bon "
                            f"{logik.euro((b or {}).get('summe'))}). Lies jede Zeile mit den Bildern genau nach.")
        erg = await quellen.lesen_beauftragen(self.hass, bid, bon["paperless_id"], bon.get("titel") or
                                              f"Kassenzettel {bon.get('haendler') or ''} {bon.get('datum') or ''}",
                                              hinweis, sofort)
        if erg.get("ok"):
            self.sp["lesen"][bid] = {**(self.sp["lesen"].get(bid) or {}), "auftrag": erg.get("auftrag"),
                                     "status": "geplant", "antwort": "", "fehler": ""}
            await self._nach_aenderung()
            return {"ok": True, "text": "Claude liest den Bon beim nächsten Lauf neu." if not sofort else
                    "Claude liest den Bon gleich neu."}
        return {"ok": False, "fehler": erg.get("fehler") or "Nicht beauftragt."}

    async def _selbst_nachlesen(self) -> None:
        """Ab 1.11.0: Kassenzettel mit nicht lesbaren Zeilen oder falscher Summe einmal von selbst mit den Bildern neu
        lesen lassen – erst was Claude auch dann nicht lesen kann, wird eine Frage an dich."""
        if not self.hass.services.has_service("pebs_assistent", "werte_lesen"):
            return
        jetzt = dt_util.now()
        beauftragt = False
        # Kam auf einen eigenen Auftrag so lange keine Antwort, die Zeilen nicht länger verstecken
        for x in self.sp["lesen"].values():
            if x.get("selbst") and x.get("status") in ("geplant", "faellig", "laeuft") and x.get("seit") and \
                    str(x["seit"]) < (jetzt - timedelta(hours=SELBST_LESEN_H)).isoformat(timespec="seconds"):
                x.update(status="gescheitert", fehler="Keine Antwort von Claude.")
                beauftragt = True
        for bid in logik.nachlesen_faellig(self.sp, self.bons):
            bon = self.sp["bons"][bid]
            erg = await quellen.lesen_beauftragen(
                self.hass, bid, bon["paperless_id"], bon.get("titel") or
                f"Kassenzettel {bon.get('haendler') or ''} {bon.get('datum') or ''}", logik.SELBST_LESEN_GRUND, True)
            # auch ein Fehlschlag wird gemerkt: je Bon nur ein Versuch von selbst
            self.sp["lesen"][bid] = {"auftrag": erg.get("auftrag"), "status": "geplant" if erg.get("ok") else "gescheitert",
                                     "antwort": "", "fehler": "" if erg.get("ok") else str(erg.get("fehler") or ""),
                                     "selbst": True, "seit": jetzt.isoformat(timespec="seconds")}
            beauftragt = beauftragt or bool(erg.get("ok"))
        if beauftragt:
            await self._rechnen()

    async def _nachholen(self, sofort: bool = False) -> dict[str, Any]:
        """Ältere Kassenzettel aus Paperless von Claude lesen lassen (über den peBs Assistenten)."""
        bekannte = sorted({int(b["paperless_id"]) for b in self.sp["bons"].values() if b.get("paperless_id")}
                          | {int(x["paperless_id"]) for x in self.sp["lesen"].values()
                             if isinstance(x.get("paperless_id"), int)})
        erg = await quellen.nachholen(self.hass, bekannte, NACHHOLEN_JE_LAUF, sofort)
        jetzt = dt_util.now().isoformat(timespec="seconds")
        if erg.get("ok"):
            for pid in erg.get("neu") or []:
                self.sp["lesen"].setdefault(f"p{pid}", {"status": "geplant", "paperless_id": int(pid)})
            self.sp["nachholen"] = {"zeit": jetzt, "gefunden": erg.get("gefunden", 0), "neu": len(erg.get("neu") or []),
                                    "rest": erg.get("rest", 0), "dokumenttyp": erg.get("dokumenttyp") or ""}
            await self._nach_aenderung()
            neu = len(erg.get("neu") or [])
            if not neu:
                text = f"Keine neuen Kassenzettel in Paperless gefunden ({erg.get('gefunden', 0)} bekannt)."
            else:
                text = (f"{neu} Kassenzettel an Claude gegeben – sie kommen mit dem nächsten Lauf."
                        + (f" Danach noch {erg['rest']} – einfach später noch einmal nachholen." if erg.get("rest")
                           else ""))
            return {"ok": True, "text": text, **{k: erg.get(k) for k in ("gefunden", "rest")}, "neu": neu}
        self.sp["nachholen"] = {"zeit": jetzt, "fehler": erg.get("fehler") or "Nicht möglich."}
        self._speichern()
        return {"ok": False, "fehler": erg.get("fehler") or "Nicht möglich."}

    # ------------------------------------------------------------ Zu entscheiden (peBs Assistent)

    def _assistent_offen(self) -> dict[str, Any]:
        lesen_moeglich = self.hass.services.has_service("pebs_assistent", "werte_lesen")
        e = logik.entscheidungen(self.sp, self.bons, lesen_moeglich=lesen_moeglich)
        return {"ok": True, "name": NAME, "meldungen": logik.dubletten_meldungen(self.sp, self.bons),
                "beleg_listen": beleg.listen(self.sp, self.haushalt()), "gruppen": [
            # ab 1.14.0: ein Formular je Beleg statt einzelner Fragen zu Kategorie, Zeile und Summe
            {"key": "beleg", "titel": "Einkäufe: Beleg prüfen", "icon": "mdi:receipt-text-edit-outline",
             "text": "Belege, bei denen Claude nicht alles zuordnen konnte: eine Bezeichnung fehlt, eine Zeile hat keine "
                     "Zuordnung, die Summe passt nicht oder Claude war unsicher. Was fehlt, steht oben im Formular und "
                     "ist orange markiert.\n"
                     "Links bzw. oben siehst du den Beleg, daneben das Formular: Belegdatum, Zahlungsvermerk, Absender, "
                     "Gesamtsumme, MwSt., Netto und Brutto, darunter jede Zeile mit Stück, Einzelpreis, Gesamtpreis und "
                     "Bezeichnung. „Gehört zu“ sagt, wo die Zeile in der Einkaufsauswertung zählt: Tippen sucht in der "
                     "Liste, „… neu anlegen“ legt eine eigene Kategorie an.\n"
                     "„Speichern“ merkt alles; „Abschließen“ sagt zusätzlich: Ich habe den Beleg verglichen. Fehlt "
                     "danach nichts mehr, verschwindet der Beleg hier; sonst bleibt er stehen und nennt, was noch fehlt.\n"
                     "Konnte Claude alles zuordnen, schließt sich ein Beleg von selbst ab und taucht hier nie auf. "
                     "Ändern kannst du jeden Beleg trotzdem jederzeit: im Dokument unter „Beleg bearbeiten“.\n"
                     "Erst nach dem Abschließen bekommt das Dokument in Paperless seine Tags (aus den Zuordnungen, "
                     "z. B. Lotto → „Lotto“) und verlässt dort den Posteingang.",
             "leer": "Alle Belege sind abgeschlossen.",
             "eintraege": beleg.eintraege(self.sp, self.bons, ZU_ENTSCHEIDEN_MAX), "verworfen": []},
            {"key": "doppelt", "titel": "Einkäufe: Kassenzettel doppelt?", "icon": "mdi:content-duplicate",
             "text": "Kassenzettel mit gleichem Laden, Tag und Betrag, bei denen nicht sicher ist, ob es derselbe "
                     "Einkauf ist. Beide stehen direkt unter der Frage. Bis du entscheidest, zählen alle. Der "
                     "Kassenzettel, der nicht mitzählt, fällt auch aus der Aufteilung der Buchung und aus der "
                     "Kostenaufstellung.\n"
                     "Sicher doppelte (neu in 1.8: gleiche Uhrzeit bzw. lauter gleiche Preise) sortiert peBs Einkäufe "
                     "selbst aus – oben unter „Zu tun“ steht dann nur eine Meldung mit „Zurückholen“.",
             "leer": "Kein Kassenzettel doppelt.", "eintraege": e["doppelt"], "verworfen": []},
        ]}

    async def _assistent_entscheiden(self, d: dict[str, Any]) -> dict[str, Any]:
        eid = str(d.get("id") or "")
        aktion = str(d.get("aktion") or "")
        werte = d.get("werte") or {}
        art, _, kennung = eid.partition(":")
        if art == "beleg":  # ab 1.14.0: Belegformular (Speichern, Abschließen …)
            return await self._beleg_dienst({"id": kennung, "aktion": aktion, "werte": werte})
        if str(d.get("gruppe") or "") == "meldung":  # ab 1.8.0: „OK“ bzw. „Zurückholen“ an „war eine Dublette“
            erg = logik.dublette_antwort(self.sp, eid, aktion)
        elif art == "prod":
            if aktion.startswith("dazu:"):  # ab 1.4.0: Zeile ohne Namen gehört zu einem Artikel des Bons
                bon_id, _, key = kennung.partition(":")
                erg = logik.position_dazu(self.sp, bon_id, key, aktion[len("dazu:"):])
            elif aktion == "neu_lesen":  # ab 1.4.0: den Bon wegen einer Zeile ohne Namen neu lesen lassen
                bon_id, _, key = kennung.partition(":")
                b = next((x for x in self.bons if x["id"] == bon_id), None)
                q = next((x for x in (b or {}).get("positionen") or [] if x["key"] == key), None)
                return await self._nachlesen(bon_id, logik.unlesbar_lesen_grund(q))
            elif aktion == "kategorie":
                kat = str(werte.get("kategorie") or "")
                if kat not in KATEGORIE_IDS:
                    return {"ok": False, "fehler": "Bitte eine Kategorie wählen."}
                name = logik.txt(werte.get("name"), 80)
                if kennung.startswith("p") and kennung in self.sp["produkte"]:
                    erg = logik.produkt_aendern(self.sp, kennung, {"kategorie": kat})
                else:
                    bon_id, _, key = kennung.partition(":")
                    # ab 1.11.0: Stückzahl und Einzelpreis zuerst (prüft, bevor etwas geändert wird)
                    zahlen = logik.position_werte(self.sp, bon_id, key, werte.get("menge"), werte.get("einzelpreis")) \
                        if "menge" in werte or "einzelpreis" in werte else {"ok": True, "text": ""}
                    if not zahlen["ok"]:
                        return zahlen
                    # ab 1.3.0: nicht lesbare Zeile – mit Namen wird daraus ein Produkt (nur diese Zeile)
                    erg = logik.position_benennen(self.sp, bon_id, key, name, kat) if name else \
                        logik.position_aendern(self.sp, bon_id, key, kategorie=kat)
                    if erg.get("ok") and zahlen["text"]:
                        erg["text"] = f"{erg.get('text') or 'Gespeichert.'} {zahlen['text']}"
            elif aktion == "so_lassen":
                self.sp["entschieden"][kennung] = {"so": True, "zeit": dt_util.now().isoformat(timespec="seconds")}
                erg = {"ok": True, "text": "Bleibt unter „Sonstiges“."}
            else:
                return {"ok": False, "fehler": "Unbekannte Aktion."}
        elif art == "doppelt":
            gid, _, wahl = kennung.partition("#")
            ids = [x for x in gid.split(",") if x]
            if aktion == "behalten" and not wahl:
                # der Vorschlag: der erste der Gruppe (Summe stimmt, die meisten Artikel)
                gruppe = next((g for g in logik.doppelte_finden(self.sp, self.bons)
                               if sorted(b["id"] for b in g) == sorted(ids)), None)
                wahl = gruppe[0]["id"] if gruppe else ""
            erg = logik.doppelt_entscheiden(self.sp, ids, aktion, behalten=wahl,
                                            zeit=dt_util.now().isoformat(timespec="seconds"))
        elif art == "bon":
            if aktion == "neu_lesen":
                return await self._nachlesen(kennung, "")
            if aktion == "summe_ok":
                erg = logik.bon_aendern(self.sp, kennung, {"summe_ok": True})
            elif aktion == "aus":
                erg = logik.bon_aendern(self.sp, kennung, {"aus": True})
            else:
                return {"ok": False, "fehler": "Unbekannte Aktion."}
        else:
            return {"ok": False, "fehler": "Unbekannter Eintrag."}
        if erg.get("ok"):
            await self._nach_aenderung()
        return {"ok": bool(erg.get("ok")), "text": erg.get("text") or "", "fehler": erg.get("fehler") or ""} \
            if erg.get("ok") else {"ok": False, "fehler": erg.get("fehler") or "Nicht gespeichert."}

    # ------------------------------------------------------------ Wo stehen die Karten?

    async def ort(self) -> dict[str, Any]:
        """Wo stehen die Karten (eigene, peBs Kontoauszüge, peBs Assistent)? Erste Fundstelle je Karte, 10 Minuten
        gemerkt."""
        if self._orte and time.monotonic() - self._orte_zeit < ORTE_S:
            return self._orte
        typen = {KARTE_TYP: "eigen", "custom:pebs-kontoauszuege-karte": "konto",
                 "custom:pebs-assistent-karte": "assistent"}
        gefunden: dict[str, Any] = {}
        try:
            lovelace = self.hass.data.get("lovelace")
            dashboards = getattr(lovelace, "dashboards", None)
            if dashboards is None and isinstance(lovelace, dict):
                dashboards = lovelace.get("dashboards")
            panels = self.hass.data.get("frontend_panels") or {}
            for url_path, dash in list((dashboards or {}).items()):
                try:
                    cfg = await dash.async_load(False)
                except Exception:  # noqa: BLE001 – leeres oder fehlerhaftes Dashboard
                    continue
                if not isinstance(cfg, dict):
                    continue
                basis = url_path or "lovelace"
                panel = panels.get(basis) if isinstance(panels, dict) else None
                dash_titel = str(getattr(panel, "sidebar_title", None) or "").strip() or (
                    "Übersicht" if basis == "lovelace" else basis)
                for nr, ansicht in enumerate(cfg.get("views") or []):
                    if not isinstance(ansicht, dict):
                        continue
                    for karte in _karten(ansicht):
                        schluessel = typen.get(karte["type"])
                        eng = bool(karte.get("nur_tab"))
                        if schluessel and (schluessel not in gefunden or (gefunden[schluessel]["eng"] and not eng)):
                            name = str(ansicht.get("title") or "").strip()
                            gefunden[schluessel] = {"titel": " › ".join(x for x in (dash_titel, name) if x),
                                                    "pfad": f"/{basis}/{ansicht.get('path') or nr}", "eng": eng}
        except Exception:  # noqa: BLE001 – ohne Fundstelle bleibt der Sprung aus
            _LOGGER.debug("%s: Karten in den Dashboards nicht gefunden", NAME, exc_info=True)
        for ort in gefunden.values():
            ort.pop("eng", None)
        self._orte = gefunden
        self._orte_zeit = time.monotonic()
        return gefunden
