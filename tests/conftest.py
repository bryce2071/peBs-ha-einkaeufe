"""Gemeinsame Hilfen: Attrappen laden und erfundene Kassenzettel.

Alle Läden, Produkte, Beträge und Namen sind frei erfunden (Musterstadt) – das Repo ist öffentlich.
"""

from __future__ import annotations

import copy
from pathlib import Path
import sys
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

import ha_attrappe  # noqa: E402

ha_attrappe.installieren()

PAKET = Path(__file__).resolve().parents[1] / "custom_components" / "pebs_einkaeufe"
HAUSHALT = ["Anna Muster", "Ben Muster", "Mia Muster"]


def pos(text: str, preis: float, kategorie: str = "", **mehr: Any) -> dict[str, Any]:
    return {"text": text, "name": mehr.pop("name", text.title()), "preis": preis, "kategorie": kategorie, **mehr}


# Supermarkt „Muster“ (erfunden): Milch zweimal, lose Bananen, Shampoo (genauere Kategorie im Konto), Pfand, Rabatt
BON_A = {
    "haendler": "REWE Markt GmbH", "filiale": "Musterstadt", "datum": "2025-12-12", "uhrzeit": "18:05",
    "summe": 10.65, "zahlung": [{"art": "karte", "betrag": 10.65}], "sicherheit": "hoch",
    "positionen": [
        pos("JA H-MILCH 3,5% 1L", 1.98, "milch", name="ja! H-Milch 3,5 %", sorte="H-Milch 3,5 %", menge=2,
            einheit="stk", inhalt=1, inhalt_einheit="l"),
        pos("BANANE", 1.20, "obst_gemuese", name="Bananen", sorte="Bananen", menge=0.8, einheit="kg"),
        pos("MUSTER SHAMPOO", 3.95, "drogerie", name="Muster Shampoo 300 ml", sorte="Shampoo", inhalt=300,
            inhalt_einheit="ml", konto="Drogerie/Haarshampoo", fuer="Mia"),
        pos("WASSER STILL", 2.50, "getraenke", name="Mineralwasser still 6x1,5 l", sorte="Mineralwasser still",
            inhalt=9, inhalt_einheit="l"),
        pos("PFAND", 1.50, typ="pfand"),
        pos("RABATT 5%", -0.48, typ="rabatt"),
    ],
}
# ein Jahr später: Milch teurer, Bananen billiger, ein unbekannter Artikel
BON_B = {
    "haendler": "REWE", "datum": "2026-12-10", "uhrzeit": "09:12", "summe": 7.07,
    "zahlung": [{"art": "karte", "betrag": 5.07}, {"art": "gutschein", "betrag": 2.00}],
    "positionen": [
        pos("JA H-MILCH 3,5% 1L", 2.38, "milch", name="ja! H-Milch 3,5% 1l", sorte="H-Milch 3,5 %", menge=2,
            inhalt=1, inhalt_einheit="l"),
        pos("BANANE", 0.99, "obst_gemuese", name="Bananen", sorte="Bananen", menge=0.9, einheit="kg"),
        pos("XY SPEZIAL", 3.70, "", name="XY Spezial"),
    ],
}
# Discounter (erfunden), bar bezahlt: H-Milch einer anderen Marke – gleiche Sorte, günstiger
BON_C = {
    "haendler": "Lidl", "datum": "2026-12-14", "summe": 1.78, "zahlung": [{"art": "bar", "betrag": 1.78}],
    "positionen": [pos("MILBONA H-VOLLMILCH", 1.78, "milch", name="Milbona H-Vollmilch 3,5 % 1 l",
                       sorte="H-Milch 3,5 %", menge=2, inhalt=1, inhalt_einheit="l")],
}


def bons() -> dict[str, dict[str, Any]]:
    return {"d1": copy.deepcopy(BON_A), "d2": copy.deepcopy(BON_B), "d3": copy.deepcopy(BON_C)}
