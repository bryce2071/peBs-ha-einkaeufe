"""Dienste der anderen peBs-Integrationen – nur lesen bzw. Claude beauftragen (über den peBs Assistenten).

- peBs Assistent: ``einkauf_belege`` (Kassenzettel mit dem Feld „einkauf“ aus Claudes Auswertung), ``werte_lesen``
  (aktion stand: Antworten auf „Werte lesen“ mit ``einkauf``; aktion neu mit art einkauf: einen Bon neu lesen lassen)
  und ``einkauf_nachholen`` (ältere Kassenzettel aus Paperless an Claude geben).
- peBs Kontoauszüge: ``daten`` mit den Teilen ``kategorien_namen`` und ``einkaeufe`` (welche Buchung zu welchem Bon).
"""

from __future__ import annotations

import logging
from typing import Any

from homeassistant.core import HomeAssistant

from .const import (
    ASSISTENT_BELEGE,
    ASSISTENT_DOMAIN,
    ASSISTENT_LESEN,
    ASSISTENT_NACHHOLEN,
    DOKUMENTTYP_STANDARD,
    DOMAIN,
    KONTO_DOMAIN,
)

_LOGGER = logging.getLogger(__name__)


class QuelleFehler(Exception):
    """Eine andere Integration antwortet nicht wie erwartet."""


async def _dienst(hass: HomeAssistant, domain: str, dienst: str, daten: dict[str, Any]) -> dict[str, Any] | None:
    if not hass.services.has_service(domain, dienst):
        return None
    try:
        r = await hass.services.async_call(domain, dienst, daten, blocking=True, return_response=True)
    except Exception as err:  # noqa: BLE001 – die Meldung kommt in den Stand der Karte
        raise QuelleFehler(f"{domain}.{dienst}: {err}") from err
    return r if isinstance(r, dict) else {}


async def belege_holen(hass: HomeAssistant) -> dict[str, Any]:
    """Kassenzettel aus dem peBs Assistenten. alt = der Assistent ist zu alt (kennt den Dienst nicht)."""
    if not hass.services.has_service(ASSISTENT_DOMAIN, "daten") and \
            not hass.services.has_service(ASSISTENT_DOMAIN, "offene_dokumente"):
        return {"da": False, "dokumente": []}
    r = await _dienst(hass, ASSISTENT_DOMAIN, ASSISTENT_BELEGE, {})
    if r is None:
        return {"da": True, "alt": True, "dokumente": []}
    if not r.get("ok"):
        raise QuelleFehler(f"peBs Assistent: {r.get('fehler') or 'Kassenzettel nicht lesbar'}")
    return {"da": True, "dokumente": [d for d in r.get("dokumente") or [] if isinstance(d, dict)]}


async def lesen_holen(hass: HomeAssistant) -> dict[str, Any]:
    """Stand der Aufträge „Werte lesen“ dieser Integration (mit den gelesenen Bons)."""
    r = await _dienst(hass, ASSISTENT_DOMAIN, ASSISTENT_LESEN, {"aktion": "stand", "herkunft": DOMAIN})
    if r is None:
        return {"da": False, "eintraege": []}
    if not r.get("ok"):
        raise QuelleFehler(f"peBs Assistent (Werte lesen): {r.get('fehler') or 'nicht lesbar'}")
    return {"da": True, "eintraege": [e for e in r.get("eintraege") or [] if isinstance(e, dict)],
            "naechster_lauf": r.get("naechster_lauf")}


async def konto_holen(hass: HomeAssistant) -> dict[str, Any]:
    """Kategorien und die Zuordnung Bon → Buchung aus peBs Kontoauszüge. einkaeufe None: zu alt (``alt``) oder noch
    keine Auswertung, seit es diese Integration gibt (dann kommt die Zuordnung mit der nächsten)."""
    if not hass.services.has_service(KONTO_DOMAIN, "daten"):
        return {"da": False}
    alt = False
    try:
        r = await _dienst(hass, KONTO_DOMAIN, "daten", {"teile": ["kategorien_namen", "einkaeufe"]})
    except QuelleFehler:
        # ältere peBs Kontoauszüge kennen den Teil „einkaeufe“ noch nicht – dann nur die Kategorien
        alt = True
        r = await _dienst(hass, KONTO_DOMAIN, "daten", {"teile": ["kategorien_namen"]})
    r = r or {}
    namen = [str(n) for n in r.get("kategorien_namen") or [] if n]
    einkaeufe = r.get("einkaeufe")
    return {"da": True, "alt": alt, "namen": namen,
            "einkaeufe": ((einkaeufe or {}).get("zuordnung") or {}) if isinstance(einkaeufe, dict) else None}


async def lesen_beauftragen(hass: HomeAssistant, schluessel: str, paperless_id: int, titel: str, hinweis: str,
                            sofort: bool) -> dict[str, Any]:
    """Einen Bon von Claude neu lesen lassen (mit Seitenbildern)."""
    r = await _dienst(hass, ASSISTENT_DOMAIN, ASSISTENT_LESEN, {
        "aktion": "neu", "art": "einkauf", "herkunft": DOMAIN, "schluessel": schluessel, "paperless_id": paperless_id,
        "titel": titel[:120], "hinweis": hinweis, "wann": "sofort" if sofort else "lauf",
        "text": f"Kassenzettel lesen: {titel}"[:300]})
    if r is None:
        return {"ok": False, "fehler": "Der peBs Assistent kann noch keine Kassenzettel lesen – bitte aktualisieren."}
    return r


async def nachholen(hass: HomeAssistant, bekannte: list[int], maximal: int, sofort: bool) -> dict[str, Any]:
    """Ältere Kassenzettel aus Paperless (Dokumenttyp „Kassenzettel“) an Claude geben."""
    r = await _dienst(hass, ASSISTENT_DOMAIN, ASSISTENT_NACHHOLEN, {
        "herkunft": DOMAIN, "bekannte": bekannte, "max": maximal, "dokumenttyp": DOKUMENTTYP_STANDARD,
        "wann": "sofort" if sofort else "lauf"})
    if r is None:
        return {"ok": False, "fehler": "Der peBs Assistent kann noch keine Kassenzettel nachholen – bitte "
                                       "aktualisieren."}
    return r
