"""Sensor: Einkäufe laut Kassenzetteln im laufenden Monat; Jahr, Kategorien und Teuerung in den Attributen."""

from __future__ import annotations

from typing import Any

from homeassistant.components.sensor import SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.dispatcher import async_dispatcher_connect
from homeassistant.helpers.entity_platform import AddEntitiesCallback

from . import logik
from .const import DOMAIN, NAME, SIGNAL_NEU, VERSION


async def async_setup_entry(hass: HomeAssistant, entry: ConfigEntry, async_add_entities: AddEntitiesCallback) -> None:
    async_add_entities([EinkaeufeSensor(entry)])


class EinkaeufeSensor(SensorEntity):
    _attr_has_entity_name = True
    _attr_name = None
    _attr_icon = "mdi:cart-outline"
    _attr_native_unit_of_measurement = "EUR"  # ohne state_class: die Summe beginnt jeden Monat neu
    _attr_suggested_display_precision = 2
    _unrecorded_attributes = frozenset({"kategorien", "stand", "offen", "version", "teuerung", "jahr", "bons_monat",
                                        "letzter_bon"})

    def __init__(self, entry: ConfigEntry) -> None:
        self._entry = entry
        self._attr_unique_id = f"{DOMAIN}_monat"
        self.entity_id = f"sensor.{DOMAIN}"
        self._attr_device_info = DeviceInfo(identifiers={(DOMAIN, entry.entry_id)}, name=NAME,
                                            entry_type=DeviceEntryType.SERVICE, sw_version=VERSION,
                                            manufacturer="peBs")

    async def async_added_to_hass(self) -> None:
        self.async_on_remove(async_dispatcher_connect(self.hass, SIGNAL_NEU, self._neu))

    @callback
    def _neu(self) -> None:
        self.async_write_ha_state()

    def _zr(self, name: str) -> dict[str, Any]:
        kern = getattr(self._entry, "runtime_data", None)
        return ((kern.statistik if kern else {}).get("zeitraeume") or {}).get(name) or {}

    @property
    def native_value(self) -> float | None:
        kern = getattr(self._entry, "runtime_data", None)
        if kern is None or not kern.statistik:
            return None
        return self._zr("monat").get("summe", 0.0)

    @property
    def extra_state_attributes(self) -> dict[str, Any]:
        kern = getattr(self._entry, "runtime_data", None)
        if kern is None:
            return {}
        monat = self._zr("monat")
        t = (kern.statistik or {}).get("teuerung") or {}
        letzter = kern.bons[0] if kern.bons else None
        return {
            "bons_monat": monat.get("bons", 0), "jahr": self._zr("jahr").get("summe", 0.0),
            "kategorien": [{"name": logik.kategorie_name(k["id"]), "summe": k["summe"]}
                           for k in monat.get("kategorien") or []][:12],
            "teuerung": t.get("rate"), "offen": kern.offen_anzahl(),
            "letzter_bon": {"datum": letzter["datum"], "laden": letzter["haendler"], "summe": letzter["summe"]}
            if letzter else None,
            "stand": kern.stand.get("zeit"), "version": VERSION,
        }
