/*
 * peBs Einkäufe – Karte für Home Assistant
 *
 * type: custom:pebs-einkaeufe-karte
 * titel: Einkäufe             # optional
 * tab: uebersicht             # optional: Start-Reiter (uebersicht, bons, produkte, vergleich, kategorien)
 *
 * Alle Daten kommen von der Integration „peBs Einkäufe“ (Dienst pebs_einkaeufe.daten): Kassenzettel, die Claude über den
 * peBs Assistenten gelesen hat, mit Produkten, Kategorien, Personen, Preisverlauf, Preisvergleich und Teuerung.
 * Sprünge aus anderen peBs-Karten: window.pebsEinkaeufe.oeffnen(hass, { bon | produkt }) bzw. ?pebs_einkauf=<Bon> oder
 * ?pebs_produkt=<Produkt>. Quelle: peBs (MIT-Lizenz)
 */
(() => {
  const TAG = "pebs-einkaeufe-karte";
  const VERSION = "1.20.1";
  if (customElements.get(TAG)) return;
  const DOMAIN = "pebs_einkaeufe";
  const HERKUNFT = "peBs Einkäufe";
  const PARAM = "pebs_einkauf";
  const PARAM_PRODUKT = "pebs_produkt";

  // Validierte Farben (fest, hell und dunkel); ab dem 8. Eintrag „Übrige“ in Grau
  const FARBEN_HELL = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
  const FARBEN_DUNKEL = ["#338ced", "#e76624", "#00a888", "#d28e05", "#e24d8b", "#0aac23", "#9887ef", "#eb6263"];
  const GRAU_HELL = "#9e9e9e";
  const GRAU_DUNKEL = "#7a7a7a";
  const ROT = "var(--error-color, #db4437)";
  const GRUEN = "var(--success-color, #43a047)";
  const BEREICHE = [["lebensmittel", "Lebensmittel"], ["haushalt", "Drogerie & Haushalt"], ["sonstiges", "Sonstiges"]];
  const TABS = [["uebersicht", "Übersicht", "mdi:view-dashboard-outline"], ["bons", "Bons", "mdi:receipt-text-outline"],
    ["produkte", "Produkte", "mdi:basket-outline"], ["vergleich", "Vergleich", "mdi:scale-balance"],
    ["kategorien", "Kategorien", "mdi:shape-outline"]];
  const ZEITRAEUME = [["monat", "Dieser Monat"], ["vormonat", "Vormonat"], ["jahr", "Dieses Jahr"], ["vorjahr", "Vorjahr"], ["12m", "12 Monate"], ["alle", "Alles"]];
  const EINHEIT_TEXT = { kg: "€/kg", l: "€/l", stk: "€/Stück", m: "€/m" };
  const VON_TEXT = { hand: "von dir", produkt_hand: "von dir am Produkt (gilt für alle Käufe)", produkt: "wie bisher bei diesem Produkt", claude: "von Claude", typ: "Pfand", bon: "für wen der Bon ist", kategorie: "Standard der Kategorie" };

  // ------------------------------------------------------------------ Hilfen
  const ok = (v) => typeof v === "number" && Number.isFinite(v);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const nf = {};
  const zahlF = (v, d = 0) => {
    if (!ok(v)) return "–";
    const k = String(d);
    nf[k] = nf[k] || new Intl.NumberFormat("de-DE", { minimumFractionDigits: d, maximumFractionDigits: d });
    return nf[k].format(v).replace("-", "−");
  };
  const NB = "\u00a0";
  const eur = (v, d = 2) => (ok(v) ? `${zahlF(v, d)}${NB}€` : "–");
  const eurK = (v) => (!ok(v) ? "–" : Math.abs(v) >= 10000 ? `${zahlF(v / 1000, 0)}${NB}T€` : Math.abs(v) >= 1000 ? `${zahlF(v / 1000, 1)}${NB}T€` : `${zahlF(v, 0)}${NB}€`);
  const pct = (v, d = 0) => (ok(v) ? `${v > 0 ? "+" : ""}${zahlF(v * 100, d)}${NB}%` : "–");
  const datum = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(0, 4)}` : "–");
  const datumK = (iso) => (iso ? `${iso.slice(8, 10)}.${iso.slice(5, 7)}.${iso.slice(2, 4)}` : "–");
  const MONATE = ["Jan", "Feb", "Mär", "Apr", "Mai", "Jun", "Jul", "Aug", "Sep", "Okt", "Nov", "Dez"];
  const MONATE_L = ["Januar", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
  const monatK = (m) => (m ? `${MONATE[Number(m.slice(5, 7)) - 1]}${m.slice(0, 4) !== String(new Date().getFullYear()) ? ` ${m.slice(2, 4)}` : ""}` : "–");
  const monatL = (m) => (m ? `${MONATE_L[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}` : "–");
  const zeit = (iso) => (iso ? `${datum(iso.slice(0, 10))} ${iso.slice(11, 16)}` : "–");
  const pfadOk = (p) => typeof p === "string" && p.length <= 300 && /^\/[^/\\\s<>"'`][^\\\s<>"'`]*$/.test(p);
  const navigieren = (pfad) => {
    history.pushState(null, "", pfad);
    window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
  };
  const norm = (s) => String(s || "").toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss");
  const passt = (text, suche) => {
    const w = norm(suche).split(/\s+/).filter(Boolean);
    const t = norm(text);
    return w.every((x) => t.includes(x));
  };
  // Preis je Einheit lesbar: kleine Grundpreise (unter 10 Cent je Stück) mit drei Stellen
  const wertText = (w, einheit) => (ok(w) ? `${zahlF(w, w < 0.1 ? 3 : 2)}${NB}${EINHEIT_TEXT[einheit] || "€"}` : "–");
  const kaeufe = (n) => (n === 1 ? "1 Kauf" : `${zahlF(n)} Käufe`);
  const mengeText = (q) => {
    if (!q) return "";
    const m = q.einheit === "stk" ? (q.menge !== 1 ? `${zahlF(q.menge, q.menge % 1 ? 2 : 0)}×` : "") : `${zahlF(q.menge, 3)} ${q.einheit}`;
    const inhalt = q.inhalt ? `${zahlF(q.inhalt, q.inhalt % 1 ? 2 : 0)} ${q.inhalt_einheit}` : "";
    return [m, inhalt].filter(Boolean).join(" ");
  };

  // ------------------------------------------------------------------ Diagramme (SVG)
  function skala(max, n = 4) {
    if (!ok(max) || max <= 0) return { hi: 1, ticks: [0, 1] };
    const roh = max / n;
    const mag = 10 ** Math.floor(Math.log10(roh));
    const norm1 = roh / mag;
    const step = (norm1 < 1.5 ? 1 : norm1 < 3 ? 2 : norm1 < 7 ? 5 : 10) * mag;
    const hi = Math.ceil(max / step) * step;
    const ticks = [];
    for (let v = 0; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(8)));
    return { hi, ticks };
  }

  // Stapel-Säulen je Monat: labels[], tipLabels[], reihen [{name, farbe, werte[]}], Zettel je Monat über data-tip
  function saeulen(o) {
    const B = Math.max(260, o.breite || 300);
    const H = o.hoehe || 180;
    const n = o.labels.length;
    if (!n || !o.reihen.length) return `<div class="leer">Noch keine Daten</div>`;
    let max = 0;
    for (let i = 0; i < n; i++) max = Math.max(max, o.reihen.reduce((a, r) => a + Math.max(0, r.werte[i] || 0), 0));
    const sk = skala(max || 1, H < 170 ? 3 : 4);
    const L = Math.max(34, Math.max(...sk.ticks.map((t) => eurK(t).length)) * 6.2 + 8);
    const R = 4;
    const T = 8;
    const U = 20;
    const hoehe = H - T - U;
    const Y = (v) => T + (1 - v / sk.hi) * hoehe;
    const slot = (B - L - R) / n;
    const bw = Math.max(3, Math.min(26, slot * 0.62));
    let s = `<svg class="dia" width="${B}" height="${H}" viewBox="0 0 ${B} ${H}" role="img" aria-label="${esc(o.titel || "Einkäufe je Monat")}">`;
    for (const t of sk.ticks) {
      s += `<line x1="${L}" x2="${B - R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" class="gitter"/>`;
      s += `<text x="${L - 5}" y="${(Y(t) + 3.5).toFixed(1)}" class="achse" text-anchor="end">${esc(eurK(t))}</text>`;
    }
    const jedes = Math.max(1, Math.ceil(n / Math.max(1, Math.floor((B - L - R) / 40))));
    for (let i = 0; i < n; i++) {
      const x = L + slot * i + (slot - bw) / 2;
      const teile = o.reihen.map((r) => ({ r, v: r.werte[i] || 0 })).filter((t) => t.v > 0.004);
      let pos = 0;
      teile.forEach((t, j) => {
        const y1 = Y(pos + t.v);
        const y2 = Y(pos);
        pos += t.v;
        const h = Math.max(1, y2 - y1 - (j ? 2 : 0));
        const oben = j === teile.length - 1;
        const rr = oben ? Math.min(4, h, bw / 2) : 0;
        const yu = y1 + h;
        s += rr
          ? `<path d="M${x.toFixed(1)},${yu.toFixed(1)}V${(y1 + rr).toFixed(1)}Q${x.toFixed(1)},${y1.toFixed(1)} ${(x + rr).toFixed(1)},${y1.toFixed(1)}H${(x + bw - rr).toFixed(1)}Q${(x + bw).toFixed(1)},${y1.toFixed(1)} ${(x + bw).toFixed(1)},${(y1 + rr).toFixed(1)}V${yu.toFixed(1)}Z" style="fill:${t.r.farbe}"/>`
          : `<rect x="${x.toFixed(1)}" y="${y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${h.toFixed(1)}" style="fill:${t.r.farbe}"/>`;
      });
      const summe = teile.reduce((a, t) => a + t.v, 0);
      const zeilen = [...teile].reverse().map((t) => `<i style="background:${t.r.farbe}"></i>${esc(t.r.name)}: ${esc(eur(t.v))}`);
      const extra = o.extra ? o.extra(i) : "";
      const tip = `<b>${esc(o.tipLabels ? o.tipLabels[i] : o.labels[i])}</b>${zeilen.length ? `<br>${zeilen.join("<br>")}` : "<br>keine Bons"}${zeilen.length > 1 ? `<br><b>Summe: ${esc(eur(summe))}</b>` : ""}${extra}`;
      s += `<rect x="${(L + slot * i).toFixed(1)}" y="${T}" width="${slot.toFixed(1)}" height="${hoehe}" fill="transparent" data-tip="${esc(tip)}"/>`;
      if (i % jedes === 0) s += `<text x="${(L + slot * i + slot / 2).toFixed(1)}" y="${H - 5}" class="achse" text-anchor="middle">${esc(o.labels[i])}</text>`;
    }
    s += `<line x1="${L}" x2="${B - R}" y1="${Y(0).toFixed(1)}" y2="${Y(0).toFixed(1)}" class="null"/>`;
    return `${s}</svg>`;
  }

  // Preisverlauf eines Produkts: Punkte je Kauf (Farbe je Laden), dünne Linie in zeitlicher Folge, Zettel je Punkt
  function preislinie(o) {
    const B = Math.max(260, o.breite || 300);
    const H = o.hoehe || 170;
    const p = o.punkte.filter((x) => ok(x.y));
    if (p.length < 1) return `<div class="leer">Noch kein vergleichbarer Preis</div>`;
    const t0 = Math.min(...p.map((x) => x.t));
    let t1 = Math.max(...p.map((x) => x.t));
    if (t1 - t0 < 86400000 * 20) t1 = t0 + 86400000 * 20;
    const ymax = Math.max(...p.map((x) => x.y));
    const ymin = Math.min(...p.map((x) => x.y));
    const sk = skala(ymax * 1.08 || 1, 3);
    const unten = ymin > sk.hi * 0.45 ? Math.max(0, Math.floor((ymin * 0.85) / (sk.ticks[1] || 1)) * (sk.ticks[1] || 1)) : 0;
    const ticks = sk.ticks.filter((t) => t >= unten);
    const fmt = (v) => zahlF(v, v < 1 ? 2 : v < 10 ? 2 : 0);
    const L = Math.max(34, Math.max(...ticks.map((t) => fmt(t).length)) * 6.4 + 10);
    const R = 10;
    const T = 10;
    const U = 20;
    const X = (t) => L + ((t - t0) / (t1 - t0 || 1)) * (B - L - R);
    const Y = (v) => T + (1 - (v - unten) / (sk.hi - unten || 1)) * (H - T - U);
    let s = `<svg class="dia" width="${B}" height="${H}" viewBox="0 0 ${B} ${H}" role="img" aria-label="Preisverlauf">`;
    for (const t of ticks) {
      s += `<line x1="${L}" x2="${B - R}" y1="${Y(t).toFixed(1)}" y2="${Y(t).toFixed(1)}" class="gitter"/>`;
      s += `<text x="${L - 5}" y="${(Y(t) + 3.5).toFixed(1)}" class="achse" text-anchor="end">${esc(fmt(t))}</text>`;
    }
    // Monatsachse: Jahresanfänge bzw. jedes zweite Quartal
    const d0 = new Date(t0);
    const spanneMonate = (t1 - t0) / (86400000 * 30.4);
    const schritt = spanneMonate > 30 ? 12 : spanneMonate > 12 ? 3 : spanneMonate > 5 ? 2 : 1;
    for (let m = new Date(d0.getFullYear(), d0.getMonth() + 1, 1); m.getTime() <= t1; m = new Date(m.getFullYear(), m.getMonth() + schritt, 1)) {
      const x = X(m.getTime());
      s += `<text x="${x.toFixed(1)}" y="${H - 5}" class="achse" text-anchor="middle">${esc(`${MONATE[m.getMonth()]}${schritt >= 3 || m.getMonth() === 0 ? ` ${String(m.getFullYear()).slice(2)}` : ""}`)}</text>`;
    }
    const pfad = p.map((x, i) => `${i ? "L" : "M"}${X(x.t).toFixed(1)},${Y(x.y).toFixed(1)}`).join("");
    s += `<path d="${pfad}" class="verlauf"/>`;
    for (const x of p) {
      s += `<circle cx="${X(x.t).toFixed(1)}" cy="${Y(x.y).toFixed(1)}" r="4.5" style="fill:${x.farbe}" class="punkt"/>`;
      s += `<circle cx="${X(x.t).toFixed(1)}" cy="${Y(x.y).toFixed(1)}" r="12" fill="transparent" data-tip="${esc(x.tip)}"/>`;
    }
    return `${s}</svg>`;
  }

  const STIL = `
    .dub-paar { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(240px, 100%), 1fr)); gap: 8px; margin: 6px 0; } .dub-paar .box { margin: 0; min-width: 0; overflow-wrap: anywhere; }
    .dub-pos { display: flex; justify-content: space-between; gap: 8px; font-size: 13px; } .dub-pos > span:last-child { white-space: nowrap; } .dub-pos.nur { color: var(--warning-color, #ef6c00); font-weight: 600; }
    :host { display:block; }
    ha-card { overflow:hidden; overflow:clip; position:relative; }
    /* Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none) – Texte der Karte wieder markierbar */
    ha-card { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
    button, select, label, summary, .chips, .tabs, .tip { -webkit-user-select:none; user-select:none; }
    .kopf { display:flex; align-items:center; gap:10px; padding:14px 16px 4px; }
    .kopf > ha-icon { color:var(--primary-color); }
    .kopf .t { font-size:1.2rem; font-weight:600; flex:1; min-width:0; }
    .kopf .stand { font-size:.74rem; font-weight:400; color:var(--secondary-text-color); }
    .kopf button.rund { border:0; background:transparent; color:var(--secondary-text-color); border-radius:50%; width:38px; height:38px; display:inline-flex; align-items:center; justify-content:center; cursor:pointer; padding:0; flex:none; }
    .kopf button.rund:hover, .kopf button.rund.an { background:rgba(127,127,127,.12); color:var(--primary-color); }
    .kopf button.rund ha-icon { --mdc-icon-size:22px; }
    .tabs { display:flex; gap:2px; overflow-x:auto; scrollbar-width:none; padding:0 12px; border-bottom:1px solid var(--divider-color); }
    .tabs::-webkit-scrollbar { display:none; }
    .tabs button { font:inherit; font-size:.86rem; border:0; background:transparent; color:var(--secondary-text-color); padding:9px 10px 8px; cursor:pointer; display:inline-flex; align-items:center; gap:5px; border-bottom:2px solid transparent; white-space:nowrap; }
    .tabs button.an { color:var(--primary-color); border-bottom-color:var(--primary-color); font-weight:600; }
    .tabs button ha-icon { --mdc-icon-size:18px; }
    .tabs .zahl { font-size:.7rem; background:#f47230; color:#fff; border-radius:8px; padding:0 5px; font-weight:700; }
    @media (max-width: 520px) { .tabs { padding:0 6px; } .tabs button ha-icon { display:none; } .tabs button { padding:9px 6px 8px; font-size:.82rem; } }
    .inhalt { padding:8px 16px 16px; }
    .leiste { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin:6px 0 8px; }
    .chips { display:flex; gap:5px; flex-wrap:wrap; }
    .chips button, button.chip { font:inherit; font-size:.8rem; border:1px solid var(--divider-color); background:transparent; color:var(--primary-text-color); border-radius:14px; padding:4px 11px; cursor:pointer; display:inline-flex; align-items:center; gap:4px; }
    .chips button.an { background:var(--primary-color); border-color:var(--primary-color); color:var(--text-primary-color, #fff); }
    .chips button ha-icon, button.chip ha-icon { --mdc-icon-size:16px; }
    .suche { flex:1; min-width:150px; }
    .suche input, .feld input, .feld select, select.klein { font:inherit; font-size:.88rem; padding:7px 9px; border-radius:10px; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color); width:100%; box-sizing:border-box; }
    select.klein { width:auto; font-size:.82rem; padding:5px 8px; }
    .kpis { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(140px, 46%), 1fr)); gap:8px; margin:6px 0 10px; }
    .kpi { background:var(--secondary-background-color, rgba(127,127,127,.08)); border-radius:12px; padding:9px 11px; min-width:0; }
    .kpi .l { font-size:.74rem; color:var(--secondary-text-color); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .kpi .w { font-size:1.12rem; font-weight:700; margin-top:2px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .kpi .s { font-size:.72rem; color:var(--secondary-text-color); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
    .kpi.klickbar { cursor:pointer; }
    h3 { font-size:.98rem; margin:16px 0 6px; display:flex; align-items:center; gap:6px; }
    h3 ha-icon { --mdc-icon-size:20px; color:var(--primary-color); }
    h3 .r { margin-left:auto; font-size:.78rem; font-weight:400; color:var(--secondary-text-color); }
    h4 { font-size:.9rem; margin:12px 0 4px; }
    .chart { width:100%; overflow:hidden; }
    .dia text.achse { font-size:10px; fill:var(--secondary-text-color); }
    .dia .gitter { stroke:var(--divider-color); stroke-width:1; opacity:.7; }
    .dia .null { stroke:var(--secondary-text-color); stroke-width:1; opacity:.55; }
    .dia .verlauf { fill:none; stroke:var(--secondary-text-color); stroke-width:1.4; opacity:.5; }
    .dia .punkt { stroke:var(--card-background-color, #fff); stroke-width:1.5; }
    .leg { display:flex; flex-wrap:wrap; gap:3px 12px; font-size:.76rem; color:var(--secondary-text-color); margin:2px 0 6px; }
    .leg i, .tip i, .pebs-mk-inhalt i { display:inline-block; width:9px; height:9px; border-radius:2px; margin-right:4px; vertical-align:middle; }
    .tip { position:absolute; z-index:5; pointer-events:none; background:var(--card-background-color, #fff); color:var(--primary-text-color); border:1px solid var(--divider-color); border-radius:8px; padding:6px 8px; font-size:.78rem; box-shadow:0 2px 8px rgba(0,0,0,.18); max-width:260px; display:none; line-height:1.45; }
    .zeile { display:grid; grid-template-columns:minmax(0, 1fr) auto; gap:2px 10px; padding:9px 2px; border-bottom:1px solid var(--divider-color); align-items:center; }
    .zeile.klickbar { cursor:pointer; }
    .zeile:last-child { border-bottom:0; }
    .zeile .n { font-size:.92rem; font-weight:500; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; display:flex; align-items:center; gap:6px; }
    .zeile .n ha-icon { --mdc-icon-size:18px; color:var(--secondary-text-color); flex:none; }
    .zeile .u { font-size:.76rem; color:var(--secondary-text-color); overflow-wrap:anywhere; }
    .zeile .b { font-weight:700; font-variant-numeric:tabular-nums; white-space:nowrap; text-align:right; }
    .zeile .b small { display:block; font-weight:400; font-size:.72rem; color:var(--secondary-text-color); }
    .eintrag { border-bottom:1px solid var(--divider-color); }
    .eintrag:last-child { border-bottom:0; }
    .eintrag > .zeile { border-bottom:0; }
    .eintrag.markiert { background:rgba(var(--rgb-primary-color, 3, 169, 244), .07); border-radius:10px; }
    .eintrag > .det { padding:0 2px 10px; }
    .monat { display:flex; justify-content:space-between; font-size:.78rem; font-weight:600; color:var(--secondary-text-color); margin:14px 2px 0; padding-bottom:4px; border-bottom:2px solid var(--divider-color); }
    .det { margin:6px 0 4px; font-size:.84rem; }
    .box { background:var(--secondary-background-color, rgba(127,127,127,.06)); border-radius:12px; padding:8px 10px; margin:6px 0; }
    .pos { display:grid; grid-template-columns:minmax(0, 1fr) auto; gap:1px 10px; padding:7px 4px; border-bottom:1px solid var(--divider-color); cursor:pointer; border-radius:8px; }
    .pos:hover { background:rgba(127,127,127,.06); }
    .pos.an { background:rgba(var(--rgb-primary-color, 3, 169, 244), .08); }
    .pos .pn { font-size:.88rem; overflow-wrap:anywhere; }
    .pos .pt { font-size:.72rem; color:var(--secondary-text-color); overflow-wrap:anywhere; }
    .pos .pb { font-variant-numeric:tabular-nums; font-weight:600; font-size:.88rem; text-align:right; white-space:nowrap; }
    .pos .pb small { display:block; font-weight:400; font-size:.7rem; color:var(--secondary-text-color); }
    .pos .pchips { grid-column:1 / -1; display:flex; gap:4px; flex-wrap:wrap; margin-top:2px; }
    .pos.pfand .pn, .pos.rabatt .pn { color:var(--secondary-text-color); }
    .marke { display:inline-flex; align-items:center; gap:3px; font-size:.7rem; font-weight:600; padding:1px 7px; border-radius:8px; background:rgba(127,127,127,.15); color:var(--secondary-text-color); white-space:nowrap; }
    .marke ha-icon { --mdc-icon-size:12px; }
    .marke.blau { background:rgba(37,125,224,.14); color:#257de0; }
    .marke.gruen { background:rgba(67,160,71,.15); color:#2e7d32; }
    .marke.orange { background:rgba(244,114,48,.15); color:#c2410c; }
    .marke.rot { background:rgba(229,57,53,.14); color:${ROT}; }
    .plus { color:${ROT}; } .minus { color:${GRUEN}; }
    .knoepfe { display:flex; gap:6px; flex-wrap:wrap; margin-top:8px; }
    button.k { font:inherit; font-size:.8rem; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color); border-radius:14px; padding:4px 11px; cursor:pointer; display:inline-flex; align-items:center; gap:4px; }
    button.k ha-icon { --mdc-icon-size:16px; }
    button.k.haupt { background:var(--primary-color); color:var(--text-primary-color, #fff); border-color:var(--primary-color); }
    button.k.rot { color:${ROT}; border-color:currentColor; }
    button.link { background:none; border:none; padding:0; font:inherit; color:var(--primary-color); cursor:pointer; text-decoration:underline; text-align:left; }
    .form { border:1px solid var(--primary-color); border-radius:12px; padding:10px; margin:6px 0 8px; background:var(--card-background-color); cursor:default; }
    .form h4 { margin:0 0 6px; font-size:.9rem; display:flex; align-items:center; gap:6px; }
    .feld { display:grid; grid-template-columns:repeat(auto-fill, minmax(min(170px, 100%), 1fr)); gap:8px; margin:6px 0; }
    .feld label { font-size:.74rem; color:var(--secondary-text-color); display:block; }
    .feld label > span { display:block; margin-bottom:2px; }
    .feld .breit { grid-column:1 / -1; }
    label.haken { display:flex; gap:6px; align-items:center; font-size:.84rem; margin:6px 0; cursor:pointer; }
    .kchips { display:flex; flex-wrap:wrap; gap:5px; margin:4px 0; }
    .kchips button { font:inherit; font-size:.8rem; border:1px solid var(--divider-color); background:transparent; color:var(--primary-text-color); border-radius:14px; padding:4px 10px; cursor:pointer; display:inline-flex; align-items:center; gap:4px; }
    .kchips button.an { background:var(--primary-color); border-color:var(--primary-color); color:var(--text-primary-color, #fff); }
    .kchips button ha-icon { --mdc-icon-size:15px; }
    .kk { display:grid; grid-template-columns:minmax(0, 1fr) auto; gap:4px 8px; align-items:end; padding:7px 0; border-bottom:1px solid var(--divider-color); }
    .kk:last-child { border-bottom:0; }
    .kk label { display:block; min-width:0; }
    .kk .kkn { display:flex; align-items:center; gap:6px; font-size:.84rem; margin-bottom:3px; }
    .kk .kkn ha-icon { --mdc-icon-size:16px; color:var(--secondary-text-color); }
    .kk input { font:inherit; font-size:.84rem; padding:6px 8px; border-radius:8px; border:1px solid var(--divider-color); background:var(--card-background-color); color:var(--primary-text-color); width:100%; box-sizing:border-box; }
    .balken { height:6px; border-radius:3px; background:var(--divider-color); overflow:hidden; grid-column:1 / -1; }
    .balken div { height:100%; border-radius:3px; }
    table { width:100%; border-collapse:collapse; font-size:.84rem; }
    th, td { padding:5px 4px; border-bottom:1px solid var(--divider-color); text-align:left; vertical-align:top; }
    th { font-size:.74rem; color:var(--secondary-text-color); font-weight:600; }
    td.z, th.z { text-align:right; font-variant-numeric:tabular-nums; white-space:nowrap; }
    tr.best td { font-weight:600; }
    .klein { font-size:.78rem; color:var(--secondary-text-color); }
    .leer { color:var(--secondary-text-color); font-size:.86rem; padding:10px 0; text-align:center; }
    .lade { padding:24px; text-align:center; color:var(--secondary-text-color); }
    .fehlertext { color:${ROT}; font-size:.84rem; }
    .meldung { margin:6px 16px; padding:7px 10px; border-radius:10px; background:var(--secondary-background-color, rgba(127,127,127,.08)); font-size:.84rem; }
    .hinweis { border-left:4px solid var(--primary-color); padding:8px 10px; margin:8px 0; border-radius:8px; background:var(--secondary-background-color, rgba(127,127,127,.06)); font-size:.86rem; display:flex; gap:8px; align-items:flex-start; }
    .hinweis > ha-icon { --mdc-icon-size:20px; color:var(--primary-color); flex:none; margin-top:1px; }
    .hinweis.offen { border-color:#f47230; } .hinweis.offen > ha-icon { color:#f47230; }
    .hinweis .t { font-weight:600; }
    .einst { border:1px dashed var(--divider-color); border-radius:12px; padding:8px 12px; margin:8px 0 10px; }
    .einst h4 { margin:10px 0 4px; font-size:.9rem; display:flex; gap:6px; align-items:center; }
    .aus { opacity:.55; }
    .tz { display:grid; grid-template-columns:minmax(0, 1fr) auto auto; gap:2px 10px; padding:6px 2px; border-bottom:1px solid var(--divider-color); font-size:.86rem; align-items:baseline; }
    .tz:last-child { border-bottom:0; }
    .tz .n { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    .tz .w { font-variant-numeric:tabular-nums; white-space:nowrap; color:var(--secondary-text-color); font-size:.78rem; }
    .tz .p { font-variant-numeric:tabular-nums; font-weight:700; white-space:nowrap; text-align:right; }
    a { color:var(--primary-color); }
    /* Kleines Fragezeichen am Abschnitt (gleich in allen peBs-Karten mit Abschnitts-Erklärungen) */
    .hk-knopf { flex: none; align-self: center; width: 40px; height: 40px; margin: -9px -8px -9px auto; padding: 0; border: 0; border-radius: 50%; background: none; color: var(--success-color, #43a047); cursor: pointer; display: inline-grid; place-items: center; font: inherit; vertical-align: middle; }
    .hk-knopf ha-icon, h2 .hk-knopf ha-icon, h3 .hk-knopf ha-icon, h4 .hk-knopf ha-icon { --mdc-icon-size: 22px; color: var(--success-color, #43a047); }
    .hk-knopf:hover, .hk-knopf:focus-visible { background: color-mix(in srgb, var(--success-color, #43a047) 18%, transparent); outline: none; }
    .hk-kopf { display: flex; align-items: center; gap: 6px; }
    .hk-text { margin: 6px 0 8px; border: 2px solid var(--success-color, #43a047); border-radius: 10px; overflow: hidden; background: color-mix(in srgb, var(--success-color, #43a047) 9%, var(--card-background-color, #fff)); font-weight: 400; text-align: left; }
    .hk-text[hidden] { display: none; }
    .hk-inhalt { padding: 8px 12px; font-size: 13px; line-height: 1.45; color: var(--primary-text-color); }
    .hk-inhalt ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; } .hk-inhalt p { margin: 6px 0 0; } .hk-inhalt b { font-weight: 600; }
    .hk-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--success-color, #43a047); color: #fff; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
    .hk-zu ha-icon { color: #fff; --mdc-icon-size: 16px; }
    details.pebs-hilfe { border:1px dashed var(--divider-color); border-radius:10px; padding:6px 10px; margin:6px 0 8px; }
    details.pebs-hilfe > summary { cursor:pointer; list-style:none; display:flex; gap:6px; align-items:center; color:var(--primary-color); font-size:.86rem; font-weight:500; }
    details.pebs-hilfe > summary::-webkit-details-marker { display:none; }
    details.pebs-hilfe > summary ha-icon { --mdc-icon-size:18px; flex:none; }
    details.pebs-hilfe .pebs-hilfe-pfeil { margin-left:auto; transition:transform .2s; }
    details.pebs-hilfe[open] .pebs-hilfe-pfeil { transform:rotate(180deg); }
    .pebs-hilfe-text { font-size:.84rem; line-height:1.45; padding-top:6px; color:var(--primary-text-color); }
    .pebs-hilfe-text ul { margin:0; padding-left:18px; display:flex; flex-direction:column; gap:5px; }
    .pebs-hilfe-text p { margin:6px 0 0; } .pebs-hilfe-text b { font-weight:600; }
    @media (prefers-reduced-motion: reduce) { details.pebs-hilfe .pebs-hilfe-pfeil { transition:none; } }
  `;

  // ------------------------------------------------------------------ Position halten (gleich in allen peBs-Karten)
  // Was man antippt, bleibt beim Neuzeichnen der Karte genau an seiner Stelle auf dem Bildschirm – auch wenn sie kurz
  // nachlädt (solange hält die Karte ihre Höhe). Verschwindet es (z. B. ein erledigter Eintrag), rückt das Nächste an
  // seine Stelle. Zeichnet die Karte ohne Tippen neu (neue Daten), bleibt stehen, was oben im Bild ist. Rollt man selbst
  // (Wischen, Mausrad, Tasten), tippt man außerhalb der Karte oder ändert sich die Größe des Bildes (Tastatur auf dem
  // Handy), hält der Baustein nichts mehr fest; Elemente in einem Fenster über der Seite hält er nie. Von selbst rollt
  // eine Karte nie mehr ganz nach oben: PebsPosition.zeigen(el) bringt Aufgeklapptes nur so weit ins Bild, dass sein
  // Anfang zu sehen ist ({ ganz: true }: das ganze Element, wenn es passt); nur Sprünge aus einer anderen Karte dürfen
  // mit { oben: true } an den oberen Rand. Erkannt werden Elemente am Merkmal (data-…, id, name, for, href; sonst Tag und
  // Klassen) und ihrer Nummer darunter – so übersteht der Halt das Neuzeichnen (innerHTML).
  // „Weitere zeigen“ (Attribut data-pebs-weiter am Knopf, bei Umschaltern nur im zugeklappten Zustand): gehalten wird,
  // was über dem Knopf steht, nicht der Knopf oder das Nächste – neue Zeilen wachsen nach unten, die Ansicht bleibt stehen.
  // Einbinden: PebsPosition.anbinden(this.shadowRoot) direkt nach attachShadow; mehrfaches Anbinden schadet nicht.
  class PebsPosition {
    static anbinden(wurzel) {
      if (!wurzel || typeof MutationObserver === "undefined" || typeof wurzel.addEventListener !== "function") return null;
      let p = PebsPosition.gebunden.get(wurzel);
      if (!p) {
        try {
          p = new PebsPosition(wurzel);
        } catch (_e) {
          return null; // Tests ohne echtes DOM: ohne Halt
        }
        PebsPosition.gebunden.set(wurzel, p);
      }
      return p;
    }

    // Element ins Bild bringen, ohne zu springen: nur wenn sein Anfang nicht zu sehen ist, und nur so weit wie nötig.
    static zeigen(el, { oben = false, ganz = false, glatt = true } = {}) {
      if (!el?.isConnected || typeof el.getBoundingClientRect !== "function") return;
      for (const w of [el.shadowRoot, el.getRootNode?.()]) {
        const p = w && PebsPosition.gebunden.get(w);
        if (!p) continue;
        p.loslassen(); // die Karte will selbst dorthin – nichts mehr festhalten …
        p.frei = Date.now() + 1200; // … auch nicht beim gleich folgenden Neuzeichnen
      }
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return;
      const kopf = PebsPosition.kopf(el);
      const hoehe = window.innerHeight || document.documentElement.clientHeight || 0;
      let dy = 0;
      if (oben || r.top < kopf) dy = r.top - kopf - 8;
      else {
        // so viel vom Anfang soll zu sehen sein: ein Drittel des Bildes – mit ganz das ganze Element, wenn es passt
        const passt = ganz && r.height <= hoehe - kopf - 16;
        const anfang = passt ? r.height : Math.min(r.height, Math.max(80, (hoehe - kopf) * 0.33));
        if (r.top + anfang > hoehe) dy = Math.min(r.top + anfang - hoehe + 8, r.top - kopf - 8);
      }
      if (Math.abs(dy) >= 1) PebsPosition.rollen(el, dy, glatt);
    }

    // Unterkante der Kopfleiste von Home Assistant (Titel und Tabs) – darunter beginnt das Sichtbare
    static kopf(start) {
      let n = start;
      for (let i = 0; i < 40 && n; i += 1) {
        const host = n.getRootNode?.()?.host;
        if (!host) break;
        if (host.localName === "hui-root") {
          const r = host.shadowRoot?.querySelector(".header")?.getBoundingClientRect();
          if (r) return r.height > 0 ? Math.max(0, r.bottom) : 0;
          break;
        }
        n = host;
      }
      try {
        const h = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--header-height"));
        return Number.isFinite(h) && h > 0 ? h : 56;
      } catch (_e) {
        return 56;
      }
    }

    // Der Bereich, in dem die Karte rollt (in Home Assistant meist die ganze Seite)
    static rollbar(start) {
      for (let n = start; n;) {
        n = n.assignedSlot || n.parentElement || n.parentNode?.host || null;
        if (!n || n === document.body || n === document.documentElement) break;
        let oy = "";
        try {
          oy = getComputedStyle(n).overflowY;
        } catch (_e) {
          oy = "";
        }
        if (["auto", "scroll", "overlay"].includes(oy) && n.scrollHeight > n.clientHeight + 1) return n;
      }
      return document.scrollingElement || document.documentElement;
    }

    // Rollen; gibt den Bereich zurück und wie weit er sich (sofort) bewegt hat
    static rollen(start, dy, glatt = false) {
      const s = PebsPosition.rollbar(start);
      const vorher = s.scrollTop;
      let ruhig = false;
      try {
        ruhig = matchMedia("(prefers-reduced-motion: reduce)").matches;
      } catch (_e) {
        ruhig = false;
      }
      try {
        s.scrollBy({ top: dy, behavior: glatt && !ruhig ? "smooth" : "instant" });
      } catch (_e) {
        s.scrollTop += dy;
      }
      return { s, bewegt: s.scrollTop - vorher };
    }

    // Merkmal eines Elements, das das Neuzeichnen übersteht (leer: keins)
    static merkmal(el) {
      if (!el || el.nodeType !== 1 || !el.attributes) return "";
      const teile = [];
      for (const a of el.attributes) {
        const stark = (a.name.startsWith("data-") && !a.name.startsWith("data-pebs")) ||
          ["id", "name", "for", "href"].includes(a.name);
        if (stark && a.value.length <= 300) teile.push(`[${a.name}="${window.CSS.escape(a.value)}"]`);
      }
      if (teile.length) return el.localName + teile.join("");
      const klassen = [...(el.classList || [])].filter((k) => !/^(auf|zu|offen|aktiv|an|aus|busy|laeuft|neu|gewaehlt|markiert)$/.test(k));
      return klassen.length ? el.localName + klassen.map((k) => `.${window.CSS.escape(k)}`).join("") : "";
    }

    static global() {
      if (PebsPosition.angemeldet) return;
      PebsPosition.angemeldet = true;
      const nutzer = () => {
        const t = Date.now();
        for (const p of PebsPosition.alle) {
          if (!p.wurzel.host?.isConnected) PebsPosition.alle.delete(p); // kommt beim nächsten Tippen wieder dazu
          p.bewegt = t;
          p.loslassen();
        }
      };
      let startY = null;
      window.addEventListener("wheel", nutzer, { passive: true, capture: true });
      window.addEventListener("touchstart", (ev) => { startY = ev.touches?.[0]?.clientY ?? null; }, { passive: true, capture: true });
      window.addEventListener("touchmove", (ev) => {
        const y = ev.touches?.[0]?.clientY;
        if (startY === null || y === undefined || Math.abs(y - startY) > 10) nutzer(); // kleines Zittern beim Tippen zählt nicht
      }, { passive: true, capture: true });
      window.addEventListener("keydown", (ev) => {
        const t = ev.composedPath?.()[0];
        if (t && (t.isContentEditable || ["input", "textarea", "select"].includes(t.localName))) return;
        if (["PageDown", "PageUp", "ArrowDown", "ArrowUp", "Home", "End", " "].includes(ev.key)) nutzer();
      }, true);
      // Ein Tipp außerhalb einer Karte (auch auf die Bildlaufleiste) beendet ihren Halt
      window.addEventListener("pointerdown", (ev) => {
        const pfad = ev.composedPath?.() || [];
        for (const p of PebsPosition.alle) if (!pfad.includes(p.wurzel)) p.loslassen();
      }, { passive: true, capture: true });
      // Tastatur auf dem Handy, Drehen, anderes Fenster: das Bild ändert sich – der Browser rollt dann selbst
      window.addEventListener("resize", nutzer, { passive: true });
      window.visualViewport?.addEventListener("resize", nutzer, { passive: true });
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.halt = null; // nach dem Tippen: { kette, seit, ende, max, hoehe }
      this.oben = null; // ohne Tippen: was oben im Bild ist
      this.bewegt = 0;
      this.gerollt = 0;
      this.min = null;
      this.box = null;
      this.uhr = null;
      this.bild = 0;
      this.frei = 0; // bis dahin hält der Baustein nichts fest (die Karte rollt selbst, zeigen)
      const merken = (ev) => this.tippen(ev);
      wurzel.addEventListener("pointerdown", merken, true);
      wurzel.addEventListener("click", merken, true);
      wurzel.addEventListener("change", merken, true);
      wurzel.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === " ") merken(ev); }, true);
      PebsPosition.global();
      this.zeichnenAbfangen();
      this.beob = new MutationObserver(() => this.neu());
      this.beob.observe(wurzel, { childList: true, subtree: true });
    }

    // Zeichnet die Karte alles neu (wurzel.innerHTML = …), ist die neue ha-card einen Moment lang leer. Der Browser
    // rollte dann ganz nach oben. Deshalb vorher die Höhe festhalten; neu() gibt sie wieder frei.
    zeichnenAbfangen() {
      const art = typeof ShadowRoot === "undefined" ? null : Object.getOwnPropertyDescriptor(ShadowRoot.prototype, "innerHTML")
        || Object.getOwnPropertyDescriptor(window.Element?.prototype || {}, "innerHTML");
      if (!art?.set || !(this.wurzel instanceof ShadowRoot)) return;
      const p = this;
      Object.defineProperty(this.wurzel, "innerHTML", {
        configurable: true,
        get() { return art.get.call(this); },
        set(html) {
          const host = this.host;
          if (!p.min && host?.isConnected && host.style) {
            const h = host.getBoundingClientRect().height;
            if (h && PebsPosition.rollbar(host).scrollTop >= 1) {
              p.min = { alt: host.style.minHeight };
              host.style.minHeight = `${Math.round(h)}px`;
            }
          }
          art.set.call(this, html);
        },
      });
    }

    // Die neue ha-card, solange sie ihren Inhalt noch nicht zeigt (Lit zeichnet erst im nächsten Schritt)
    unfertig() {
      const k = this.wurzel.querySelector("ha-card");
      return k?.shadowRoot && !k.shadowRoot.querySelector("slot") ? k : null;
    }

    tippen(ev) {
      const jetzt = Date.now();
      if (ev.type !== "pointerdown" && this.halt && jetzt - this.halt.seit < 800) return; // schon gemerkt
      const host = this.wurzel.host;
      if (!host?.isConnected) return;
      const pfad = ev.composedPath?.() || [];
      const ziel = pfad.find((n) => n?.nodeType === 1 && n.getRootNode?.() === this.wurzel);
      const kette = [];
      for (let el = ziel; el && kette.length < 8; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) kette.push(k);
      }
      // Eindeutige Merkmale (data-…, id) zuerst: Klassen allein treffen nach dem Aufklappen leicht die nächste Zeile
      kette.sort((a, b) => b.sel.includes("[") - a.sel.includes("["));
      const oben = this.obenFinden();
      if (oben) kette.push(oben); // zur Not: was oben im Bild ist
      const weiter = pfad.find((n) => n?.nodeType === 1 && n.hasAttribute?.("data-pebs-weiter"));
      const fest = weiter ? this.darueber(weiter) : null;
      if (fest) kette.splice(0, kette.length, fest);
      if (!kette.length) return;
      PebsPosition.alle.add(this);
      this.anschliessen();
      this.mindestEnde();
      this.halt = { kette, seit: jetzt, ende: jetzt + PebsPosition.FENSTER, max: jetzt + PebsPosition.MAX,
        hoehe: host.getBoundingClientRect().height || 0 };
      this.wecker();
    }

    // Was über einem Knopf „Weitere zeigen“ steht (am Knopf hochsteigen, bis davor etwas mit Merkmal kommt)
    darueber(knopf) {
      for (let n = knopf; n && n.getRootNode?.() === this.wurzel; n = n.parentElement) {
        const oben = n.getBoundingClientRect().top;
        for (let v = n.previousElementSibling; v; v = v.previousElementSibling) {
          const k = v.getBoundingClientRect().bottom <= oben + 1 ? this.eintrag(v) : null;
          if (k) return { ...k, danach: null, davor: null };
        }
      }
      return null;
    }

    eintrag(el) {
      const sel = PebsPosition.merkmal(el);
      if (!sel) return null;
      const r = el.getBoundingClientRect();
      if (!r.height && !r.width) return null;
      return { sel, nr: this.nummer(el, sel), top: r.top, danach: this.nachbar(el, "nextElementSibling"),
        davor: this.nachbar(el, "previousElementSibling") };
    }

    nachbar(el, richtung) {
      let n = el[richtung];
      for (let i = 0; n && i < 6; i += 1, n = n[richtung]) {
        const sel = PebsPosition.merkmal(n);
        const r = n.getBoundingClientRect();
        if (sel && (r.height || r.width)) return { sel, nr: this.nummer(n, sel), top: r.top };
      }
      return null;
    }

    nummer(el, sel) {
      try {
        return Math.max(0, [...this.wurzel.querySelectorAll(sel)].indexOf(el));
      } catch (_e) {
        return 0;
      }
    }

    finden(sel, nr) {
      try {
        return this.wurzel.querySelectorAll(sel)[nr] || null;
      } catch (_e) {
        return null;
      }
    }

    // Nach dem Neuzeichnen (MutationObserver – noch vor dem nächsten Bild)
    neu(versuch = 0) {
      const jetzt = Date.now();
      if (this.halt && jetzt > this.halt.ende) this.loslassen(false);
      const host = this.wurzel.host;
      if (!host?.isConnected) {
        this.mindestEnde();
        return;
      }
      const karte = versuch < 5 ? this.unfertig() : null;
      if (karte) { // erst messen, wenn die ha-card fertig ist – noch vor dem nächsten Bild, notfalls im nächsten
        const weiter = () => this.neu(versuch + 1);
        if (versuch < 4) Promise.resolve(karte.updateComplete).then(weiter, weiter);
        else requestAnimationFrame(weiter);
        return;
      }
      PebsPosition.alle.add(this);
      this.anschliessen(); // ab jetzt merkt sich der Baustein beim Rollen, was oben im Bild ist
      if (jetzt < this.frei) {
        // die Karte rollt gerade selbst (zeigen) – nichts festhalten
      } else if (this.halt) {
        this.halt.ende = Math.min(this.halt.max, Math.max(this.halt.ende, jetzt + PebsPosition.NACHLAUF));
        this.mindestHalten(); // erst die Höhe halten, dann messen – sonst rollt der Browser schon nach oben
        if (this.halten(this.halt.kette, true)) this.mindestEnde();
        this.wecker();
      } else if (this.oben && jetzt - this.bewegt > 400 && jetzt - this.gerollt > 200) {
        this.halten([this.oben], false); // nicht, während die Seite noch rollt (Schwung nach dem Wischen)
      }
      if (!this.halt) this.mindestEnde();
      this.oben = this.obenFinden();
    }

    halten(kette, tipp) {
      for (const k of kette) {
        let el = this.finden(k.sel, k.nr);
        let soll = k.top;
        if (!el && k.danach) el = this.finden(k.danach.sel, k.danach.nr); // das Nächste rückt an die Stelle
        if (!el && k.davor) {
          el = this.finden(k.davor.sel, k.davor.nr);
          soll = k.davor.top;
        }
        if (!el) continue;
        const r = el.getBoundingClientRect();
        if (!r.height && !r.width) continue;
        const dy = r.top - soll;
        if (Math.abs(dy) < 1) return true;
        const { s, bewegt } = PebsPosition.rollen(this.wurzel.host, dy, false);
        if (Math.abs(bewegt) >= 1 && Math.abs(el.getBoundingClientRect().top - r.top) < 0.5) {
          // bleibt beim Rollen stehen (z. B. in einem Fenster über der Seite): zurück, das Nächste versuchen
          try {
            s.scrollBy({ top: -bewegt, behavior: "instant" });
          } catch (_e) {
            s.scrollTop -= bewegt;
          }
          continue;
        }
        return true;
      }
      return !tipp;
    }

    // Was oben im Bild ist (nur wenn die Karte oben aus dem Bild ragt)
    obenFinden() {
      const host = this.wurzel.host;
      if (!host?.isConnected || typeof this.wurzel.elementFromPoint !== "function") return null;
      const kopf = PebsPosition.kopf(host);
      const h = host.getBoundingClientRect();
      if (h.top >= kopf || h.bottom <= kopf + 20) return null;
      const x = Math.min(Math.max(h.left + h.width / 2, 1), (window.innerWidth || 1) - 1);
      let el = this.wurzel.elementFromPoint(x, kopf + 12);
      for (; el && el.getRootNode?.() === this.wurzel; el = el.parentElement) {
        const k = this.eintrag(el);
        if (k) return k;
      }
      return null;
    }

    anschliessen() {
      const s = PebsPosition.rollbar(this.wurzel.host);
      if (s === this.box) return;
      const auf = s === document.scrollingElement || s === document.documentElement ? window : s;
      if (this.box) (this.box === document.scrollingElement || this.box === document.documentElement ? window : this.box)
        .removeEventListener("scroll", this.beimRollen);
      this.beimRollen = this.beimRollen || (() => {
        this.gerollt = Date.now();
        if (this.bild) return;
        this.bild = requestAnimationFrame(() => {
          this.bild = 0;
          if (!this.halt) this.oben = this.obenFinden();
        });
      });
      auf.addEventListener("scroll", this.beimRollen, { passive: true });
      this.box = s;
    }

    mindestHalten() {
      const host = this.wurzel.host;
      if (this.min || !host?.style || !this.halt?.hoehe) return;
      this.min = { alt: host.style.minHeight };
      host.style.minHeight = `${Math.round(this.halt.hoehe)}px`;
    }

    mindestEnde() {
      const host = this.wurzel.host;
      if (!this.min) return;
      if (host?.style) host.style.minHeight = this.min.alt;
      this.min = null;
    }

    wecker() {
      clearTimeout(this.uhr);
      const h = this.halt;
      if (!h) return;
      this.uhr = setTimeout(() => {
        if (this.halt === h && Date.now() >= h.ende) this.loslassen();
        else if (this.halt === h) this.wecker();
      }, Math.max(50, h.ende - Date.now() + 20));
    }

    loslassen(freigeben = true) {
      this.halt = null;
      clearTimeout(this.uhr);
      if (freigeben) this.mindestEnde();
    }
  }
  PebsPosition.gebunden = new WeakMap();
  PebsPosition.alle = new Set();
  PebsPosition.angemeldet = false;
  PebsPosition.FENSTER = 2500; // so lange nach dem Tippen hält der Baustein fest …
  PebsPosition.NACHLAUF = 1500; // … und nach jedem Neuzeichnen noch so lange (die Antwort des Diensts kommt später) …
  PebsPosition.MAX = 10000; // … höchstens aber so lange

  // ------------------------------------------------------------------ Rückmeldung beim Speichern (gleich in allen peBs-Karten)
  // Der gedrückte Knopf blinkt „Wird gespeichert …“, danach steht dort „✓ Gespeichert“ oder „✗ Nicht gespeichert“ mit dem
  // Grund darunter. Der Zustand hängt am Merkmal des Knopfs (Aktion, Formular, Kennung, Beschriftung) und übersteht so
  // das Neuzeichnen der Karte. arbeit() meldet: false = nicht gespeichert, Text = nicht gespeichert mit Grund,
  // Fehler werfen = nicht gespeichert mit Fehlertext, null = abgebrochen bzw. Rückfrage (keine Anzeige),
  // alles andere = gespeichert.
  class PebsSpeichern {
    constructor(wurzel) {
      this.wurzel = wurzel;
      this.stand = null;
      this.geaendert = new Set();
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsSpeichern.STIL);
        wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
      } catch (e) {
        /* ohne eigenen Stil: nur der Text am Knopf wechselt */
      }
      this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
    }

    static merkmal(knopf) {
      const attr = (el) => [...el.attributes]
        .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name))
        .map((a) => `${a.name}=${a.value}`).join(",");
      const teile = [`${knopf.tagName}[${attr(knopf)}]`];
      const form = knopf.closest("form");
      if (form) {
        teile.push(`form[${attr(form)}]`);
        form.querySelectorAll('input[type="hidden"]').forEach((i) => teile.push(`${i.name}=${i.value}`));
      }
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const d = el.dataset || {};
        if (el !== form && (d.id || d.key || d.uid)) {
          teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
          break;
        }
      }
      teile.push(knopf._pebsSp ? knopf._pebsSp.text : (knopf.textContent || "").trim());
      return teile.join("|");
    }

    // arbeit ausführen und den Stand am Knopf zeigen; texte: {laeuft, ok, fehler} ersetzt die Standardtexte
    async speichern(knopf, arbeit, texte = {}) {
      if (!knopf || !knopf.isConnected) return arbeit();
      const merkmal = PebsSpeichern.merkmal(knopf);
      if (this.stand && this.stand.merkmal === merkmal && this.stand.phase === "laeuft") return undefined; // läuft schon
      this.beenden();
      const s = {
        merkmal, phase: "laeuft", grund: "",
        texte: { laeuft: "Wird gespeichert …", ok: "✓ Gespeichert", fehler: "✗ Nicht gespeichert", ...texte },
      };
      this.stand = s;
      this.anwenden();
      const beginn = Date.now();
      let ergebnis;
      let grund = "";
      try {
        ergebnis = await arbeit();
      } catch (e) {
        ergebnis = false;
        grund = String(e?.message || e || "");
      }
      if (ergebnis === null && !grund) {
        if (this.stand === s) this.beenden();
        return null;
      }
      if (typeof ergebnis === "string") grund = ergebnis;
      const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
      const rest = 450 - (Date.now() - beginn); // „Wird gespeichert …“ kurz sichtbar lassen
      if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
      if (this.stand !== s) return ergebnis;
      s.phase = ok ? "ok" : "fehler";
      s.grund = ok ? "" : grund;
      this.anwenden();
      clearTimeout(this.uhr);
      this.uhr = setTimeout(() => {
        if (this.stand === s) this.beenden();
      }, ok ? 2500 : 6000);
      return ergebnis;
    }

    anwenden() {
      const s = this.stand;
      if (!s || !this.wurzel) return;
      this.beobachter?.disconnect();
      try {
        for (const k of this.wurzel.querySelectorAll("button")) {
          const merk = k._pebsSp ? k._pebsSp.merkmal : PebsSpeichern.merkmal(k);
          if (merk === s.merkmal) this.zeigen(k, s);
        }
      } finally {
        this.beobachter?.observe(this.wurzel, { childList: true, subtree: true });
      }
    }

    zeigen(k, s) {
      if (!k._pebsSp) {
        k._pebsSp = { merkmal: s.merkmal, html: k.innerHTML, text: (k.textContent || "").trim(), phase: "" };
        this.geaendert.add(k);
      }
      if (k._pebsSp.phase === s.phase) return;
      k._pebsSp.phase = s.phase;
      k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
      k.classList.add(`pebs-sp-${s.phase}`);
      k.textContent = s.texte[s.phase];
      if (s.phase === "laeuft") k.setAttribute("aria-busy", "true");
      else k.removeAttribute("aria-busy");
      // Liegt der Knopf nach dem Neuzeichnen in einem zugeklappten Bereich, steht der Stand an dessen Überschrift
      let zu = null;
      for (let el = k.parentElement; el && el !== this.wurzel; el = el.parentElement) {
        if (el.tagName === "DETAILS" && !el.open) zu = el;
      }
      const ueberschrift = zu && zu.querySelector(":scope > summary");
      k._pebsSpMarke?.remove();
      k._pebsSpMarke = null;
      if (ueberschrift) {
        const m = document.createElement("span");
        m.className = `pebs-sp-marke pebs-sp-${s.phase}`;
        m.textContent = s.texte[s.phase];
        ueberschrift.appendChild(m);
        k._pebsSpMarke = m;
      }
      k._pebsSpGrund?.remove();
      if (s.phase === "fehler" && s.grund) {
        const g = document.createElement("span");
        g.className = "pebs-sp-grund";
        g.setAttribute("role", "alert");
        g.textContent = s.grund;
        if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
        else k.insertAdjacentElement("afterend", g);
        k._pebsSpGrund = g;
      }
    }

    beenden() {
      clearTimeout(this.uhr);
      this.stand = null;
      this.beobachter?.disconnect();
      for (const k of this.geaendert) {
        k._pebsSpGrund?.remove();
        k._pebsSpMarke?.remove();
        if (k.isConnected && k._pebsSp) {
          k.innerHTML = k._pebsSp.html;
          k.classList.remove("pebs-sp-laeuft", "pebs-sp-ok", "pebs-sp-fehler");
          k.removeAttribute("aria-busy");
        }
        delete k._pebsSp;
        delete k._pebsSpGrund;
        delete k._pebsSpMarke;
      }
      this.geaendert.clear();
    }
  }
  PebsSpeichern.STIL = `
    .pebs-sp-laeuft { pointer-events:none; cursor:progress; animation:pebs-sp-blinken .9s ease-in-out infinite; }
    .pebs-sp-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
    .pebs-sp-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important; }
    .pebs-sp-marke { display:inline-block; margin-left:8px; padding:1px 8px; border-radius:10px; font-size:.78rem; font-weight:600; vertical-align:middle; }
    .pebs-sp-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
    @keyframes pebs-sp-blinken { 50% { opacity:.35; } }
    @media (prefers-reduced-motion: reduce) { .pebs-sp-laeuft { animation:none; opacity:.6; } }
  `;

  // ------------------------------------------------------------------ Animierter Aktualisieren-Knopf (gleich in allen peBs-Karten)
  // Knöpfe, die Daten neu holen, tragen data-pebs-ak. Gedrückt dreht sich das ⟳, ein Lichtstreifen läuft über den Knopf und
  // dort steht „Wird aktualisiert …“; danach steht kurz „Aktualisiert“ mit ✓ (grün) oder „Nicht aktualisiert“ (rot, Grund
  // darunter). Läuft eine Aktualisierung im Hintergrund (Zeitplan, anderes Gerät), setzt die Karte data-pebs-ak="laeuft" –
  // dann dreht sich der Knopf ebenso (ohne ✓ am Ende). Der Zustand hängt am Merkmal des Knopfs (Aktion,
  // Kennung, Beschriftung) und übersteht das Neuzeichnen der Karte; die Drehung läuft dabei ohne Sprung weiter. Eigene
  // Texte: data-pebs-ak-text="Wird eingelesen …|Eingelesen|Nicht eingelesen" am Knopf oder optionen beim Drücken.
  // Einbinden: PebsAktualisieren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  // Drücken: PebsAktualisieren.anbinden(wurzel).aktualisieren(knopf, arbeit, optionen). arbeit() meldet: false = nicht
  // aktualisiert, Text = nicht aktualisiert mit Grund, Fehler werfen = nicht aktualisiert mit Fehlertext, null = abgebrochen
  // (keine Anzeige), alles andere = aktualisiert. optionen: { laeuft, ok, fehler } ersetzt die Texte; warten (ms, Standard
  // 15 s): so lange weiterdrehen, wie die Karte den Knopf danach noch als laufend zeigt.
  class PebsAktualisieren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let a = PebsAktualisieren.gebunden.get(wurzel);
      if (!a) {
        a = new PebsAktualisieren(wurzel);
        PebsAktualisieren.gebunden.set(wurzel, a);
      }
      return a;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.staende = new Map(); // Merkmal → { phase, beginn, texte, grund }
      this.extern = new Map(); // Merkmal → Beginn einer Aktualisierung, die die Karte als laufend zeigt
      this.geaendert = new Set();
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsAktualisieren.STIL);
        wurzel.adoptedStyleSheets = [...wurzel.adoptedStyleSheets, blatt];
      } catch (e) {
        /* ohne eigenen Stil: nur Symbol und Text wechseln */
      }
      this.beobachter = typeof MutationObserver === "undefined" ? null : new MutationObserver(() => this.anwenden());
      this.anwenden();
    }

    static merkmal(knopf) {
      if (knopf._pebsAk) return knopf._pebsAk.merkmal;
      const attr = (el) => [...el.attributes]
        .filter((a) => /^(data-|id$|name$|value$|type$)/.test(a.name) && !a.name.startsWith("data-pebs-"))
        .map((a) => `${a.name}=${a.value}`).join(",");
      const teile = [`${knopf.tagName}[${attr(knopf)}]`];
      for (let el = knopf.parentElement; el; el = el.parentElement) {
        const d = el.dataset || {};
        if (d.id || d.key || d.uid) {
          teile.push(`${el.tagName}[${d.id || ""},${d.key || ""},${d.uid || ""}]`);
          break;
        }
      }
      teile.push((knopf.textContent || "").trim());
      return teile.join("|");
    }

    static texte(knopf, s) {
      const [laeuft, ok, fehler] = String(knopf.getAttribute("data-pebs-ak-text") || "").split("|");
      const eigen = Object.fromEntries(Object.entries({ laeuft, ok, fehler }).filter(([, t]) => t));
      return { ...PebsAktualisieren.TEXTE, ...eigen, ...(s ? s.texte : {}) };
    }

    // Zeigt die Karte den Knopf (nach dem Neuzeichnen) als laufend?
    laeuftExtern(merkmal) {
      if (typeof this.wurzel.querySelectorAll !== "function") return false;
      return [...this.wurzel.querySelectorAll('[data-pebs-ak="laeuft"]')].some((k) => PebsAktualisieren.merkmal(k) === merkmal);
    }

    // arbeit ausführen und den Stand am Knopf zeigen
    async aktualisieren(knopf, arbeit, optionen = {}) {
      if (!knopf || !knopf.isConnected) return arbeit();
      if (!knopf.hasAttribute("data-pebs-ak")) knopf.setAttribute("data-pebs-ak", "");
      const merkmal = PebsAktualisieren.merkmal(knopf);
      const alt = this.staende.get(merkmal);
      if (alt && alt.phase === "laeuft") return undefined; // läuft schon
      clearTimeout(alt?.uhr);
      const { warten = 15000, ...texte } = optionen || {};
      const s = { merkmal, phase: "laeuft", beginn: this.extern.get(merkmal) ?? Date.now(), grund: "", texte };
      this.staende.set(merkmal, s);
      this.anwenden();
      const start = Date.now();
      let ergebnis;
      let grund = "";
      try {
        ergebnis = await arbeit();
      } catch (e) {
        ergebnis = false;
        grund = String(e?.message || e || "");
      }
      if (ergebnis === null && !grund) {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
        return null;
      }
      if (typeof ergebnis === "string") grund = ergebnis;
      const ok = ergebnis !== false && typeof ergebnis !== "string" && !grund;
      const rest = 1000 - (Date.now() - start); // mindestens eine Umdrehung – man sieht, dass der Druck ankam
      if (rest > 0) await new Promise((fertig) => setTimeout(fertig, rest));
      // Zeigt die Karte noch „läuft“ (Arbeit im Hintergrund), weiterdrehen, bis sie fertig meldet
      const bis = Date.now() + warten;
      while (ok && this.staende.get(merkmal) === s && Date.now() < bis && this.laeuftExtern(merkmal)) {
        await new Promise((fertig) => setTimeout(fertig, 250));
      }
      if (this.staende.get(merkmal) !== s) return ergebnis;
      this.extern.delete(merkmal); // das ✓ kommt von hier, nicht noch einmal vom Ende im Hintergrund
      s.phase = ok ? "ok" : "fehler";
      s.grund = ok ? "" : grund;
      this.anwenden();
      s.uhr = setTimeout(() => {
        if (this.staende.get(merkmal) === s) this.loesen(merkmal);
      }, ok ? 2200 : 6000);
      return ergebnis;
    }

    loesen(merkmal) {
      clearTimeout(this.staende.get(merkmal)?.uhr);
      this.staende.delete(merkmal);
      this.anwenden();
    }

    anwenden() {
      if (!this.wurzel || typeof this.wurzel.querySelectorAll !== "function") return;
      this.beobachter?.disconnect();
      try {
        const jetzt = Date.now();
        const knoepfe = [...this.wurzel.querySelectorAll("[data-pebs-ak]")];
        const gesehen = new Map(); // Merkmal → läuft laut Karte
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          gesehen.set(m, gesehen.get(m) || k.getAttribute("data-pebs-ak") === "laeuft");
        }
        // Lauf im Hintergrund zu Ende (oder Knopf nicht mehr zu sehen): einfach wieder normal – das ✓ gibt es nur nach dem Drücken
        for (const m of this.extern.keys()) {
          if (!gesehen.get(m)) this.extern.delete(m);
        }
        for (const [m, laeuft] of gesehen) {
          if (laeuft && !this.extern.has(m)) this.extern.set(m, this.staende.get(m)?.beginn ?? jetzt);
        }
        for (const k of this.geaendert) {
          if (!k.isConnected) {
            k._pebsAkGrund?.remove();
            this.geaendert.delete(k);
          }
        }
        for (const k of knoepfe) {
          const m = PebsAktualisieren.merkmal(k);
          const s = this.staende.get(m);
          const phase = s ? s.phase : this.extern.has(m) ? "laeuft" : "";
          this.zeigen(k, phase, s, s?.beginn ?? this.extern.get(m) ?? jetzt);
        }
      } finally {
        this.beobachter?.observe(this.wurzel, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-pebs-ak"] });
      }
    }

    zeigen(k, phase, s, beginn) {
      if (!phase) {
        if (k._pebsAk) this.zuruecksetzen(k);
        return;
      }
      const grund = phase === "fehler" && s ? s.grund : "";
      if (!k._pebsAk) {
        k._pebsAk = {
          merkmal: PebsAktualisieren.merkmal(k), html: k.innerHTML, phase: "", grund: "",
          titel: k.getAttribute("title"), aria: k.getAttribute("aria-label"),
        };
        this.geaendert.add(k);
      }
      if (k._pebsAk.phase === phase && k._pebsAk.grund === grund) return;
      if (phase === "laeuft" && k._pebsAk.phase !== "laeuft") {
        k.style.setProperty("--pebs-ak-phase", `-${(Date.now() - beginn) % 1000}ms`); // Drehung ohne Sprung fortsetzen
      }
      k._pebsAk.phase = phase;
      k._pebsAk.grund = grund;
      const texte = PebsAktualisieren.texte(k, s);
      const vorlage = document.createElement("template");
      vorlage.innerHTML = k._pebsAk.html;
      const inhalt = vorlage.content;
      const symbol = { laeuft: "mdi:refresh", ok: "mdi:check", fehler: "mdi:alert-circle-outline" }[phase];
      let ikon = inhalt.querySelector("ha-icon");
      if (!ikon) {
        ikon = document.createElement("ha-icon");
        const anderes = inhalt.querySelector("ha-svg-icon, svg");
        if (anderes) anderes.replaceWith(ikon);
        else inhalt.prepend(ikon);
      }
      ikon.setAttribute("icon", symbol);
      ikon.classList.add("pebs-ak-ikon");
      // Beschriftung: der erste Text außerhalb des Symbols bekommt den neuen Text (Leerzeichen davor und danach bleiben),
      // weitere Texte werden leer
      let beschriftet = false;
      const gang = document.createTreeWalker(inhalt, NodeFilter.SHOW_TEXT);
      for (let t = gang.nextNode(); t; t = gang.nextNode()) {
        if (ikon.contains(t) || !t.nodeValue.trim()) continue;
        const [, vor, , nach] = t.nodeValue.match(/^(\s*)([\s\S]*?)(\s*)$/);
        t.nodeValue = beschriftet ? "" : vor + texte[phase] + nach;
        beschriftet = true;
      }
      k.replaceChildren(inhalt);
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler");
      k.classList.add(`pebs-ak-${phase}`);
      k.classList.toggle("pebs-ak-rund", !beschriftet);
      if (phase === "laeuft") k.setAttribute("aria-busy", "true");
      else k.removeAttribute("aria-busy");
      const titel = grund ? `${texte[phase]}: ${grund}` : texte[phase];
      k.setAttribute("title", titel);
      if (!beschriftet) k.setAttribute("aria-label", titel);
      k._pebsAkGrund?.remove();
      k._pebsAkGrund = null;
      if (grund && beschriftet) {
        const g = document.createElement("span");
        g.className = "pebs-ak-grund";
        g.setAttribute("role", "alert");
        g.textContent = grund;
        if (k.parentElement) k.parentElement.appendChild(g); // unter die Knopfreihe, nicht zwischen die Knöpfe
        else k.insertAdjacentElement("afterend", g);
        k._pebsAkGrund = g;
      }
    }

    zuruecksetzen(k) {
      const a = k._pebsAk;
      k._pebsAkGrund?.remove();
      k.innerHTML = a.html;
      k.classList.remove("pebs-ak-laeuft", "pebs-ak-ok", "pebs-ak-fehler", "pebs-ak-rund");
      k.removeAttribute("aria-busy");
      k.style.removeProperty("--pebs-ak-phase");
      if (a.titel === null) k.removeAttribute("title");
      else k.setAttribute("title", a.titel);
      if (a.aria === null) k.removeAttribute("aria-label");
      else k.setAttribute("aria-label", a.aria);
      delete k._pebsAk;
      delete k._pebsAkGrund;
      this.geaendert.delete(k);
    }
  }
  PebsAktualisieren.gebunden = new WeakMap();
  PebsAktualisieren.TEXTE = { laeuft: "Wird aktualisiert …", ok: "Aktualisiert", fehler: "Nicht aktualisiert" };
  PebsAktualisieren.STIL = `
    [data-pebs-ak] { transition:transform .12s ease, background-color .25s ease, border-color .25s ease, color .25s ease; }
    [data-pebs-ak]:active { transform:scale(.94); }
    [data-pebs-ak] ha-icon { display:inline-flex; transition:transform .45s ease; }
    @media (hover: hover) {
      [data-pebs-ak]:not(.pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler, :disabled):hover ha-icon { transform:rotate(180deg); }
    }
    .pebs-ak-laeuft, .pebs-ak-ok, .pebs-ak-fehler { position:relative; overflow:hidden; opacity:1 !important; }
    .pebs-ak-laeuft { pointer-events:none; cursor:progress; }
    .pebs-ak-laeuft .pebs-ak-ikon { animation:pebs-ak-drehen 1s linear infinite; animation-delay:var(--pebs-ak-phase, 0ms); }
    .pebs-ak-laeuft:not(.pebs-ak-rund)::after {
      content:""; position:absolute; inset:0; border-radius:inherit; pointer-events:none;
      background:linear-gradient(105deg, transparent 30%, rgba(255,255,255,.5) 50%, transparent 70%) no-repeat;
      background:linear-gradient(105deg, transparent 30%, color-mix(in srgb, currentColor 40%, transparent) 50%, transparent 70%) no-repeat;
      background-size:250% 100%; animation:pebs-ak-streifen 1.4s ease-in-out infinite;
    }
    .pebs-ak-laeuft.pebs-ak-rund { color:var(--primary-color, #03a9f4) !important; animation:pebs-ak-puls 1.2s ease-out infinite; }
    .pebs-ak-ok { background:var(--success-color, #43a047) !important; border-color:var(--success-color, #43a047) !important; color:#fff !important; }
    .pebs-ak-fehler { background:var(--error-color, #db4437) !important; border-color:var(--error-color, #db4437) !important; color:#fff !important;
      animation:pebs-ak-wackeln .45s ease-in-out; }
    .pebs-ak-ok .pebs-ak-ikon { animation:pebs-ak-hupf .5s cubic-bezier(.3, 1.6, .5, 1) both; }
    .pebs-ak-grund { display:block; flex-basis:100%; margin-top:4px; color:var(--error-color, #db4437); font-size:.8rem; line-height:1.3; }
    @keyframes pebs-ak-drehen { to { transform:rotate(360deg); } }
    @keyframes pebs-ak-streifen { from { background-position:130% 0; } to { background-position:-30% 0; } }
    @keyframes pebs-ak-puls {
      from { box-shadow:0 0 0 0 rgba(3, 169, 244, .45); box-shadow:0 0 0 0 color-mix(in srgb, var(--primary-color, #03a9f4) 45%, transparent); }
      to { box-shadow:0 0 0 10px rgba(3, 169, 244, 0); box-shadow:0 0 0 10px color-mix(in srgb, var(--primary-color, #03a9f4) 0%, transparent); }
    }
    @keyframes pebs-ak-hupf { from { transform:scale(.2) rotate(-120deg); opacity:0; } to { transform:none; opacity:1; } }
    @keyframes pebs-ak-wackeln { 20%, 60% { transform:translateX(-3px); } 40%, 80% { transform:translateX(3px); } }
    @media (prefers-reduced-motion: reduce) {
      .pebs-ak-laeuft .pebs-ak-ikon { animation-duration:2.5s; }
      .pebs-ak-laeuft::after, .pebs-ak-laeuft.pebs-ak-rund, .pebs-ak-ok .pebs-ak-ikon, .pebs-ak-fehler { animation:none; }
    }
  `;

  // ------------------------------------------------------------------ Zeile „Zuletzt aktualisiert“ (gleich in allen peBs-Karten)
  // Steht neben jedem Aktualisieren-Knopf: immer mit Datum und Uhrzeit, z. B. „Zuletzt aktualisiert: 27.12.2026, 17:13 Uhr“.
  // zeit: ISO-Text, Millisekunden oder leer (dann „noch nie“). Reiner Text ohne HTML.
  const pebsStand = (zeit) => {
    const d = new Date(typeof zeit === "string" ? zeit.trim().replace(/^(\d{4}-\d{2}-\d{2}) (?=\d)/, "$1T") : zeit || NaN);
    if (Number.isNaN(d.getTime())) return "Zuletzt aktualisiert: noch nie";
    const z = (n) => String(n).padStart(2, "0");
    return `Zuletzt aktualisiert: ${z(d.getDate())}.${z(d.getMonth() + 1)}.${d.getFullYear()}, ${z(d.getHours())}:${z(d.getMinutes())} Uhr`;
  };
  // ------------------------------------------------------------------ Ende „Animierter Aktualisieren-Knopf“

  // ------------------------------------------------------------------ Suchfeld bleibt beim Tippen stehen
  // Mit innerHTML verlor ein Suchfeld nach jedem Buchstaben den Cursor (die Tastatur schloss sich). Deshalb:
  // einsetzen() lässt das Suchfeld, in das gerade getippt wird, samt seinen Vorfahren stehen und ersetzt nur alles daneben
  // (passt der Aufbau nicht, wie bisher alles). setzen() wählt ein neu gezeichnetes Feld wieder aus – notfalls einen
  // Schritt später, denn die neue ha-card zeigt ihren Inhalt erst, wenn Lit gezeichnet hat; vorher wirkt focus() nicht.
  class PebsFeld {
    static einsetzen(w, html, sel) {
      const feld = sel ? w.activeElement : null;
      let vorlage = null;
      let neu = null;
      if (feld?.localName === "input" && feld.type === "search" && feld.matches(sel)) {
        vorlage = document.createElement("template");
        vorlage.innerHTML = html;
        neu = vorlage.content.querySelector(sel);
      }
      const kette = (el, wurzel) => { const k = []; for (let n = el; n && n !== wurzel; n = n.parentNode) k.unshift(n); return k; };
      const alt = neu ? kette(feld, w) : [];
      const ziel = neu ? kette(neu, vorlage.content) : [];
      if (!alt.length || alt.length !== ziel.length || alt.some((n, i) => n.localName !== ziel[i].localName)) {
        w.innerHTML = html;
        return;
      }
      let eltern = w;
      let neueEltern = vorlage.content;
      alt.forEach((bleibt, i) => {
        const ersatz = ziel[i];
        for (const n of [...eltern.childNodes]) if (n !== bleibt) n.remove();
        const kinder = [...neueEltern.childNodes];
        const stelle = kinder.indexOf(ersatz);
        for (const n of kinder.slice(0, stelle)) eltern.insertBefore(n, bleibt);
        for (const n of kinder.slice(stelle + 1)) eltern.appendChild(n);
        // Merkmale übernehmen; das Feld selbst bleibt, wie es ist, und eigene Elemente wie ha-card behalten ihre
        if (bleibt !== feld) {
          if (!bleibt.localName.includes("-")) for (const a of [...bleibt.attributes]) if (!ersatz.hasAttribute(a.name)) bleibt.removeAttribute(a.name);
          for (const a of [...ersatz.attributes]) if (bleibt.getAttribute(a.name) !== a.value) bleibt.setAttribute(a.name, a.value);
        }
        eltern = bleibt;
        neueEltern = ersatz;
      });
    }

    static setzen(w, el, a = null, b = a) {
      if (!el || w.activeElement === el) return;
      const versuch = () => {
        el.focus({ preventScroll: true });
        if (w.activeElement !== el) return false;
        try { if (a !== null && a !== undefined) el.setSelectionRange(a, b); } catch (_e) { /* nicht jedes Feld */ }
        return true;
      };
      if (versuch()) return;
      Promise.resolve(w.querySelector("ha-card")?.updateComplete).then(() => {
        if (el.isConnected && !w.activeElement) versuch();
      });
    }
  }

  // ------------------------------------------------------------------ Auswahllisten von A bis Z (gleich in allen peBs-Karten)
  // Regel des Nutzers (30.12.2026): Auswahllisten sind alphabetisch von A bis Z sortiert – deutsch, Groß/klein egal, Umlaute
  // beim Grundbuchstaben, Zahlen nach ihrem Wert. Sortiert werden alle <datalist> (Vorschläge beim Tippen) und jedes
  // <select> mit dem Attribut data-pebs-az. Oben bleiben Einträge mit leerem Wert („alle“, „automatisch“, „bitte wählen“),
  // unten Einträge zum Neuanlegen (Wert beginnt mit „+“ oder „__“, oder ist „-“). Die Auswahl bleibt erhalten. Kein
  // data-pebs-az bekommen Listen mit eigener Reihenfolge: Zeiträume, Jahre, Sortierung, Zustand, Einheiten, Stufen.
  // Eine <datalist> mit eigener Reihenfolge bekommt data-pebs-az="aus".
  // Einbinden: PebsAz.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsAz {
    static vergleich(a, b) {
      return String(a ?? "").localeCompare(String(b ?? ""), "de", { sensitivity: "base", numeric: true });
    }

    static ordnen(wurzel) {
      for (const liste of wurzel.querySelectorAll("select[data-pebs-az], datalist")) {
        if (liste.getAttribute("data-pebs-az") === "aus") continue;
        const wahl = liste.tagName === "SELECT";
        const vorher = wahl ? liste.value : null;
        let bewegt = false;
        for (const eltern of [liste, ...liste.querySelectorAll("optgroup")]) {
          const alt = [...eltern.children].filter((o) => o.tagName === "OPTION");
          if (alt.length < 2) continue;
          const neu = alt.map((o, i) => {
            const wert = o.hasAttribute("value") ? o.getAttribute("value") : o.textContent.trim();
            const rang = !wahl ? 1 : wert === "" ? 0 : /^(\+|__)|^-$/.test(wert) ? 2 : 1;
            return { o, i, rang, text: (wahl ? o.textContent : wert || o.textContent).trim() };
          }).sort((a, b) => a.rang - b.rang || (a.rang === 1 ? PebsAz.vergleich(a.text, b.text) : 0) || a.i - b.i).map((x) => x.o);
          if (neu.every((o, i) => o === alt[i])) continue;
          const platz = alt.map((o) => { const p = document.createComment(""); eltern.replaceChild(p, o); return p; });
          platz.forEach((p, i) => eltern.replaceChild(neu[i], p));
          bewegt = true;
        }
        if (bewegt && wahl && liste.value !== vorher) liste.value = vorher;
      }
    }

    static anbinden(wurzel) {
      if (!wurzel || PebsAz.gebunden.has(wurzel) || typeof MutationObserver === "undefined") return;
      PebsAz.gebunden.add(wurzel);
      const beobachter = new MutationObserver(() => lauf());
      const lauf = () => {
        beobachter.disconnect(); // das eigene Umsortieren nicht wieder beobachten
        try { PebsAz.ordnen(wurzel); } catch (_e) { /* eine Liste, die sich nicht sortieren lässt, bleibt, wie sie ist */ }
        beobachter.observe(wurzel, { childList: true, subtree: true });
      };
      lauf();
    }
  }
  PebsAz.gebunden = new WeakSet();
  // ------------------------------------------------------------------ Ende „Auswahllisten von A bis Z“

  // ─── Auswahl als helles Feld mit Liste (gemeinsamer Baustein „PebsAuswahl“, Fassung 2 vom 1.1.2027) ───────────────────────────
  // Wunsch des Nutzers (1.1.2027): Auswahlfelder sollen überall aussehen wie „Gerätekategorie“ in peBs Geräteverwaltung –
  // helles Feld mit dem jetzigen Wert und Pfeil, antippen klappt darunter die Liste auf (ab 9 Einträgen mit Suchfeld).
  // Gleich in allen peBs-Karten; Änderungen in allen Karten mitziehen.
  // Einbinden: PebsAuswahl.anbinden(shadowRoot, "select.st-wahl") – das <select> bleibt im HTML der Karte (und in den
  // Tests) unverändert; der Baustein blendet es aus, setzt beim Antippen einer Zeile seinen Wert und löst „change“ aus,
  // die Karte merkt also nichts. Nach dem Neuzeichnen der Karte wird eine offene Liste wieder geöffnet.
  // Fassung 2: (a) auch für <input list="…"> (Feld mit Vorschlägen): die Vorschläge stehen als Liste da, ein neuer Text
  // wird über das Suchfeld angelegt („… neu anlegen“), der Baustein setzt den Wert und löst „input“ und „change“ aus
  // (data-pebs-aw-neu="aus": nur Vorhandenes). (b) <select data-pebs-aw-neu>: Neues über das Suchfeld – der Baustein hängt
  // eine <option> mit dem Text an und wählt sie; der Wert des Attributs nennt eine Option, die dann nicht gezeigt wird
  // (z. B. „Neuer Grund …“). (c) Felder ohne st-wahl füllen die Zeile (pebs-aw-feld); data-pebs-aw-schmal: nur so breit
  // wie der Text.
  class PebsAuswahl {
    static anbinden(wurzel, auswahl = "select[data-pebs-auswahl]") {
      if (!wurzel || typeof wurzel.querySelectorAll !== "function" || typeof document === "undefined") return null;
      if (!wurzel.__pebsAuswahl) wurzel.__pebsAuswahl = new PebsAuswahl(wurzel, auswahl);
      return wurzel.__pebsAuswahl;
    }

    constructor(wurzel, auswahl) {
      this.wurzel = wurzel;
      this.auswahl = auswahl;
      this.offen = null; // { key, text, rollen }
      this.geplant = false;
      const an = (art, f) => { if (typeof wurzel.addEventListener === "function") wurzel.addEventListener(art, f, true); };
      an("click", (e) => this.klick(e));
      an("input", (e) => this.tippen(e));
      an("keydown", (e) => this.taste(e));
      if (typeof MutationObserver === "function") new MutationObserver(() => this.planen()).observe(wurzel, { childList: true, subtree: true });
      this.planen();
    }

    planen() {
      if (this.geplant) return;
      this.geplant = true;
      Promise.resolve().then(() => { this.geplant = false; try { this.pruefen(); } catch (e) { /* die Karte bleibt bedienbar */ } });
    }

    stil() {
      const w = this.wurzel;
      if (w.querySelector && w.querySelector("style[data-pebs-auswahl]")) return;
      const s = document.createElement("style");
      s.setAttribute("data-pebs-auswahl", "");
      s.textContent = PebsAuswahl.CSS;
      w.appendChild(s);
    }

    schluessel(sel, nr) {
      const teile = [...sel.attributes].filter((a) => a.name.startsWith("data-") && !["data-vorher", "data-spaeter", "data-pebs-aw", "data-pebs-x"].includes(a.name)).map((a) => `${a.name}=${a.value}`);
      return `${teile.join("|") || sel.name || sel.className.replace(/\s*pebs-aw-quelle/, "").replace(/\bst-(?!wahl)\S+/g, "").trim()}#${nr}`;
    }

    istFeld(sel) { return sel.tagName === "INPUT"; }

    // Einträge der Quelle: [{ gruppe }] und [{ wert, text, an, aus }]
    eintraege(sel) {
      if (this.istFeld(sel)) {
        const id = sel.getAttribute("list");
        const dl = id ? [...this.wurzel.querySelectorAll("datalist")].find((d) => d.id === id) : null;
        const werte = dl ? [...dl.querySelectorAll("option")].map((o) => o.value).filter(Boolean) : [];
        if (sel.value && !werte.some((w) => w.toLowerCase() === sel.value.toLowerCase())) werte.push(sel.value);
        const leer = sel.value && !sel.required ? [{ wert: "", text: (sel.getAttribute("placeholder") || "").trim() || "– kein Eintrag –", an: false }] : [];
        return [...leer, ...[...new Set(werte)].map((w) => ({ wert: w, text: w, an: w === sel.value }))];
      }
      const weg = sel.hasAttribute("data-pebs-aw-neu") ? sel.getAttribute("data-pebs-aw-neu") : null;
      const aus = [];
      const eine = (o) => { if (!o.hidden && !(weg && o.value === weg)) aus.push({ wert: o.value, text: o.textContent, an: o.selected, aus: o.disabled }); };
      for (const kind of sel.children) {
        if (kind.tagName === "OPTGROUP") { aus.push({ gruppe: kind.label }); [...kind.children].forEach(eine); } else if (kind.tagName === "OPTION") eine(kind);
      }
      return aus;
    }

    neuErlaubt(sel) { return this.istFeld(sel) ? sel.getAttribute("data-pebs-aw-neu") !== "aus" && !sel.readOnly : sel.hasAttribute("data-pebs-aw-neu"); }

    text(sel) {
      if (this.istFeld(sel)) return sel.value;
      const o = sel.options && sel.options[sel.selectedIndex];
      return o ? o.textContent : "";
    }

    pruefen() {
      const w = this.wurzel;
      const alle = [...w.querySelectorAll(this.auswahl)];
      if (!alle.length) { this.offen = null; return; }
      this.stil();
      const zahl = new Map();
      for (const sel of alle) {
        const roh = this.schluessel(sel, 0);
        const nr = zahl.get(roh) || 0;
        zahl.set(roh, nr + 1);
        const key = this.schluessel(sel, nr);
        let k = sel.nextElementSibling;
        if (!k || !k.classList || !k.classList.contains("pebs-aw-knopf")) {
          k = document.createElement("button");
          k.type = "button";
          k.innerHTML = `<span></span><ha-icon icon="mdi:chevron-down"></ha-icon>`;
          sel.classList.add("pebs-aw-quelle");
          sel.after(k);
        }
        const feld = !sel.classList.contains("st-wahl");
        const klassen = `pebs-aw-knopf ${feld ? (sel.hasAttribute("data-pebs-aw-schmal") ? "pebs-aw-schmal" : "pebs-aw-feld") : ""} ${[...sel.classList].filter((c) => /^st-/.test(c) && c !== "st-wahl").join(" ")}`.replace(/\s+/g, " ").trim();
        if (k.className !== klassen) k.className = klassen;
        if (k.dataset.pebsAw !== key) k.dataset.pebsAw = key;
        if (sel.dataset.pebsAw !== key) sel.dataset.pebsAw = key;
        const t = this.text(sel);
        const zeigen = t || (this.istFeld(sel) ? (sel.getAttribute("placeholder") || "").trim() || "Auswählen …" : "");
        if (k.firstElementChild.textContent !== zeigen) k.firstElementChild.textContent = zeigen;
        if (k.firstElementChild.classList.contains("pebs-aw-leer") !== !t) k.firstElementChild.classList.toggle("pebs-aw-leer", !t);
        const titel = sel.getAttribute("aria-label") || sel.title || "Auswahl";
        if (k.title !== (sel.title || "")) k.title = sel.title || "";
        if (k.getAttribute("aria-label") !== `${titel}: ${t}`) k.setAttribute("aria-label", `${titel}: ${t}`);
        if (k.disabled !== !!sel.disabled) k.disabled = !!sel.disabled;
        const auf = !!this.offen && this.offen.key === key;
        if (k.getAttribute("aria-expanded") !== String(auf)) {
          k.setAttribute("aria-expanded", String(auf));
          k.lastElementChild.setAttribute("icon", `mdi:chevron-${auf ? "up" : "down"}`);
        }
        const box = k.nextElementSibling && k.nextElementSibling.classList && k.nextElementSibling.classList.contains("pebs-aw-box") ? k.nextElementSibling : null;
        if (auf && !box) this.kasten(sel, k);
        if (!auf && box) box.remove();
      }
      if (this.offen && !alle.some((s) => s.dataset.pebsAw === this.offen.key)) this.offen = null;
    }

    zeilen(sel, text) {
      const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
      const klein = String(text || "").trim().toLowerCase();
      const alle = this.eintraege(sel);
      let html = "";
      let kopf = "";
      for (const o of alle) {
        if (o.gruppe !== undefined) { kopf = `<div class="pebs-aw-gruppe">${esc(o.gruppe)}</div>`; continue; }
        if (klein && !o.text.toLowerCase().includes(klein)) continue;
        html += `${kopf}<button type="button" class="pebs-aw-zeile${o.an ? " an" : ""}" data-wert="${esc(o.wert)}"${o.aus ? " disabled" : ""}>${esc(o.text)}</button>`;
        kopf = "";
      }
      const neu = String(text || "").trim().replace(/\s+/g, " ");
      if (neu && this.neuErlaubt(sel) && !alle.some((o) => o.gruppe === undefined && o.wert !== "" && o.text.trim().toLowerCase() === klein)) html += `<button type="button" class="pebs-aw-zeile pebs-aw-neu" data-wert="${esc(neu)}" data-neu="1">„${esc(neu)}“ neu anlegen</button>`;
      if (!html && this.istFeld(sel) && !klein) return `<div class="pebs-aw-gruppe">noch nichts vorhanden – oben eintippen</div>`;
      return html || `<div class="pebs-aw-gruppe">nichts gefunden</div>`;
    }

    kasten(sel, k) {
      const o = this.offen;
      const box = document.createElement("div");
      box.className = "pebs-aw-box";
      box.dataset.pebsAwBox = o.key;
      const neu = this.neuErlaubt(sel);
      const viele = neu || this.eintraege(sel).length > 8;
      box.innerHTML = `${viele ? `<input type="search" class="pebs-aw-suche" maxlength="${Number(sel.getAttribute("maxlength")) || 80}" placeholder="${neu ? "Suchen oder neu …" : "Suchen …"}" aria-label="${neu ? "In der Liste suchen oder neu eingeben" : "In der Liste suchen"}" autocomplete="off">` : ""}<div class="pebs-aw-liste"></div>`;
      const liste = box.lastElementChild;
      if (viele) box.firstElementChild.value = o.text || "";
      liste.innerHTML = this.zeilen(sel, o.text);
      k.after(box);
      if (o.rollen) liste.scrollTop = o.rollen;
      liste.addEventListener("scroll", () => { if (this.offen) this.offen.rollen = liste.scrollTop; }, { passive: true });
      if (o.fokus && viele) { try { box.firstElementChild.focus({ preventScroll: true }); } catch (e) { /* ohne Fokus weiter */ } }
    }

    quelle(el) {
      const key = el && el.dataset && (el.dataset.pebsAw || (el.closest(".pebs-aw-box") || {}).dataset?.pebsAwBox);
      return key ? [...this.wurzel.querySelectorAll(this.auswahl)].find((s) => s.dataset.pebsAw === key) : null;
    }

    ziel(e) {
      const weg = typeof e.composedPath === "function" ? e.composedPath() : [e.target];
      for (const el of weg) {
        if (el === this.wurzel) break;
        if (el && el.classList && (el.classList.contains("pebs-aw-knopf") || el.classList.contains("pebs-aw-zeile") || el.classList.contains("pebs-aw-box"))) return el;
      }
      return null;
    }

    klick(e) {
      const el = this.ziel(e);
      if (!el) return;
      e.stopPropagation();
      if (el.classList.contains("pebs-aw-box")) return; // Suchfeld und Zwischenraum: nichts weiter
      e.preventDefault();
      if (el.classList.contains("pebs-aw-knopf")) {
        if (el.disabled) return;
        const key = el.dataset.pebsAw;
        this.offen = this.offen && this.offen.key === key ? null : { key, text: "", rollen: 0 };
        this.pruefen();
        const box = this.offen && el.nextElementSibling;
        if (box && typeof PebsPosition !== "undefined" && typeof PebsPosition.zeigen === "function") { try { PebsPosition.zeigen(box, { ganz: true }); } catch (x) { /* bleibt, wo es ist */ } }
        return;
      }
      const sel = this.quelle(el);
      if (!sel || el.disabled) return;
      this.waehlen(sel, el.dataset.wert);
    }

    waehlen(sel, wert) {
      const anders = sel.value !== wert;
      this.offen = null;
      if (!this.istFeld(sel) && ![...sel.options].some((o) => o.value === wert)) { // neu angelegt
        const o = document.createElement("option");
        o.value = wert;
        o.textContent = wert;
        o.setAttribute("data-pebs-aw-eigen", ""); // die Karte erkennt daran: eben neu angelegt
        sel.appendChild(o);
      }
      sel.value = wert;
      this.pruefen();
      if (anders && this.istFeld(sel)) sel.dispatchEvent(new Event("input", { bubbles: true }));
      if (anders) sel.dispatchEvent(new Event("change", { bubbles: true }));
      this.planen();
    }

    tippen(e) {
      const feld = e.target && e.target.classList && e.target.classList.contains("pebs-aw-suche") ? e.target : (typeof e.composedPath === "function" ? e.composedPath()[0] : null);
      if (!feld || !feld.classList || !feld.classList.contains("pebs-aw-suche") || !this.offen) return;
      e.stopPropagation();
      const sel = this.quelle(feld);
      if (!sel) return;
      this.offen.text = feld.value;
      this.offen.fokus = true;
      this.offen.rollen = 0;
      feld.nextElementSibling.innerHTML = this.zeilen(sel, feld.value);
    }

    taste(e) {
      const feld = typeof e.composedPath === "function" ? e.composedPath()[0] : e.target;
      if (!feld || !feld.classList || !feld.classList.contains("pebs-aw-suche") || !this.offen) return;
      if (e.key === "Escape") { e.stopPropagation(); this.offen = null; this.pruefen(); return; }
      if (e.key !== "Enter") return;
      e.preventDefault();
      e.stopPropagation();
      const z = feld.nextElementSibling.querySelectorAll("button.pebs-aw-zeile:not([disabled])");
      const sel = this.quelle(feld);
      if (z.length === 1 && sel) this.waehlen(sel, z[0].dataset.wert);
    }
  }
  PebsAuswahl.CSS = `
    select.pebs-aw-quelle, input.pebs-aw-quelle { display:none !important; }
    button.pebs-aw-knopf.pebs-aw-feld { display:flex; width:100%; justify-content:space-between; min-height:36px; font-size:inherit; }
    button.pebs-aw-knopf.pebs-aw-schmal { font-size:inherit; min-height:36px; }
    button.pebs-aw-knopf > span.pebs-aw-leer { color:var(--secondary-text-color, #727272); }
    button.pebs-aw-zeile.pebs-aw-neu { color:var(--primary-color, #257de0); font-weight:600; }
    button.pebs-aw-knopf { display:inline-flex; align-items:center; gap:6px; max-width:100%; min-height:30px; box-sizing:border-box; margin:0; font:inherit; font-size:.86rem; line-height:1.2; font-weight:400; text-align:left; padding:5px 8px 5px 10px; border-radius:10px; border:1px solid var(--divider-color, rgba(127,127,127,.35)); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); cursor:pointer; }
    button.pebs-aw-knopf > span { min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    button.pebs-aw-knopf ha-icon { --mdc-icon-size:18px; flex:none; color:var(--secondary-text-color, #727272); }
    button.pebs-aw-knopf[disabled] { opacity:.55; cursor:default; }
    button.pebs-aw-knopf:focus-visible, button.pebs-aw-zeile:focus-visible { outline:2px solid var(--primary-color, #257de0); outline-offset:1px; }
    button.pebs-aw-knopf.st-zu_pruefen > span { color: color-mix(in srgb, var(--warning-color, #ffa600) 70%, var(--primary-text-color, #212121)); font-weight:600; }
    button.pebs-aw-knopf.st-zu_klaeren > span { color: color-mix(in srgb, #e65100 75%, var(--primary-text-color, #212121)); font-weight:600; }
    button.pebs-aw-knopf.st-wartet > span, button.pebs-aw-knopf.st-spaeter > span { color: var(--primary-color, #257de0); font-weight:600; }
    button.pebs-aw-knopf.st-erledigt > span { color: var(--success-color, #43a047); }
    .pebs-aw-box { flex:1 1 100%; width:100%; box-sizing:border-box; border:1px solid var(--divider-color, rgba(127,127,127,.35)); border-radius:12px; padding:8px 10px; margin:6px 0; background:var(--secondary-background-color, rgba(127,127,127,.04)); color:var(--primary-text-color, #212121); font-size:.86rem; font-weight:400; font-style:normal; text-align:left; white-space:normal; cursor:default; }
    input.pebs-aw-suche { display:block; width:100%; box-sizing:border-box; font:inherit; font-size:.88rem; padding:7px 9px; margin:0 0 6px; border-radius:10px; border:1px solid var(--divider-color, rgba(127,127,127,.35)); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-aw-liste { max-height:min(70vh, 560px); overflow-y:auto; overscroll-behavior:contain; }
    button.pebs-aw-zeile { display:block; width:100%; box-sizing:border-box; margin:0; text-align:left; font:inherit; color:inherit; background:none; border:0; border-top:1px solid var(--divider-color, rgba(127,127,127,.35)); border-radius:0; padding:9px 8px; cursor:pointer; overflow-wrap:anywhere; }
    button.pebs-aw-zeile:first-child, .pebs-aw-gruppe + button.pebs-aw-zeile { border-top:0; }
    button.pebs-aw-zeile.an { background:rgba(37,125,224,.12); }
    button.pebs-aw-zeile:hover { background:rgba(127,127,127,.12); }
    button.pebs-aw-zeile[disabled] { opacity:.5; cursor:default; }
    .pebs-aw-gruppe { font-size:.72rem; letter-spacing:.04em; text-transform:uppercase; color:var(--secondary-text-color, #727272); padding:8px 8px 3px; }
  `;

  // ------------------------------------------------------------------ ✕ zum Leeren (gleich in allen peBs-Karten)
  // Jedes Eingabe- und Suchfeld (Text, Zahl, Suche, E-Mail, Telefon, Passwort, mehrzeilig) zeigt rechts ein ✕, sobald etwas
  // drinsteht: in Suchfeldern immer, in den anderen Feldern, solange man darin schreibt (am Rechner auch beim Darüberfahren).
  // Ein Tipp aufs ✕ leert das Feld und meldet das der Karte wie getippt: „input“ sofort, „change“ beim Verlassen des Felds –
  // oder sofort, wenn das Feld nicht ausgewählt war. Ein Suchfeld, das nicht ausgewählt war, wird dabei nicht ausgewählt
  // (am Handy geht keine Tastatur auf). Strg+Z direkt danach holt den Text zurück. Am Aufbau der Karte ändert sich nichts:
  // Das ✕ ist ein Hintergrundbild im Feld, ein Tipp in seinen Bereich wird abgefangen. Ohne ✕ bleiben Datum und Uhrzeit,
  // schreibgeschützte Felder und Felder mit data-pebs-x="aus" (z. B. mit eigenem Knopf zum Leeren).
  // Einbinden: PebsLeeren.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsLeeren {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let l = PebsLeeren.gebunden.get(wurzel);
      if (!l) {
        l = new PebsLeeren(wurzel);
        PebsLeeren.gebunden.set(wurzel, l);
      }
      return l;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      this.treffer = null;
      this.ueber = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsLeeren.stil());
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
      } catch (e) {
        return; // ältere Browser oder Tests ohne echtes DOM: ohne ✕
      }
      if (typeof wurzel.addEventListener !== "function") return;
      this.markieren(wurzel);
      if (typeof MutationObserver !== "undefined") {
        new MutationObserver((liste) => {
          for (const m of liste) for (const n of m.addedNodes) if (n.nodeType === 1) this.markieren(n);
        }).observe(wurzel, { childList: true, subtree: true });
      }
      const an = (art, f) => wurzel.addEventListener(art, f, true);
      an("pointerdown", (e) => this.runter(e));
      an("mousedown", (e) => {
        // Ohne frisches pointerdown hier prüfen: Am Handy schluckt der Griff zum Vergrößern niedriger Textfelder (unten rechts,
        // für Finger größer) die Berührung, nur mousedown und click kommen an (seit 28.12.2026).
        const t = this.treffer;
        if (!t || t.el !== e.target || Date.now() - t.zeit > 2500) this.runter(e);
        if (this.treffer && this.treffer.el === e.target) e.preventDefault(); // Fokus und Einfügemarke bleiben, wo sie sind
      });
      an("click", (e) => this.klick(e));
      an("pointerover", (e) => {
        if (e.pointerType === "mouse") this.breite(e.target);
      });
      an("pointermove", (e) => this.zeiger(e));
      an("pointerout", (e) => {
        if (e.target === this.ueber) this.zeiger(null);
      });
      an("focusin", (e) => this.breite(e.target));
      an("focusout", (e) => this.verlassen(e.target));
      an("input", (e) => {
        if (e.isTrusted && e.target) delete e.target._pebsLeerAlt; // danach selbst getippt: Strg+Z wie gewohnt
        if (e.target && e.target.localName === "textarea") this.breite(e.target); // Rollbalken kann dazukommen
      });
      an("change", (e) => {
        if (e.target) delete e.target._pebsLeerOffen;
      });
      an("keydown", (e) => this.taste(e));
    }

    static feld(el) {
      if (!el || el.nodeType !== 1) return false;
      if (el.localName === "textarea") return true;
      return el.localName === "input" && PebsLeeren.TYPEN.includes(el.type);
    }

    static suche(el) {
      if (el.type === "search" || el.getAttribute("role") === "searchbox") return true;
      const d = el.dataset ? Object.values(el.dataset) : [];
      const text = [el.name, el.getAttribute("class"), el.getAttribute("aria-label"), el.getAttribute("placeholder"), ...d].join(" ");
      return /such|search|filter/i.test(text);
    }

    // Felder kennzeichnen; ohne Platzhalter bekommen sie einen leeren, damit :placeholder-shown „leer“ anzeigt
    markieren(knoten) {
      const liste = PebsLeeren.feld(knoten) ? [knoten] : knoten.querySelectorAll ? knoten.querySelectorAll("input, textarea") : [];
      for (const el of liste) {
        if (!PebsLeeren.feld(el) || el.hasAttribute("data-pebs-x")) continue;
        const suche = PebsLeeren.suche(el);
        el.setAttribute("data-pebs-x", suche ? "suche" : "");
        if (!(el.getAttribute("placeholder") || "").trim()) el.setAttribute("placeholder", " ");
        if (suche && el.isConnected) this.breite(el);
      }
    }

    aktiv(el) {
      const a = el && el.getAttribute("data-pebs-x");
      return a !== null && a !== undefined && a !== "aus";
    }

    // Schmale Felder bekommen ein kleineres ✕; in mehrzeiligen Feldern rückt es links neben den Rollbalken
    breite(el) {
      if (!PebsLeeren.feld(el) || !this.aktiv(el)) return;
      if (el.localName === "textarea") {
        const st = getComputedStyle(el);
        const rb = el.offsetWidth - el.clientWidth - (parseFloat(st.borderLeftWidth) || 0) - (parseFloat(st.borderRightWidth) || 0);
        const neu = rb > 0 ? `${rb}px` : "";
        if (el.style.getPropertyValue("--pebs-x-rb") !== neu) {
          if (neu) el.style.setProperty("--pebs-x-rb", neu);
          else el.style.removeProperty("--pebs-x-rb");
        }
        return;
      }
      const w = el.offsetWidth;
      if (w) el.toggleAttribute("data-pebs-x-eng", w < 110);
    }

    leer(el) {
      try {
        return el.matches(":placeholder-shown");
      } catch (e) {
        return !el.value;
      }
    }

    // Ist das ✕ gerade zu sehen?
    sichtbar(el, e) {
      if (!this.aktiv(el) || el.readOnly || el.disabled || this.leer(el)) return false;
      if (el.getAttribute("data-pebs-x") === "suche" || this.wurzel.activeElement === el) return true;
      if (!e || e.pointerType !== "mouse") return false;
      try {
        return matchMedia("(any-hover: hover)").matches;
      } catch (x) {
        return true;
      }
    }

    // Liegt der Zeiger auf dem ✕? Rechts im Feld, bei mehrzeiligen Feldern oben rechts
    imX(el, e) {
      const r = el.getBoundingClientRect();
      if (!r.width) return false;
      const st = getComputedStyle(el);
      const rechts = el.localName === "textarea" // mehrzeilig: links vom Rollbalken
        ? r.left + (parseFloat(st.borderLeftWidth) || 0) + el.clientWidth
        : r.right - (parseFloat(st.borderRightWidth) || 0);
      const breite = el.hasAttribute("data-pebs-x-eng") ? 26 : 34;
      if (e.clientX < rechts - breite || e.clientX > rechts + 1) return false;
      if (el.localName === "textarea") return e.clientY <= r.top + (parseFloat(st.borderTopWidth) || 0) + 34;
      return true;
    }

    runter(e) {
      this.treffer = null;
      const el = e.target;
      if (e.button || !PebsLeeren.feld(el) || !this.sichtbar(el, e) || !this.imX(el, e)) return;
      this.treffer = { el, fokus: this.wurzel.activeElement === el, zeit: Date.now() };
    }

    klick(e) {
      const t = this.treffer;
      this.treffer = null;
      if (!t || t.el !== e.target || e.button || Date.now() - t.zeit > 2500 || !this.imX(t.el, e)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      this.leeren(t.el, t.fokus);
    }

    leeren(el, fokus) {
      el._pebsLeerAlt = el.value;
      el.value = "";
      this.melden(el, fokus);
      if (fokus && !el.isConnected) this.wiederfinden(el); // die Karte hat das Feld neu gezeichnet: dort weiterschreiben
    }

    // input sofort; change beim Verlassen des Felds wie beim Tippen – oder sofort, wenn es nicht ausgewählt ist
    melden(el, fokus) {
      let ereignis;
      try {
        ereignis = new InputEvent("input", { bubbles: true, composed: true, inputType: "deleteContentBackward" });
      } catch (x) {
        ereignis = new Event("input", { bubbles: true, composed: true });
      }
      el.dispatchEvent(ereignis);
      if (fokus && el.isConnected && this.wurzel.activeElement === el) el._pebsLeerOffen = true;
      else el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    verlassen(el) {
      if (!el || !el._pebsLeerOffen) return;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("change", { bubbles: true }));
    }

    wiederfinden(alt) {
      const merkmal = (el) => [el.localName, el.type, el.name, el.getAttribute("class"),
        ...[...el.attributes].filter((a) => a.name.startsWith("data-") && !a.name.startsWith("data-pebs-x")).map((a) => `${a.name}=${a.value}`)].join("|");
      const m = merkmal(alt);
      const gleich = [...this.wurzel.querySelectorAll("input, textarea")].filter((el) => merkmal(el) === m);
      if (gleich.length === 1) {
        try {
          gleich[0].focus({ preventScroll: true });
        } catch (x) {
          /* nichts */
        }
      }
    }

    // Strg+Z gleich nach dem Leeren holt den Text zurück
    taste(e) {
      const el = e.target;
      if (!el || el._pebsLeerAlt === undefined || el.value !== "") return;
      if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || String(e.key).toLowerCase() !== "z") return;
      e.preventDefault();
      const alt = el._pebsLeerAlt;
      delete el._pebsLeerAlt;
      el.value = alt;
      const offen = el._pebsLeerOffen;
      delete el._pebsLeerOffen;
      el.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
      if (!offen) el.dispatchEvent(new Event("change", { bubbles: true })); // war das Leeren schon gemeldet, auch das Zurückholen
    }

    // Maus über dem ✕: Hand als Zeiger, ✕ dunkler
    zeiger(e) {
      const el = e && e.pointerType === "mouse" && PebsLeeren.feld(e.target) && this.sichtbar(e.target, e) && this.imX(e.target, e)
        ? e.target : null;
      if (el === this.ueber) return;
      if (this.ueber) this.ueber.removeAttribute("data-pebs-x-ueber");
      this.ueber = el;
      if (el) el.setAttribute("data-pebs-x-ueber", "");
    }

    static stil() {
      const bild = (deckung) => `url("data:image/svg+xml,${encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'><circle cx='12' cy='12' r='10' fill='#7a7a7a' fill-opacity='${deckung}'/>`
        + "<path d='M8.2 8.2l7.6 7.6M15.8 8.2l-7.6 7.6' stroke='#fff' stroke-width='2.2' stroke-linecap='round'/></svg>")}")`;
      const v = '[data-pebs-x]:not([data-pebs-x="aus"]):not(:placeholder-shown):read-write';
      const zu = (z) => [`${v}:is(:focus, [data-pebs-x="suche"])${z}`];
      const ueber = (z) => [`${v}:hover${z}`];
      const regel = (sel, inhalt) => `${sel.join(", ")} { ${inhalt} }`;
      const an = `padding-right:30px !important; background-image:${bild(0.6)} !important; background-repeat:no-repeat !important;
        background-size:18px 18px !important; background-position:right 7px center !important; background-origin:padding-box !important;`;
      const eng = "padding-right:24px !important; background-size:15px 15px !important; background-position:right 5px center !important;";
      const oben = "background-position:right calc(7px + var(--pebs-x-rb, 0px)) top 7px !important;";
      const ohneDreher = "-webkit-appearance:none; appearance:none; margin:0;";
      return `
        ${regel(zu(""), an)}
        ${regel(zu("[data-pebs-x-eng]"), eng)}
        ${regel(zu("").map((s) => `textarea${s}`), oben)}
        ${regel(zu("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
        @media (any-hover: hover) {
          ${regel(ueber(""), an)}
          ${regel(ueber("[data-pebs-x-eng]"), eng)}
          ${regel(ueber("").map((s) => `textarea${s}`), oben)}
          ${regel(ueber("[data-pebs-x-eng]").map((s) => `input[type="number"]${s}::-webkit-inner-spin-button`), ohneDreher)}
          ${v}[data-pebs-x-ueber] { cursor:pointer !important; background-image:${bild(0.9)} !important; }
        }
        textarea[data-pebs-x]:not([data-pebs-x="aus"]):read-write { padding-right:30px !important; }
        input[type="search"][data-pebs-x]:not([data-pebs-x="aus"])::-webkit-search-cancel-button { -webkit-appearance:none; appearance:none; display:none; }
      `;
    }
  }
  PebsLeeren.TYPEN = ["text", "search", "number", "email", "url", "tel", "password"];
  PebsLeeren.gebunden = new WeakMap();
  // ------------------------------------------------------------------ Ende „✕ zum Leeren“

  // ------------------------------------------------------------------ Markieren und kopieren (gleich in allen peBs-Karten)
  // Home Assistant sperrt im Dashboard das Markieren (hui-root: user-select:none). Der Baustein macht Texte und Zahlen der
  // Karte wieder markierbar (am Handy lange drücken, am Rechner ziehen oder doppelklicken); Knöpfe, Reiter und Schalter
  // bleiben ausgenommen. Solange etwas markiert oder ein Zettel offen ist, hält halten() das Neuzeichnen an und holt es
  // danach nach. Der Klick am Ende einer Markierung löst nichts aus. In Diagrammen öffnet ein Tipp auf einen Teil mit
  // data-tip (HTML) oder SVG-<title> einen Zettel mit den Werten: Er bleibt stehen, bis woanders getippt wird, lässt sich
  // markieren und kopiert mit „Kopieren“ alles. zeigen(html|{text}, ereignis, element[, behaelter]) öffnet ihn auch für eigene Tooltips.
  // Optionen: nurIn = nur diese Teile markierbar, tips = eigene Tooltips der Karte (bei offenem Zettel ausgeblendet),
  // aktionen = weitere Teile, die selbst etwas tun (dort kein Zettel), titel = auch der Hinweistext (title) von HTML-Teilen.
  class PebsMarkieren {
    constructor(wurzel, optionen = {}) {
      this.wurzel = wurzel;
      this.opt = optionen;
      this.wartet = new Map(); // aufgeschobenes Neuzeichnen, je Aufruf nur das letzte
      this.zettelEl = null;
      this.tippsBlatt = null;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsMarkieren.stil(optionen));
        const neu = [blatt];
        if (optionen.tips) {
          this.tippsBlatt = new CSSStyleSheet();
          this.tippsBlatt.replaceSync(`${optionen.tips} { visibility:hidden !important; }`);
          this.tippsBlatt.disabled = true;
          neu.push(this.tippsBlatt);
        }
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), ...neu];
      } catch (e) {
        /* ältere Browser: ohne eigenen Stil */
      }
      if (!wurzel || typeof wurzel.addEventListener !== "function") return; // ohne echtes DOM (Tests)
      wurzel.addEventListener("pointerdown", (e) => this._runter(e), true);
      wurzel.addEventListener("click", (e) => this._klickVorher(e), true);
      wurzel.addEventListener("click", (e) => this._klickNachher(e));
      PebsMarkieren.global();
    }

    static stil(o) {
      return `${o.nurIn || ":host"} { -webkit-user-select:text; user-select:text; -webkit-touch-callout:default; }
      ${PebsMarkieren.NICHT_MARKIERBAR} { -webkit-user-select:none; user-select:none; }
      input, textarea, [contenteditable]:not([contenteditable="false"]) { -webkit-user-select:text; user-select:text; }
      .pebs-mk-zettel { position:absolute; z-index:30; box-sizing:border-box; min-width:130px; max-width:min(300px, calc(100% - 8px));
        padding:8px 10px 6px; border-radius:10px; border:1px solid var(--divider-color, #ddd); text-align:left; white-space:normal;
        background:var(--card-background-color, var(--ha-card-background, #fff)); color:var(--primary-text-color, #212121);
        box-shadow:0 4px 14px rgba(0,0,0,.22); font-size:.82rem; line-height:1.4; font-weight:normal; letter-spacing:normal;
        -webkit-user-select:text; user-select:text; pointer-events:auto; cursor:auto; }
      .pebs-mk-inhalt { overflow-wrap:anywhere; }
      .pebs-mk-inhalt.pebs-mk-text { white-space:pre-line; }
      .pebs-mk-leiste { display:flex; justify-content:flex-end; gap:6px; margin-top:6px; }
      .pebs-mk-zettel button { all:unset; display:inline-flex; align-items:center; box-sizing:border-box; padding:3px 10px; min-height:26px;
        border-radius:13px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.78rem; line-height:1.2;
        color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
      .pebs-mk-zettel button:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
      .pebs-mk-zettel button.pebs-mk-zu { color:var(--secondary-text-color, #727272); }`;
    }

    // Markierter Text in dieser Karte?
    markiert() {
      let s = null;
      try {
        s = this.wurzel.getSelection ? this.wurzel.getSelection() : document.getSelection();
      } catch (e) {
        s = null;
      }
      if (!s || s.isCollapsed || !s.rangeCount || !String(s).trim()) return false;
      const drin = (n) => !!n && (n === this.wurzel.host || this.wurzel.contains(n));
      if (drin(s.anchorNode) || drin(s.focusNode)) return true;
      try {
        const r = s.getComposedRanges ? s.getComposedRanges({ shadowRoots: [this.wurzel] })[0] : null;
        return !!r && (drin(r.startContainer) || drin(r.endContainer));
      } catch (e) {
        return false;
      }
    }

    belegt() {
      if (this.zettelEl && !this.zettelEl.isConnected) this.zettelZu(false);
      return !!this.zettelEl || this.markiert();
    }

    // Am Anfang des Neuzeichnens: if (this._mk.halten(() => this._render())) return; – später kommt jeder Aufruf einmal dran
    halten(weiter) {
      if (!this.belegt()) return false;
      const k = String(weiter);
      this.wartet.delete(k);
      this.wartet.set(k, weiter);
      PebsMarkieren.wartende.add(this);
      return true;
    }

    nachholen() {
      if (PebsMarkieren.unten || this.belegt()) return;
      PebsMarkieren.wartende.delete(this);
      const alle = [...this.wartet.values()];
      this.wartet.clear();
      alle.forEach((f) => {
        try {
          f();
        } catch (e) {
          console.error(e);
        }
      });
    }

    // Knopf antippen beendet die Markierung, damit er wirkt; in Text tippen erledigt der Browser selbst
    _runter(e) {
      if (e.button || !this.markiert()) return;
      let weg = !!this.opt.nurIn;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) {
          weg = true;
          break;
        }
        const st = getComputedStyle(el);
        const us = st.userSelect || st.webkitUserSelect;
        if (us && us !== "auto") {
          weg = us === "none";
          break;
        }
      }
      if (weg) {
        try {
          document.getSelection().removeAllRanges();
        } catch (e2) {
          /* nichts */
        }
      }
    }

    // Ende einer Markierung (ziehen, doppelt oder dreifach klicken): nicht auf- und zuklappen oder auswählen
    _klickVorher(e) {
      if (e.button || !this.markiert()) return;
      let zusammenfassung = false;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.matches(PebsMarkieren.STEUERUNG)) return;
        if (el.localName === "summary") zusammenfassung = true;
      }
      e.stopImmediatePropagation();
      e.stopPropagation();
      if (zusammenfassung) e.preventDefault();
    }

    _klickNachher(e) {
      if (e.button || this.markiert()) return;
      let quelle = null;
      for (const el of e.composedPath()) {
        if (el === this.wurzel) break;
        if (!el || el.nodeType !== 1) continue;
        if (el.classList.contains("pebs-mk-zettel") || el.matches(PebsMarkieren.AKTION)) return;
        if (this.opt.aktionen && el.matches(this.opt.aktionen)) return;
        if (!quelle) quelle = PebsMarkieren.quelle(el, this.opt.titel);
      }
      if (!quelle) return;
      // erst nach den Klick-Handlern der Karte: zeichnet sie dabei neu, war es eine Aktion – dann kein Zettel
      const pfad = e.composedPath();
      const ort = { clientX: e.clientX, clientY: e.clientY, composedPath: () => pfad };
      setTimeout(() => {
        if (quelle.el.isConnected && !this.markiert()) {
          this.zeigen(quelle.html != null ? quelle.html : { text: quelle.text }, ort, quelle.el);
        }
      }, 0);
    }

    static quelle(el, mitTitel) {
      const tip = el.getAttribute("data-tip");
      if (tip && tip.trim()) return { el, html: tip };
      if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
        const t = [...el.children].find((k) => k.localName === "title");
        const text = t ? t.textContent.trim() : "";
        if (text) return { el, text };
      }
      const titel = mitTitel ? (el.getAttribute("title") || "").trim() : "";
      return titel ? { el, text: titel } : null;
    }

    // Zettel mit den Werten (html: Text mit HTML der Karte, sonst { text }); behaelter: wohin (auch die Wurzel selbst)
    zeigen(inhaltWert, ereignis, el, behaelter) {
      this.zettelZu(false);
      const pfad = ereignis && ereignis.composedPath ? ereignis.composedPath() : [];
      // Kind ohne eigenes Schatten-DOM (dort würde der Zettel nicht gezeigt), sonst die Wurzel selbst
      const ohne = (x) => x && x.nodeType === 1 && !x.shadowRoot && !/^(style|link|script|template)$/.test(x.localName);
      behaelter = behaelter
        || pfad.find((x) => x && x.localName === "ha-card" && this.wurzel.contains(x))
        || (el && el.closest && el.closest("ha-card"))
        || this.wurzel.querySelector("ha-card")
        || [...this.wurzel.children].find(ohne)
        || this.wurzel;
      const mass = behaelter.host || behaelter; // an der Wurzel selbst: an der Karte messen
      const z = document.createElement("div");
      z.className = "pebs-mk-zettel";
      z.setAttribute("role", "dialog");
      z.setAttribute("aria-label", "Werte");
      z.innerHTML = '<div class="pebs-mk-inhalt"></div><div class="pebs-mk-leiste">'
        + '<button type="button" class="pebs-mk-kopieren">Kopieren</button>'
        + '<button type="button" class="pebs-mk-zu" title="Schließen" aria-label="Schließen">✕</button></div>';
      const inhalt = z.firstElementChild;
      if (typeof inhaltWert === "string") inhalt.innerHTML = inhaltWert;
      else {
        inhalt.textContent = (inhaltWert && inhaltWert.text) || "";
        inhalt.classList.add("pebs-mk-text");
      }
      z.querySelector(".pebs-mk-kopieren").addEventListener("click", async (ev) => {
        ev.stopPropagation();
        const k = ev.currentTarget;
        const ok = await PebsMarkieren.kopieren(inhalt.innerText.trim());
        k.textContent = ok ? "✓ Kopiert" : "✗ Nicht kopiert";
        clearTimeout(k._uhr);
        k._uhr = setTimeout(() => { k.textContent = "Kopieren"; }, 1800);
      });
      z.querySelector(".pebs-mk-zu").addEventListener("click", (ev) => {
        ev.stopPropagation();
        this.zettelZu();
      });
      if (getComputedStyle(mass).position === "static") mass.style.position = "relative";
      behaelter.appendChild(z);
      this.zettelEl = z;
      PebsMarkieren.offen.add(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = false;
      this._legen(z, mass, ereignis, el);
    }

    _legen(z, b, e, el) {
      const er = el && el.getBoundingClientRect ? el.getBoundingClientRect() : b.getBoundingClientRect();
      const x = e && e.clientX ? e.clientX : er.left + er.width / 2;
      const y = e && e.clientY ? e.clientY : er.top + er.height / 2;
      const br = b.getBoundingClientRect();
      const ox = br.left + b.clientLeft;
      const oy = br.top + b.clientTop;
      const zb = z.offsetWidth;
      const zh = z.offsetHeight;
      const bb = b.clientWidth;
      const bh = b.clientHeight;
      const links = Math.max(4, Math.min(x - ox - zb / 2, bb - zb - 4));
      let oben = y - oy + 16;
      if (oben + zh > bh - 4 && y - oy - zh - 16 >= 4) oben = y - oy - zh - 16;
      const st = getComputedStyle(b);
      const schneidet = st.overflowX !== "visible" || st.overflowY !== "visible";
      if (schneidet && (oben + zh > bh - 2 || oben < 2 || zb > bb - 8)) {
        // Karte zu klein und schneidet ab: über allem am Bildschirm festmachen
        z.style.position = "fixed";
        const fl = Math.max(4, Math.min(x - zb / 2, window.innerWidth - zb - 4));
        const fo = y + 16 + zh > window.innerHeight - 4 ? Math.max(4, y - zh - 16) : y + 16;
        z.style.left = `${fl}px`;
        z.style.top = `${fo}px`;
        const ist = z.getBoundingClientRect(); // ein Vorfahr mit transform verschiebt „fixed“ – ausgleichen
        z.style.left = `${2 * fl - ist.left}px`;
        z.style.top = `${2 * fo - ist.top}px`;
        return;
      }
      z.style.left = `${links}px`;
      z.style.top = `${oben}px`;
    }

    zettelZu(nachholen = true) {
      if (this.zettelEl) this.zettelEl.remove();
      this.zettelEl = null;
      PebsMarkieren.offen.delete(this);
      if (this.tippsBlatt) this.tippsBlatt.disabled = true;
      if (nachholen) PebsMarkieren.spaeter();
    }

    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (e) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (e) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    static spaeter(ms = 150) {
      clearTimeout(PebsMarkieren.uhr);
      PebsMarkieren.uhr = setTimeout(() => [...PebsMarkieren.wartende].forEach((m) => m.nachholen()), ms);
    }

    static global() {
      if (PebsMarkieren.bereit || typeof document === "undefined" || typeof document.addEventListener !== "function") return;
      PebsMarkieren.bereit = true;
      document.addEventListener("selectionchange", () => PebsMarkieren.spaeter());
      window.addEventListener("pointerdown", (e) => {
        PebsMarkieren.unten = true;
        const pfad = e.composedPath();
        [...PebsMarkieren.offen].forEach((m) => {
          if (!pfad.includes(m.zettelEl)) m.zettelZu();
        });
        // Tipp außerhalb einer wartenden Karte beendet deren Markierung – wo nichts markierbar ist, hebt der Browser
        // sie sonst nicht auf und die Karte bliebe angehalten
        if (!e.button) {
          [...PebsMarkieren.wartende].forEach((m) => {
            if (!pfad.includes(m.wurzel.host) && m.markiert()) {
              try {
                document.getSelection().removeAllRanges();
              } catch (e2) {
                /* nichts */
              }
            }
          });
        }
      }, true);
      const hoch = () => {
        PebsMarkieren.unten = false;
        PebsMarkieren.spaeter(300);
      };
      window.addEventListener("pointerup", hoch, true);
      window.addEventListener("pointercancel", hoch, true);
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") [...PebsMarkieren.offen].forEach((m) => m.zettelZu());
      }, true);
    }
  }
  PebsMarkieren.wartende = new Set();
  PebsMarkieren.offen = new Set();
  PebsMarkieren.unten = false;
  PebsMarkieren.LEER = { halten: () => false, zeigen() {}, zettelZu() {}, markiert: () => false };
  PebsMarkieren.STEUERUNG = "button, a[href], input, select, textarea, label, option, [role=tab], [role=link], [role=menuitem], "
    + "[role=option], [role=checkbox], [role=switch], [role=slider], [contenteditable]:not([contenteditable=false]), ha-icon-button, "
    + "ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-select, ha-textfield, ha-slider, ha-formfield";
  PebsMarkieren.AKTION = `${PebsMarkieren.STEUERUNG}, summary, [role=button], [data-aktion], [data-action], [data-a], [data-tab], [data-pick], [onclick]`;
  PebsMarkieren.NICHT_MARKIERBAR = "button, label, select, option, [role=tab], [role=switch], [role=checkbox], [draggable=true], "
    + "ha-icon, ha-svg-icon, ha-state-icon, ha-icon-button, ha-button, mwc-button, ha-switch, ha-checkbox, ha-radio, ha-slider, ha-select";
  // ------------------------------------------------------------------ Ende „Markieren und kopieren“

  // ------------------------------------------------------------------ Weitergeben (gleich in allen peBs-Karten)
  // Unter jeder Einschätzung und jedem Eintrag – Befunden, Hinweisen, Empfehlungen, Fristen, Buchungen, Antworten von
  // Claude … – stehen vier Knöpfe: „Kopieren“ legt Titel und Text in die Zwischenablage (auch ohne HTTPS). „Teilen“ schickt
  // sie an eine App: in der Android-App von Home Assistant über die Android-Auswahl „Teilen mit …“ (ein intent:-Link, den
  // die App an Android weiterreicht), im Browser mit HTTPS über die Teilen-Funktion des Systems, sonst wird kopiert.
  // „Als Aufgabe“ öffnet das Formular „Neue Aufgabe“ von peBs Familienaufgaben vorausgefüllt über der Seite (ohne
  // Familienaufgaben fehlt der Knopf). „Claude fragen“ schickt eine Frage samt Text des Eintrags an den peBs Assistenten
  // (Dienst frage); dieselbe Claude-Aufgabe, die dort die Dokumente auswertet, beantwortet sie. Frage, Stand und Antwort
  // stehen danach unter dem Eintrag (Websocket pebs_assistent/fragen) – die Antwort wieder mit Kopieren, Teilen, Als
  // Aufgabe. Unter der letzten Antwort steht „Antworten“: Das Feld öffnet sich genau dort, die Antwort geht mit
  // antwort_auf als weitere Frage zum selben Eintrag (Assistent ab 1.68.0). Mit erledigen = { domain, ziel, was } – nur
  // bei Einträgen, die sich abhaken lassen, z. B. offenen Hinweisen – darf Claude den Eintrag abhaken, wenn die Frage
  // sagt, dass er erledigt ist: Der Assistent ruft dann <domain>.eintrag_erledigt auf (ziel, auftrag, grund, antwort →
  // ok, text, ziele); das Ergebnis steht unter der Antwort, mit „Rückgängig“ (Dienst auftrag, aktion erledigt_zurueck).
  // Angelegte Aufgaben merkt sich peBs Familienaufgaben (ab 1.13.0, Feld „verweis“ = Schlüssel des Eintrags,
  // Dienst verweise): Unter dem Eintrag steht dann auf jedem Gerät „Als Aufgabe angelegt: …“ mit Link, erledigte mit
  // „erledigt“, gelöschte nicht mehr (bei älteren Fassungen nur auf dem Gerät, das sie angelegt hat).
  // Karte: PebsWeitergeben.knoepfe(this, { id, titel, text, quelle, tags, aufgabe, notiz, kopieren, betreff, frist,
  // geplant, fragen, dom }[, { klasse, kompakt }]) gibt die Leiste als HTML zurück – id = fester Schlüssel des Eintrags
  // (sonst der Titel), quelle = Name der Integration, aufgabe = Titel der Aufgabe (sonst titel), notiz = Notiz der Aufgabe
  // (sonst Titel, Text und Herkunft), kopieren = nur dieser Text beim Kopieren, frist bzw. geplant = Frist bzw. Termin der
  // Aufgabe (JJJJ-MM-TT; vergangene Daten bleiben leer), fragen: false = ohne „Claude fragen“ (z. B. wo die Karte eigene
  // Rückfragen hat), dom: true bzw. ein CSS-Selektor = den Text erst beim Tippen aus dem umgebenden Bereich lesen (was
  // dort zu sehen ist, ohne Knöpfe und Eingabefelder) – für Abschnitte, deren Text sich schwer zusammensetzen lässt.
  // Klicks und Eingaben fängt der Baustein selbst an this.shadowRoot ab, in der Erfassungsphase – so klappt ein
  // umgebender Klick-Bereich nichts auf oder zu. PebsWeitergeben.text(...teile) setzt Zeilen ohne leere Teile zusammen.
  class PebsWeitergeben {
    static knoepfe(karte, e, opt = {}) {
      if (!karte || !e || !(e.titel || e.text)) return "";
      const k = PebsWeitergeben.schluessel(e);
      PebsWeitergeben.ablegen(karte, k, e);
      PebsWeitergeben.binden(karte);
      if (!PebsWeitergeben.karten) PebsWeitergeben.karten = new Set();
      PebsWeitergeben.karten.add(karte);
      PebsWeitergeben.verweiseLaden(karte);
      const esc = PebsWeitergeben.esc;
      const knopf = (art, icon, text, hinweis) => `<button type="button" class="pebs-wg-knopf" data-pebs-wg="${art}" data-pebs-wg-k="${k}" title="${esc(hinweis)}"><ha-icon icon="${icon}"></ha-icon><span>${text}</span></button>`;
      const fragen = PebsWeitergeben.fragenDa(karte, e);
      if (fragen) PebsWeitergeben.fragenLaden(karte, e.quelle);
      const klassen = ["pebs-wg", opt.klasse || "", opt.kompakt ? "pebs-wg-kompakt" : ""].filter(Boolean).join(" ");
      return `<div class="${esc(klassen)}" data-pebs-wg-leiste="${k}">`
        + knopf("kopieren", "mdi:content-copy", "Kopieren", "Text in die Zwischenablage kopieren")
        + knopf("teilen", "mdi:share-variant", "Teilen", "An eine App senden, z. B. WhatsApp oder E-Mail")
        + (PebsWeitergeben.aufgabenDa(karte) ? knopf("aufgabe", "mdi:clipboard-plus-outline", "Als Aufgabe", "Als Aufgabe in peBs Familienaufgaben anlegen – das Formular öffnet sich vorausgefüllt") : "")
        + (fragen ? knopf("fragen", "mdi:chat-question-outline", "Claude fragen", "Frage zu diesem Eintrag an Claude – die Antwort erscheint hier") : "")
        + `<div class="pebs-wg-unten" data-pebs-wg-unten="${k}">${PebsWeitergeben.untenHtml(karte, k, e)}</div></div>`;
    }

    // Zeilen zusammensetzen: leere Teile fallen weg, Listen werden aufgelöst
    static text(...teile) {
      return teile.flat(3).map((t) => (t === null || t === undefined || t === false ? "" : String(t).trim())).filter(Boolean).join("\n");
    }

    static schluessel(e) {
      const s = `${e.quelle || ""}|${e.id || e.titel || e.text || ""}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return `w${h.toString(36)}`;
    }

    static ablegen(karte, k, e) {
      if (!karte.__pebsWg) karte.__pebsWg = new Map();
      const m = karte.__pebsWg;
      m.delete(k);
      m.set(k, e);
      if (m.size > 800) [...m.keys()].slice(0, 400).forEach((alt) => m.delete(alt));
    }

    static binden(karte) {
      const w = karte.shadowRoot;
      if (!w || typeof w.addEventListener !== "function") return;
      if (!w.__pebsWgBlatt) {
        try {
          w.__pebsWgBlatt = new CSSStyleSheet();
          w.__pebsWgBlatt.replaceSync(PebsWeitergeben.STIL);
        } catch (x) {
          w.__pebsWgBlatt = "ohne"; // ältere Browser: ohne eigenen Stil
        }
      }
      // Setzt eine Karte ihre Stile später neu, den eigenen wieder dazunehmen
      if (w.__pebsWgBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsWgBlatt)) {
        try {
          w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsWgBlatt];
        } catch (x) {
          /* ohne eigenen Stil */
        }
      }
      if (w.__pebsWgAn) return;
      w.__pebsWgAn = true;
      w.addEventListener("click", (ev) => {
        const el = ev.target && ev.target.closest ? ev.target.closest("[data-pebs-wg]") : null;
        if (el) {
          ev.preventDefault();
          ev.stopPropagation();
          PebsWeitergeben.klick(karte, el);
        } else if (ev.target && ev.target.closest && ev.target.closest(".pebs-wg-form")) {
          ev.stopPropagation(); // Tipp ins Frage-Feld: nichts auf- oder zuklappen
        }
      }, true);
      // Eingaben im Frage-Feld merken (übersteht das Neuzeichnen der Karte) und nicht an die Karte weitergeben
      const eingabe = (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || !el.dataset.pebsWgFeld) return;
        ev.stopPropagation();
        const f = karte.__pebsWgFrage;
        if (f) f[el.dataset.pebsWgFeld] = el.value;
        PebsWeitergeben.schreibmarke(karte, el);
      };
      w.addEventListener("input", eingabe, true);
      w.addEventListener("change", eingabe, true);
      w.addEventListener("keydown", (ev) => {
        if (ev.target && ev.target.dataset && ev.target.dataset.pebsWgFeld) ev.stopPropagation();
      }, true);
      ["focusin", "keyup", "pointerup"].forEach((art) => w.addEventListener(art, (ev) => PebsWeitergeben.schreibmarke(karte, ev.target), true));
      // Verlässt man das Frage-Feld selbst (es ist danach noch da), bleibt es beim Neuzeichnen unausgewählt
      w.addEventListener("focusout", (ev) => {
        const el = ev.target;
        if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
        setTimeout(() => {
          const f = karte.__pebsWgFrage;
          if (f && el.isConnected && w.activeElement !== el) f.tippt = 0;
        }, 0);
      }, true);
      // Zeichnet die Karte neu, während im Frage-Feld getippt wird: Feld wieder auswählen, Schreibmarke an dieselbe Stelle
      if (!w.__pebsWgBeobachter && typeof MutationObserver === "function") {
        w.__pebsWgBeobachter = new MutationObserver(() => {
          const f = karte.__pebsWgFrage;
          if (!f || !f.tippt || Date.now() - f.tippt > 300000) return;
          const feld = w.querySelector(`[data-pebs-wg-unten="${f.k}"] textarea`);
          if (!feld || w.activeElement === feld || (w.activeElement && w.activeElement !== feld)) return;
          const pos = Math.min(typeof f.pos === "number" ? f.pos : feld.value.length, feld.value.length);
          try {
            feld.focus({ preventScroll: true }); // löst „focusin“ aus und würde die Stelle überschreiben – daher vorher gemerkt
            feld.setSelectionRange(pos, pos);
            f.pos = pos;
          } catch (x) {
            /* Feld nicht auswählbar */
          }
        });
        w.__pebsWgBeobachter.observe(w, { childList: true, subtree: true });
      }
    }

    // Merkt, dass im Frage-Feld getippt wird, und wo die Schreibmarke steht
    static schreibmarke(karte, el) {
      if (!el || !el.dataset || el.dataset.pebsWgFeld !== "text") return;
      const f = karte.__pebsWgFrage;
      if (!f) return;
      f.tippt = Date.now();
      if (typeof el.selectionStart === "number") f.pos = el.selectionStart;
    }

    static async klick(karte, el) {
      const art = el.dataset.pebsWg;
      if (art === "oeffnen") {
        PebsWeitergeben.navigieren(el.getAttribute("href"));
        return;
      }
      if (el.disabled) return;
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      if (art === "frage-weg") {
        await PebsWeitergeben.frageWeg(karte, el);
        return;
      }
      if (art === "erledigt-zurueck") {
        await PebsWeitergeben.erledigtZurueck(karte, el);
        return;
      }
      if (!e) return;
      if (e.dom) {
        e.text = PebsWeitergeben.bereichText(el, e);
        if (e.text.startsWith(`${e.titel}\n`)) e.text = e.text.slice(e.titel.length + 1);
      }
      if (art === "kopieren") {
        const ok = await PebsWeitergeben.kopieren(PebsWeitergeben.kopierText(e));
        PebsWeitergeben.meldung(karte, el, ok ? "Kopiert" : "Kopieren ging nicht", ok);
      } else if (art === "teilen") {
        await PebsWeitergeben.teilen(karte, el, e);
      } else if (art === "aufgabe") {
        await PebsWeitergeben.alsAufgabe(karte, el, e, k);
      } else if (art === "fragen") {
        PebsWeitergeben.fragenFormular(karte, k);
      } else if (art === "antworten") {
        PebsWeitergeben.fragenFormular(karte, k, el.dataset.pebsWgQ || "");
      } else if (art === "fragen-zu") {
        karte.__pebsWgFrage = null;
        PebsWeitergeben.aktualisieren(karte, k);
      } else if (art === "senden") {
        await PebsWeitergeben.fragenSenden(karte, el, e, k);
      }
    }

    // Sichtbarer Text des Bereichs um die Leiste (ohne Knöpfe, Felder, Symbole und Erklärungen)
    static bereichText(el, e) {
      const leiste = el && el.closest ? el.closest("[data-pebs-wg-leiste]") : null;
      if (!leiste) return e.text || "";
      const wurzel = (typeof e.dom === "string" && leiste.closest(e.dom)) || leiste.parentElement;
      return PebsWeitergeben.domText(wurzel);
    }

    static domText(wurzel) {
      if (!wurzel) return "";
      const BLOCK = /^(DIV|P|LI|TR|H[1-6]|SECTION|TABLE|THEAD|TBODY|UL|OL|DL|DT|DD|DETAILS|SUMMARY|FIGURE|ARTICLE|HEADER|FOOTER|BLOCKQUOTE|PRE|HA-CARD)$/;
      const WEG = /^(BUTTON|SELECT|OPTION|INPUT|TEXTAREA|SCRIPT|STYLE|SVG|HA-ICON|DATALIST|TEMPLATE|CANVAS|IMG)$/;
      // Anzeigeart laut Stil: Ausgeblendetes fällt weg; Kästchen in der Zeile (Chips, Marken) bekommen Abstand
      const anzeige = (n) => {
        try {
          return typeof getComputedStyle === "function" && n.isConnected ? getComputedStyle(n).display || "" : "";
        } catch (_) {
          return "";
        }
      };
      let aus = "";
      const gehe = (n) => {
        if (n.nodeType === 3) {
          aus += n.nodeValue.replace(/\s+/g, " ");
          return;
        }
        if (n.nodeType !== 1) return;
        const t = String(n.tagName).toUpperCase();
        const kl = n.classList;
        if (WEG.test(t) || (kl && (kl.contains("pebs-wg") || kl.contains("pebs-hilfe") || kl.contains("pebs-mk-zettel")))) return;
        if (t === "BR") {
          aus += "\n";
          return;
        }
        const d = n === wurzel ? "" : anzeige(n);
        if (d === "none") return;
        const block = BLOCK.test(t);
        const kaestchen = !block && d !== "" && d !== "inline" && d !== "contents" && !/^table-/.test(d);
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
        if (t === "DETAILS" && !n.open) {
          const kopf = [...n.children].find((c) => String(c.tagName).toUpperCase() === "SUMMARY");
          if (kopf) gehe(kopf);
          aus += "\n";
          return;
        }
        n.childNodes.forEach(gehe);
        if (t === "TH") aus += ": ";
        else if (t === "TD") aus += "  ";
        if (block) aus += "\n";
        else if (kaestchen) aus += " ";
      };
      gehe(wurzel);
      return aus.split("\n").map((z) => z.replace(/[ \t]+/g, " ").trim()).filter(Boolean).join("\n");
    }

    static kopierText(e) {
      if (e.kopieren !== undefined && e.kopieren !== null) return String(e.kopieren);
      return [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean).join("\n\n");
    }

    static teilText(e) {
      const teile = [e.titel, e.text].map((x) => String(x || "").trim()).filter(Boolean);
      if (e.quelle) teile.push(`– aus ${e.quelle} (Home Assistant)`);
      return teile.join("\n\n");
    }

    static kuerzen(t, n) {
      const x = String(t || "").trim();
      return x.length <= n ? x : `${x.slice(0, n - 1).trimEnd()}…`;
    }

    // Zwischenablage – ohne HTTPS (lokale Adresse, VPN) gibt es navigator.clipboard nicht, dann über ein Textfeld
    static async kopieren(text) {
      try {
        if (navigator.clipboard && window.isSecureContext) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (x) {
        /* weiter mit dem alten Weg */
      }
      const feld = document.createElement("textarea");
      feld.value = text;
      feld.setAttribute("readonly", "");
      feld.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;";
      document.body.appendChild(feld);
      feld.select();
      try {
        feld.setSelectionRange(0, text.length);
      } catch (x) {
        /* nicht überall nötig */
      }
      let ok = false;
      try {
        ok = document.execCommand("copy");
      } catch (x) {
        ok = false;
      }
      feld.remove();
      return ok;
    }

    // Android-App von Home Assistant (WebView mit der Schnittstelle „externalApp“)
    static androidApp() {
      const ua = (typeof navigator !== "undefined" && navigator.userAgent) || "";
      return !!window.externalApp || (/Android/i.test(ua) && /Home ?Assistant\//i.test(ua));
    }

    // Die WebView der Android-App kennt navigator.share nicht – dort öffnet ein intent:-Link die Auswahl „Teilen mit …“
    static async teilen(karte, el, e) {
      const titel = e.betreff || e.titel || "";
      const text = PebsWeitergeben.teilText(e);
      if (PebsWeitergeben.androidApp()) {
        const k = encodeURIComponent;
        window.location.href = `intent:#Intent;action=android.intent.action.SEND;type=text/plain;S.android.intent.extra.SUBJECT=${k(titel)};S.android.intent.extra.TEXT=${k(text)};end`;
        return;
      }
      if (navigator.share) {
        try {
          await navigator.share({ title: titel, text });
          return;
        } catch (err) {
          if (err && err.name === "AbortError") return; // Auswahl geschlossen
        }
      }
      const ok = await PebsWeitergeben.kopieren(text);
      PebsWeitergeben.meldung(karte, el, ok ? "Kopiert – in der App einfügen" : "Teilen geht hier nicht", ok);
    }

    static aufgabenDa(karte) {
      const h = karte && karte._hass;
      return !!((h && h.services && h.services.familienaufgaben)
        || (typeof customElements !== "undefined" && customElements.get(PebsWeitergeben.FA_KARTE)));
    }

    // Sprunglink zur Aufgabe auf der Seite mit der Karte von peBs Familienaufgaben (Option „Link“ der Integration)
    static faLink(hass, id) {
      const st = (hass && hass.states) || {};
      let s = st["sensor.familienaufgaben"];
      if (!s) {
        const n = Object.keys(st).find((x) => x.startsWith("sensor.familienaufgaben") && "in_planung" in ((st[x] && st[x].attributes) || {}));
        s = n ? st[n] : null;
      }
      const basis = (s && s.attributes && s.attributes.link) || "/familienaufgaben";
      return `${basis}${basis.includes("?") ? "&" : "?"}aufgabe=${encodeURIComponent(id)}`;
    }

    // Formular von peBs Familienaufgaben vorausgefüllt über dieser Seite (ab Familienaufgaben 1.10.0); ältere Fassungen
    // legen nach Rückfrage direkt an. Abbrechen, Schließen oder die Zurück-Taste legen nichts an.
    static async alsAufgabe(karte, el, e, k) {
      const hass = karte._hass;
      const vorlage = {
        titel: PebsWeitergeben.kuerzen(String(e.aufgabe || e.titel || e.text || "").replace(/\s+/g, " "), 120),
        notiz: PebsWeitergeben.kuerzen(e.notiz || PebsWeitergeben.teilText(e), 5000),
        tags: Array.isArray(e.tags) ? e.tags : e.tags ? [e.tags] : [],
        quelle: e.quelle || "",
        verweis: k,
      };
      const tag = (x) => (/^\d{4}-\d{2}-\d{2}$/.test(String(x || "")) ? String(x) : "");
      if (tag(e.frist)) vorlage.frist = tag(e.frist);
      if (tag(e.geplant)) vorlage.geplant = tag(e.geplant);
      const K = typeof customElements !== "undefined" ? customElements.get(PebsWeitergeben.FA_KARTE) : null;
      let r = null;
      el.disabled = true;
      try {
        if (K && typeof K.neueAufgabe === "function") {
          r = await K.neueAufgabe(hass, vorlage); // null = abgebrochen
        } else if (hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.speichern) {
          // eslint-disable-next-line no-alert
          if (!confirm(`Aufgabe „${vorlage.titel}“ in peBs Familienaufgaben anlegen?`)) return;
          const aufgabe = { titel: vorlage.titel, notiz: vorlage.notiz, tags: vorlage.tags, verweis: k };
          if (vorlage.frist && vorlage.frist >= PebsWeitergeben.heute()) aufgabe.frist = vorlage.frist;
          if (vorlage.geplant && vorlage.geplant >= PebsWeitergeben.heute()) aufgabe.geplant = vorlage.geplant;
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "speichern", service_data: { aufgabe }, return_response: true });
          const a = (w && w.response) || {};
          if (!a.ok || !a.aufgabe) throw new Error(a.fehler || "Speichern ging nicht.");
          r = { id: a.aufgabe.id, titel: a.aufgabe.titel };
          PebsWeitergeben.meldung(karte, el, "Aufgabe angelegt", true);
        } else {
          PebsWeitergeben.meldung(karte, el, "peBs Familienaufgaben fehlt", false);
        }
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (r && r.id) {
        const mitVerweis = !!(hass && hass.services && hass.services.familienaufgaben && hass.services.familienaufgaben.verweise);
        PebsWeitergeben.merken(k, { id: r.id, titel: r.titel || vorlage.titel, link: r.link || PebsWeitergeben.faLink(hass, r.id), verweis: mitVerweis });
        PebsWeitergeben.aktualisieren(karte, k);
        PebsWeitergeben.verweiseLaden(karte, true);
      }
    }

    static heute() {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    }

    // Angelegte Aufgaben aus peBs Familienaufgaben (ab 1.13.0): Verweis → { id, titel, status, link } – für alle Karten
    // der Seite zusammen, höchstens einmal je Minute (sofort = nach dem Anlegen); ohne den Dienst bleibt es beim Gerät
    static async verweiseLaden(karte, sofort = false) {
      const hass = karte && karte._hass;
      if (!hass || !hass.services || !hass.services.familienaufgaben || !hass.services.familienaufgaben.verweise) return;
      if (typeof hass.callWS !== "function") return;
      const s = PebsWeitergeben.server || (PebsWeitergeben.server = { zeit: 0, laeuft: null, liste: null });
      if (s.laeuft) {
        if (!sofort) return;
        await s.laeuft;
      }
      if (!sofort && Date.now() - s.zeit < 60000) return;
      const start = Date.now();
      s.zeit = start;
      s.laeuft = (async () => {
        try {
          const w = await hass.callWS({ type: "call_service", domain: "familienaufgaben", service: "verweise", service_data: {}, return_response: true });
          const v = w && w.response && w.response.verweise;
          if (v && typeof v === "object") {
            s.liste = v;
            s.stand = start;
          }
        } catch (x) {
          /* ohne Liste: nur, was dieses Gerät sich gemerkt hat */
        }
      })();
      await s.laeuft;
      s.laeuft = null;
      for (const kk of [...(PebsWeitergeben.karten || [])]) {
        if (!kk.isConnected) PebsWeitergeben.karten.delete(kk);
        else if (kk.shadowRoot && typeof kk.shadowRoot.querySelectorAll === "function") {
          kk.shadowRoot.querySelectorAll("[data-pebs-wg-unten]").forEach((u) => PebsWeitergeben.angelegtZeigen(kk, u.dataset.pebsWgUnten));
        }
      }
    }

    // Aufgabe zu einem Eintrag: aus peBs Familienaufgaben (jedes Gerät), sonst was sich dieses Gerät gemerkt hat
    static angelegt(k) {
      const liste = PebsWeitergeben.server && PebsWeitergeben.server.liste;
      const a = liste && liste[k];
      if (a && a.id) return { id: a.id, titel: a.titel, link: a.link, erledigt: a.status === "erledigt" };
      const g = PebsWeitergeben.gemerkt()[k] || null;
      // mit Verweis angelegt, laut der Liste (geholt nach dem Anlegen) aber nicht mehr da: inzwischen gelöscht
      if (g && (g.verweis || g.server) && liste && (PebsWeitergeben.server.stand || 0) > (g.zeit || 0)) return null;
      return g;
    }

    static angelegtHtml(k) {
      const a = PebsWeitergeben.angelegt(k);
      if (!a || !a.link) return "";
      const esc = PebsWeitergeben.esc;
      return `<span class="pebs-wg-angelegt"><ha-icon icon="mdi:clipboard-check-outline"></ha-icon><span>Als Aufgabe angelegt: <a href="${esc(a.link)}" data-pebs-wg="oeffnen" title="In peBs Familienaufgaben öffnen">${esc(a.titel || "öffnen")}</a>${a.erledigt ? " · erledigt" : ""}</span></span>`;
    }

    // Nur den Hinweis „Als Aufgabe angelegt“ unter einer Leiste erneuern (das Frage-Feld bleibt, wie es ist)
    static angelegtZeigen(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const neu = PebsWeitergeben.angelegtHtml(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        const alt = u.querySelector(".pebs-wg-angelegt");
        if ((alt ? alt.outerHTML : "") === neu) return;
        if (alt) alt.remove();
        if (neu) u.insertAdjacentHTML("afterbegin", neu);
      });
    }

    // Angelegte Aufgaben je Eintrag auf diesem Gerät (Browser bzw. App) – peBs Familienaufgaben gleicht den Speicher ab,
    // daher nach 20 Sekunden neu lesen
    static gemerkt() {
      if (!PebsWeitergeben.liste || Date.now() - (PebsWeitergeben.listeZeit || 0) > 20000) {
        PebsWeitergeben.listeZeit = Date.now();
        let d = {};
        try {
          d = JSON.parse(window.localStorage.getItem(PebsWeitergeben.SPEICHER) || "{}") || {};
        } catch (x) {
          d = {};
        }
        PebsWeitergeben.liste = d && typeof d === "object" ? d : {};
      }
      return PebsWeitergeben.liste;
    }

    static merken(k, a) {
      PebsWeitergeben.liste = null; // andere Karten haben vielleicht inzwischen etwas gemerkt
      const d = PebsWeitergeben.gemerkt();
      d[k] = { ...a, zeit: Date.now() };
      const alle = Object.entries(d);
      if (alle.length > 300) alle.sort((x, y) => (x[1].zeit || 0) - (y[1].zeit || 0)).slice(0, alle.length - 300).forEach(([n]) => delete d[n]);
      try {
        window.localStorage.setItem(PebsWeitergeben.SPEICHER, JSON.stringify(d));
      } catch (x) {
        /* ohne Speicher nur bis zum Neuladen */
      }
    }

    // Unter den Knöpfen: angelegte Aufgabe, Hinweis nach dem Senden, Frage-Feld, Fragen mit Antworten
    static untenHtml(karte, k, e) {
      const esc = PebsWeitergeben.esc;
      let html = PebsWeitergeben.angelegtHtml(k);
      if (!e || e.fragen === false) return html;
      const h = PebsWeitergeben.hinweise.get(k);
      if (h && Date.now() - h.zeit < 120000) html += `<div class="pebs-wg-klein">${esc(h.text)}</div>`;
      const f = karte.__pebsWgFrage;
      if (f && f.k === k && !f.auf) html += PebsWeitergeben.formularHtml(f, k, e); // „Antworten“: unter der Antwort
      return html + PebsWeitergeben.fragenHtml(karte, k, e);
    }

    // Nach einer Änderung nur die Teile unter den Knöpfen neu zeichnen (die Karte selbst bleibt, wie sie ist)
    static aktualisieren(karte, k) {
      const w = karte.shadowRoot;
      if (!w || typeof w.querySelectorAll !== "function") return;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      w.querySelectorAll(`[data-pebs-wg-unten="${k}"]`).forEach((u) => {
        u.innerHTML = PebsWeitergeben.untenHtml(karte, k, e);
      });
    }

    // ---- Claude fragen (über den peBs Assistenten)

    static fragenDa(karte, e) {
      if (!e || e.fragen === false || !e.quelle) return false;
      const h = karte && karte._hass;
      if (!(h && h.services && h.services.pebs_assistent && h.services.pebs_assistent.frage)) return false;
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      return !(c && c.darf === false);
    }

    static fragenLaden(karte, herkunft, jetzt = false) {
      const hass = karte && karte._hass;
      if (!hass || typeof hass.callWS !== "function") return Promise.resolve();
      let c = PebsWeitergeben.fragenCache.get(herkunft);
      if (!c) {
        c = { zeit: 0, liste: [], darf: true, laedt: null, karten: new Set() };
        PebsWeitergeben.fragenCache.set(herkunft, c);
      }
      c.karten.add(karte);
      if (c.laedt) return c.laedt;
      if (!jetzt && Date.now() - c.zeit < 120000) return Promise.resolve();
      c.laedt = hass.callWS({ type: "pebs_assistent/fragen", herkunft }).then((r) => {
        c.liste = (r && r.fragen) || [];
        c.sofort = !!(r && r.sofort);
        c.naechster = (r && r.naechster_lauf) || "";
        c.darf = true;
      }).catch((err) => {
        if (err && (err.code === "unauthorized" || /unauthori/i.test(String(err.message || err.code || "")))) c.darf = false;
      }).finally(() => {
        c.zeit = Date.now();
        c.laedt = null;
        [...c.karten].forEach((kt) => {
          if (kt.isConnected === false) {
            c.karten.delete(kt);
            return;
          }
          (kt.__pebsWg ? [...kt.__pebsWg.entries()] : []).forEach(([k, e]) => {
            if (e.quelle === herkunft) PebsWeitergeben.aktualisieren(kt, k);
          });
        });
        // Offene Fragen: in einer Minute wieder nachsehen
        clearTimeout(c.uhr);
        if (c.karten.size && c.liste.some((f) => (f.auftraege || []).some((x) => PebsWeitergeben.OFFEN.includes(x.status)))) {
          c.uhr = setTimeout(() => {
            const kt = [...c.karten].find((x) => x.isConnected !== false);
            if (kt) PebsWeitergeben.fragenLaden(kt, herkunft, true);
          }, 60000);
        }
      });
      return c.laedt;
    }

    // auf = Kennung der Antwort von Claude, auf die man antwortet („Antworten“) – das Feld steht dann unter ihr
    static fragenFormular(karte, k, auf = "") {
      const alt = karte.__pebsWgFrage;
      karte.__pebsWgFrage = alt && alt.k === k && (alt.auf || "") === auf ? null : { k, text: "", wann: "sofort", auf };
      if (alt && alt.k !== k) PebsWeitergeben.aktualisieren(karte, alt.k);
      PebsWeitergeben.aktualisieren(karte, k);
      if (karte.__pebsWgFrage) {
        const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
        if (feld) feld.focus();
      }
    }

    static formularHtml(f, k, e) {
      const esc = PebsWeitergeben.esc;
      const c = PebsWeitergeben.fragenCache.get(e.quelle) || {};
      const optionen = [["sofort", c.sofort === false ? "Sofort (ohne Token: beim nächsten Lauf)" : "Sofort"], ["stunden:1", "In 1 Stunde"],
        ["stunden:3", "In 3 Stunden"], ["morgen", "Morgen früh"], ["lauf", "Mit dem nächsten Lauf"]];
      const platz = f.auf ? "Deine Antwort – z. B. „Passt so, ist für mich in Ordnung“"
        : "Frage an Claude zu diesem Eintrag – z. B. „Was ist das?“ oder „Was soll ich tun?“";
      const abhaken = e.erledigen ? " Schreibst du, dass die Sache für dich erledigt oder in Ordnung ist, hakt Claude den Eintrag selbst ab – mit „Rückgängig“ darunter." : "";
      return `<div class="pebs-wg-form${f.auf ? " pebs-wg-antwort" : ""}"><textarea data-pebs-wg-feld="text" rows="2" placeholder="${esc(platz)}">${esc(f.text || "")}</textarea>`
        + `<div class="pebs-wg-zeile"><select data-pebs-wg-feld="wann">${optionen.map(([w, t]) => `<option value="${w}"${w === f.wann ? " selected" : ""}>${esc(t)}</option>`).join("")}</select>`
        + `<button type="button" class="pebs-wg-knopf" data-pebs-wg="senden" data-pebs-wg-k="${k}"><ha-icon icon="mdi:send"></ha-icon><span>Senden</span></button>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="fragen-zu" data-pebs-wg-k="${k}"><span>Abbrechen</span></button></div>`
        + `<div class="pebs-wg-klein">${f.auf ? "Claude sieht dazu seine Antwort darüber und den Text dieses Eintrags." : "Claude bekommt dazu den Text dieses Eintrags (wie bei „Kopieren“) und kann in peBs Kontoauszüge und Paperless nachsehen – nur lesend."}${abhaken} Beantwortet wird über die Claude-Aufgabe des peBs Assistenten.</div></div>`;
    }

    static async fragenSenden(karte, el, e, k) {
      const f = karte.__pebsWgFrage || {};
      const feld = karte.shadowRoot && karte.shadowRoot.querySelector(`[data-pebs-wg-unten="${k}"] textarea`);
      const text = String((feld && feld.value) || f.text || "").trim();
      if (!text) {
        PebsWeitergeben.meldung(karte, el, "Bitte eine Frage eingeben", false);
        return;
      }
      const [wann, stunden] = String(f.wann || "sofort").split(":");
      if (e.dom) e.text = PebsWeitergeben.bereichText(el, e);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({
          type: "call_service", domain: "pebs_assistent", service: "frage", return_response: true,
          service_data: {
            herkunft: e.quelle, schluessel: k, titel: PebsWeitergeben.kuerzen(e.titel || "", 160),
            kontext: PebsWeitergeben.kuerzen([e.titel, e.text].filter(Boolean).join("\n\n"), 4000), text, wann,
            ...(stunden ? { stunden: Number(stunden) } : {}), pfad: `${window.location.pathname}${window.location.search}`.slice(0, 300),
            ...(f.auf ? { antwort_auf: f.auf } : {}), ...(e.erledigen ? { erledigen: e.erledigen } : {}),
            ...(PebsWeitergeben.reiterVon(karte) ? { reiter: PebsWeitergeben.reiterVon(karte) } : {}),
          },
        });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Senden ging nicht.");
        karte.__pebsWgFrage = null;
        PebsWeitergeben.hinweise.set(k, { text: a.hinweis || "Gesendet.", zeit: Date.now() });
        PebsWeitergeben.aktualisieren(karte, k);
        await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
    }

    // ---- Fragen an Claude zählen (orange Zahl am Eintrag, am Bereich und am Reiter)

    static reiterVon(karte) {
      try {
        const r = karte && typeof karte.pebsReiter === "function" ? karte.pebsReiter() : "";
        const t = String(r || "").trim();
        return /^[^\s<>"'`\\/?#&]{1,40}$/.test(t) ? t : "";
      } catch (x) {
        return "";
      }
    }

    static claudeWerte(karte) {
      const h = karte && karte._hass;
      const st = h && h.states && h.states[PebsWeitergeben.CLAUDE_SENSOR];
      return (st && st.attributes) || {};
    }

    static claudeOffen(karte, ...eintraege) {
      const s = PebsWeitergeben.claudeWerte(karte).claude_schluessel;
      if (!s || typeof s !== "object") return 0;
      return eintraege.flat(4).filter(Boolean).reduce((n, e) => {
        const k = typeof e === "string" ? e : PebsWeitergeben.schluessel(e);
        return n + (Number(s[k]) || 0);
      }, 0);
    }

    static claudeAnzahl(karte, quelle, ...ids) {
      return PebsWeitergeben.claudeOffen(karte, ids.flat(4).filter((id) => id !== undefined && id !== null && id !== "").map((id) => ({ id: String(id), quelle })));
    }

    static claudeJeReiter(karte, quelle, reiter = [], rest = reiter[0]) {
      const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
      const q = r && typeof r === "object" && r[quelle] && typeof r[quelle] === "object" ? r[quelle] : {};
      const aus = {};
      reiter.forEach((x) => { aus[x] = 0; });
      Object.entries(q).forEach(([x, n]) => {
        const ziel = Object.prototype.hasOwnProperty.call(aus, x) ? x : rest;
        if (ziel !== undefined) aus[ziel] = (aus[ziel] || 0) + (Number(n) || 0);
      });
      return aus;
    }

    static claudeReiter(karte, quelle, reiter) {
      const r = PebsWeitergeben.claudeWerte(karte).claude_reiter;
      const q = r && typeof r === "object" ? r[quelle] : null;
      if (!q || typeof q !== "object") return 0;
      if (reiter === undefined || reiter === null) return Object.values(q).reduce((n, x) => n + (Number(x) || 0), 0);
      return Number(q[String(reiter)]) || 0;
    }

    static claudeZahl(karte, n, opt = {}) {
      const z = Number(n) || 0;
      if (z <= 0) return "";
      if (karte) PebsWeitergeben.binden(karte);
      const titel = opt.titel || `${z === 1 ? "1 Frage" : `${z} Fragen`} an Claude – offen oder die Antwort noch nicht gesehen`;
      return `<span class="pebs-claude-zahl" title="${PebsWeitergeben.esc(titel)}"><ha-icon icon="mdi:chat-question-outline"></ha-icon>${z > 99 ? "99+" : z}</span>`;
    }

    static claudeNeu(karte, hass) {
      const st = hass && hass.states && hass.states[PebsWeitergeben.CLAUDE_SENSOR];
      if (!karte || karte.__pebsClaudeObj === st) return false;
      karte.__pebsClaudeObj = st;
      const a = (st && st.attributes) || {};
      const stand = JSON.stringify([a.claude_schluessel || null, a.claude_reiter || null]);
      const erst = karte.__pebsClaudeStand === undefined;
      if (karte.__pebsClaudeStand === stand) return false;
      karte.__pebsClaudeStand = stand;
      return !erst;
    }

    static zeitText(iso) {
      if (!iso) return "";
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return "";
      const heute = new Date();
      const uhr = d.toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" });
      if (d.toDateString() === heute.toDateString()) return `heute ${uhr}`;
      const morgen = new Date(heute.getTime() + 86400000);
      if (d.toDateString() === morgen.toDateString()) return `morgen ${uhr}`;
      return `${d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit" })} ${uhr}`;
    }

    static fragenHtml(karte, k, e) {
      const c = PebsWeitergeben.fragenCache.get(e.quelle);
      const f = c && (c.liste || []).find((x) => x.schluessel === k);
      if (!f || !(f.auftraege || []).length) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      const lauf = `beim nächsten Lauf${c.naechster ? ` (${zt(c.naechster)})` : ""}`;
      const liste = f.auftraege.slice(-5);
      const offenesFeld = karte.__pebsWgFrage && karte.__pebsWgFrage.k === k ? karte.__pebsWgFrage : null;
      return liste.map((x, i) => {
        const stand = {
          geplant: `geplant für ${zt(x.faellig)}`,
          faellig: x.wann === "lauf" || !c.sofort ? `kommt ${lauf} dran` : "Claude wird gestartet …",
          laeuft: `Claude arbeitet daran${x.gestartet ? ` (seit ${zt(x.gestartet)})` : ""}`,
          beantwortet: `beantwortet ${zt(x.beantwortet)}`,
          abgebrochen: "abgebrochen",
          fehler: x.fehler || "nicht beantwortet",
        }[x.status] || x.status;
        const neu = x.status === "beantwortet" && (!x.gelesen || PebsWeitergeben.neuGezeigt.has(x.id));
        if (x.status === "beantwortet" && !x.gelesen && !PebsWeitergeben.neuGezeigt.has(x.id)) {
          PebsWeitergeben.neuGezeigt.add(x.id);
          karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", service_data: { aktion: "gelesen", auftrag: x.id } }).catch(() => {});
        }
        const offen = PebsWeitergeben.OFFEN.includes(x.status);
        let html = `<div class="pebs-wg-auftrag${neu ? " pebs-wg-neu" : ""}"><div class="pebs-wg-q"><ha-icon icon="mdi:account-question-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.text)}</div><div class="pebs-wg-klein">${esc(stand)}${neu ? " · <b>neu</b>" : ""}</div></div></div>`;
        if (x.antwort) {
          const quellen = (x.quellen || []).map((q) => q.titel || (q.paperless_id ? `Paperless #${q.paperless_id}` : "")).filter(Boolean);
          const wg = PebsWeitergeben.knoepfe(karte, {
            id: `antwort:${x.id}`, titel: `Antwort von Claude: ${e.titel || ""}`, fragen: false, quelle: e.quelle, tags: e.tags,
            aufgabe: `${e.titel || ""}: ${String(x.text || "").split("\n")[0]}`, kopieren: x.antwort,
            text: [`Frage (${zt(x.erstellt)}):\n${x.text}`, `Antwort von Claude (${zt(x.beantwortet)}):\n${x.antwort}`, x.erledigt && x.erledigt.ok && !x.erledigt.zurueck ? `Von Claude abgehakt: ${x.erledigt.text}` : "", quellen.length ? `Quellen:\n${quellen.map((q) => `• ${q}`).join("\n")}` : "", `Zum Eintrag:\n${e.text || ""}`].filter(Boolean).join("\n\n"),
          }, { kompakt: true });
          html += `<div class="pebs-wg-a"><ha-icon icon="mdi:robot-outline"></ha-icon><div><div class="pebs-wg-text">${esc(x.antwort)}</div>${quellen.length ? `<div class="pebs-wg-klein">Quellen: ${esc(quellen.join(" · "))}</div>` : ""}${PebsWeitergeben.erledigtHtml(k, x)}${wg}</div></div>`;
        }
        // „Antworten“ nur unter der letzten Antwort – das Feld öffnet sich direkt darunter
        const antworten = i === liste.length - 1 && x.status === "beantwortet" ? `<button type="button" class="pebs-wg-knopf" data-pebs-wg="antworten" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Claude auf diese Antwort antworten – direkt hier"><ha-icon icon="mdi:reply-outline"></ha-icon><span>Antworten</span></button>` : "";
        html += `<div class="pebs-wg-zeile">${antworten}<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="frage-weg" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" data-pebs-wg-aktion="${offen ? "abbrechen" : "entfernen"}"><span>${offen ? "Abbrechen" : "Entfernen"}</span></button></div>`;
        if (offenesFeld && offenesFeld.auf === x.id) html += PebsWeitergeben.formularHtml(offenesFeld, k, e);
        return `${html}</div>`;
      }).join("");
    }

    static async frageWeg(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: el.dataset.pebsWgAktion, auftrag: el.dataset.pebsWgQ } });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Ab Assistent 1.68.0: Claude hat den Eintrag abgehakt (bzw. es ging nicht, bzw. es ist zurückgenommen)
    static erledigtHtml(k, x) {
      const r = x && x.erledigt;
      if (!r || !r.text) return "";
      const esc = PebsWeitergeben.esc;
      const zt = PebsWeitergeben.zeitText;
      if (r.zurueck) return `<div class="pebs-wg-erl pebs-wg-erl-zurueck"><ha-icon icon="mdi:undo-variant"></ha-icon><span>${esc(r.zurueck_text || "Abhaken zurückgenommen")} · ${esc(zt(r.zurueck))}</span></div>`;
      if (!r.ok) return `<div class="pebs-wg-erl pebs-wg-erl-fehler"><ha-icon icon="mdi:alert-circle-outline"></ha-icon><span>Nicht abgehakt: ${esc(r.text)}</span></div>`;
      return `<div class="pebs-wg-erl"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(String(r.text).replace(/\.\s*$/, ""))} – von Claude${r.zeit ? `, ${esc(zt(r.zeit))}` : ""}</span>`
        + `<button type="button" class="pebs-wg-knopf pebs-wg-leise" data-pebs-wg="erledigt-zurueck" data-pebs-wg-k="${k}" data-pebs-wg-q="${esc(x.id)}" title="Den Eintrag wieder öffnen"><ha-icon icon="mdi:undo-variant"></ha-icon><span>Rückgängig</span></button></div>`;
    }

    static async erledigtZurueck(karte, el) {
      const k = el.dataset.pebsWgK;
      const e = karte.__pebsWg && karte.__pebsWg.get(k);
      el.disabled = true;
      try {
        const r = await karte._hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "auftrag", return_response: true, service_data: { aktion: "erledigt_zurueck", auftrag: el.dataset.pebsWgQ } });
        const a = (r && r.response) || {};
        if (!a.ok) throw new Error(a.fehler || "Zurücknehmen ging nicht.");
        PebsWeitergeben.hinweise.set(k, { text: a.text || "Zurückgenommen.", zeit: Date.now() });
      } catch (err) {
        PebsWeitergeben.meldung(karte, el, `Ging nicht: ${(err && err.message) || err}`, false);
      } finally {
        el.disabled = false;
      }
      if (e) await PebsWeitergeben.fragenLaden(karte, e.quelle, true);
    }

    // Kurze Rückmeldung am Knopf (ist er inzwischen neu gezeichnet, am neuen)
    static meldung(karte, el, text, ok = true) {
      const w = karte.shadowRoot;
      if (el && !el.isConnected && w && typeof w.querySelector === "function") {
        el = w.querySelector(`[data-pebs-wg="${el.dataset.pebsWg}"][data-pebs-wg-k="${el.dataset.pebsWgK}"]`) || el;
      }
      if (!el || !el.isConnected) return;
      if (el.__pebsWgVorher === undefined) el.__pebsWgVorher = el.innerHTML;
      el.innerHTML = `<ha-icon icon="${ok ? "mdi:check" : "mdi:alert-circle-outline"}"></ha-icon><span>${PebsWeitergeben.esc(text)}</span>`;
      el.classList.toggle("pebs-wg-ok", !!ok);
      el.classList.toggle("pebs-wg-fehler", !ok);
      clearTimeout(el.__pebsWgUhr);
      el.__pebsWgUhr = setTimeout(() => {
        el.innerHTML = el.__pebsWgVorher;
        el.__pebsWgVorher = undefined;
        el.classList.remove("pebs-wg-ok", "pebs-wg-fehler");
      }, 2500);
    }

    static navigieren(pfad) {
      if (!pfad) return;
      if (/^https?:/i.test(pfad)) {
        window.open(pfad, "_blank", "noopener");
        return;
      }
      window.history.pushState(null, "", pfad);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }

    static esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  }
  PebsWeitergeben.FA_KARTE = "familienaufgaben-karte";
  PebsWeitergeben.SPEICHER = "pebs-weitergeben-aufgaben";
  PebsWeitergeben.OFFEN = ["geplant", "faellig", "laeuft"];
  PebsWeitergeben.liste = null;
  PebsWeitergeben.fragenCache = new Map(); // Herkunft → { zeit, liste, darf, sofort, naechster, laedt, karten, uhr }
  PebsWeitergeben.hinweise = new Map(); // Schlüssel → Hinweis nach dem Senden
  PebsWeitergeben.neuGezeigt = new Set(); // Antworten, die beim Zeigen neu waren (bleiben bis zum Neuladen markiert)
  PebsWeitergeben.CLAUDE_SENSOR = "sensor.pebs_assistent_in_arbeit"; // Zahlen der Fragen an Claude (Assistent ab 1.97.0)
  PebsWeitergeben.STIL = `.pebs-claude-zahl { display:inline-flex; align-items:center; justify-content:center; gap:2px; box-sizing:border-box;
      min-width:20px; height:20px; padding:0 6px 0 4px; margin-inline-start:6px; border-radius:10px; font-size:12px; font-weight:600; line-height:1;
      letter-spacing:0; vertical-align:middle; flex:none; white-space:nowrap; background:var(--accent-color, #ff9800); color:var(--text-accent-color, #fff); }
    .pebs-claude-zahl ha-icon { --mdc-icon-size:13px; width:13px; height:13px; display:inline-flex; flex:none; margin:0; color:inherit; }
    .pebs-wg { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:8px 0 2px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf { all:unset; box-sizing:border-box; display:inline-flex; align-items:center; gap:5px; min-height:30px;
      padding:4px 12px; margin:0; border-radius:16px; border:1px solid var(--divider-color, #ddd); font:inherit; font-size:.85rem; line-height:1.2;
      white-space:nowrap; color:var(--primary-color, #03a9f4); background:transparent; cursor:pointer; -webkit-user-select:none; user-select:none; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:inherit; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .08); }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf[disabled] { opacity:.55; cursor:progress; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-ok { color:var(--success-color, #43a047); border-color:currentColor; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-fehler { color:var(--error-color, #db4437); border-color:currentColor; white-space:normal; }
    .pebs-wg .pebs-wg-knopf.pebs-wg-knopf.pebs-wg-leise { color:var(--secondary-text-color, #727272); }
    .pebs-wg.pebs-wg-kompakt { margin:6px 0 0; gap:4px; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf { min-height:26px; padding:2px 9px; font-size:.78rem; }
    .pebs-wg.pebs-wg-kompakt .pebs-wg-knopf.pebs-wg-knopf ha-icon { --mdc-icon-size:16px; width:16px; height:16px; }
    .pebs-wg .pebs-wg-unten { flex-basis:100%; min-width:0; display:flex; flex-direction:column; gap:6px; }
    .pebs-wg .pebs-wg-unten:empty { display:none; }
    .pebs-wg .pebs-wg-angelegt { display:flex; align-items:center; gap:6px; font-size:.82rem; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-angelegt ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-angelegt a { color:var(--primary-color, #03a9f4); cursor:pointer; text-decoration:none; }
    .pebs-wg .pebs-wg-klein { font-size:.78rem; line-height:1.35; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-form { display:flex; flex-direction:column; gap:6px; padding:8px; border:1px solid var(--divider-color, #ddd); border-radius:10px; }
    .pebs-wg .pebs-wg-form textarea { box-sizing:border-box; width:100%; min-height:54px; resize:vertical; margin:0; font:inherit; font-size:.9rem;
      padding:6px 8px; border-radius:8px; border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-form select { box-sizing:border-box; max-width:100%; margin:0; font:inherit; font-size:.85rem; padding:4px 6px; border-radius:8px;
      border:1px solid var(--divider-color, #ddd); background:var(--card-background-color, #fff); color:var(--primary-text-color, #212121); }
    .pebs-wg .pebs-wg-zeile { display:flex; flex-wrap:wrap; align-items:center; gap:6px; }
    .pebs-wg .pebs-wg-auftrag { border:1px solid var(--divider-color, #ddd); border-radius:10px; padding:6px 10px; font-size:.88rem; line-height:1.4; }
    .pebs-wg .pebs-wg-auftrag.pebs-wg-neu { border-color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-q, .pebs-wg .pebs-wg-a { display:flex; align-items:flex-start; gap:8px; }
    .pebs-wg .pebs-wg-q > div, .pebs-wg .pebs-wg-a > div { min-width:0; flex:1; }
    .pebs-wg .pebs-wg-a { margin-top:6px; padding-top:6px; border-top:1px dashed var(--divider-color, #ddd); }
    .pebs-wg .pebs-wg-q > ha-icon, .pebs-wg .pebs-wg-a > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:1px 0 0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-a > ha-icon { color:var(--primary-color, #03a9f4); }
    .pebs-wg .pebs-wg-text { white-space:pre-line; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-zeile { margin-top:4px; }
    .pebs-wg .pebs-wg-auftrag .pebs-wg-form.pebs-wg-antwort { margin-top:6px; }
    .pebs-wg .pebs-wg-erl { display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin-top:6px; padding:4px 8px; border-radius:8px;
      font-size:.85rem; line-height:1.35; background:rgba(67, 160, 71, .1); }
    .pebs-wg .pebs-wg-erl > span { flex:1; min-width:160px; overflow-wrap:anywhere; }
    .pebs-wg .pebs-wg-erl > ha-icon { --mdc-icon-size:18px; width:18px; height:18px; display:inline-flex; flex:none; margin:0; color:var(--success-color, #43a047); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler { background:rgba(219, 68, 55, .08); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-fehler > ha-icon { color:var(--error-color, #db4437); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck { background:transparent; padding-left:0; color:var(--secondary-text-color, #727272); }
    .pebs-wg .pebs-wg-erl.pebs-wg-erl-zurueck > ha-icon { color:inherit; }
    @media print { .pebs-wg { display:none !important; } }`;
  // ------------------------------------------------------------------ Ende „Weitergeben“

  // ------------------------------------------------------------------ Verbund (gleich in allen peBs-Karten)
  // peBs-Verbund: Unter jedem Eintrag (Meldung, Hinweis, Aufgabe, Frage …) steht eingeklappt eine Kurzzeile „Dazu in
  // anderen Integrationen: …“ – was die Zentrale im peBs Assistenten (Dienst zusammenhang, ab Assistent 1.69.0) zu
  // diesem Eintrag in den anderen peBs-Integrationen findet: dieselbe Sache dort (mit Stand), Buchungen, Bestellungen,
  // Dokumente, Mails, Claude-Fragen und Aufgaben. Antippen klappt alles auf, „Öffnen“ springt zum Eintrag. Wurde
  // dieselbe Sache woanders erledigt, steht darunter „Erledigt in … am …“. Ohne die Zentrale fehlt die Zeile; findet
  // sie nichts, auch.
  // Karte: PebsVerbund.html(karte, { herkunft, id, schluessel, bezuege }) gibt die Zeile als HTML zurück – herkunft =
  // Domain der Integration, id = Kennung des Eintrags dort, schluessel = Schlüssel aus „Weitergeben“
  // (PebsWeitergeben.schluessel, daran hängen Claude-Fragen und Aufgaben), bezuege = Liste „art:wert“ (buchung:…,
  // vertrag:…, bestellnr:…, vertragsnr:…, paperless:…, mail:…; Beschreibung in docs/verbund.md im Repo
  // peBs-Assistent). Die Kurzzeilen aller gezeigten Einträge holt der Baustein gesammelt mit einem Aufruf kurz nach
  // dem Zeichnen (gemerkt PebsVerbund.MERKEN_MS), das Aufgeklappte beim Antippen. Er zeichnet nur seine eigene Zeile
  // neu – die Karte muss dafür nichts tun. Klicks fängt er an this.shadowRoot ab (Erfassungsphase).
  class PebsVerbund {
    static html(karte, e) {
      if (!karte || !e || !e.herkunft || !e.id || !PebsVerbund.da(karte)) return "";
      const k = PebsVerbund.schluessel(e);
      PebsVerbund.eintraege.set(k, {
        herkunft: String(e.herkunft), id: String(e.id), schluessel: e.schluessel ? String(e.schluessel) : "",
        bezuege: (Array.isArray(e.bezuege) ? e.bezuege : []).map(String).slice(0, 80),
      });
      PebsVerbund.binden(karte);
      PebsVerbund.planen(karte, k);
      return `<div class="pebs-vb" data-pebs-vb="${k}">${PebsVerbund.zeile(k)}</div>`;
    }

    static da(karte) {
      const s = karte && karte._hass && karte._hass.services;
      return !!(s && s.pebs_assistent && s.pebs_assistent.zusammenhang);
    }

    static schluessel(e) {
      const s = `${e.herkunft}|${e.id}`;
      let h = 0x811c9dc5;
      for (let i = 0; i < s.length; i += 1) {
        h ^= s.charCodeAt(i);
        h = Math.imul(h, 0x01000193) >>> 0;
      }
      return `v${h.toString(36)}`;
    }

    // Kurzzeile (zugeklappt) bzw. alles (aufgeklappt)
    static zeile(k) {
      const esc = PebsVerbund.esc;
      const r = PebsVerbund.cache.get(k);
      if (!r || !r.daten) return "";
      const d = r.daten;
      const erledigt = d.erledigt && d.erledigt.text
        ? `<div class="pebs-vb-erledigt"><ha-icon icon="mdi:check-circle-outline"></ha-icon><span>${esc(d.erledigt.text)}</span></div>` : "";
      if (!d.anzahl) return erledigt;
      const auf = PebsVerbund.offen.has(k);
      const kopf = `<div class="pebs-vb-kopf" data-pebs-vb-auf="${k}" role="button" tabindex="0" title="${auf ? "Zuklappen" : "Alles zeigen, was die anderen peBs-Integrationen dazu wissen"}">`
        + `<ha-icon icon="mdi:link-variant"></ha-icon><span><b>Dazu in anderen Integrationen:</b> ${esc(d.kurz || `${d.anzahl} Treffer`)}</span>`
        + `<ha-icon class="pebs-vb-pfeil" icon="mdi:chevron-${auf ? "up" : "down"}"></ha-icon></div>`;
      return kopf + erledigt + (auf ? `<div class="pebs-vb-inhalt">${PebsVerbund.voll(k)}</div>` : "");
    }

    static voll(k) {
      const esc = PebsVerbund.esc;
      const r = PebsVerbund.cache.get(k);
      const v = r && r.voll;
      if (!v) return `<div class="pebs-vb-klein">${r && r.vollFehler ? esc(r.vollFehler) : "Wird geladen …"}</div>`;
      const gruppen = v.gruppen || [];
      if (!gruppen.length) return `<div class="pebs-vb-klein">Nichts mehr gefunden.</div>`;
      return gruppen.map((g) => `<div class="pebs-vb-gruppe"><div class="pebs-vb-gname">${g.icon ? `<ha-icon icon="${esc(g.icon)}"></ha-icon>` : ""}${esc(g.name || g.domain || "")}</div>`
        + (g.treffer || []).map((t) => {
          const stand = t.status_text ? `<span class="pebs-vb-stand${t.status && t.status !== "offen" ? " zu" : ""}">${esc(t.status_text)}</span>` : "";
          const link = t.link && t.link.pfad ? `<a href="#" data-pebs-vb-link="${esc(t.link.pfad)}" title="Dort öffnen">Öffnen</a>` : "";
          return `<div class="pebs-vb-treffer"><div class="pebs-vb-titel">${esc(t.titel || "")}${stand}${link}</div>${t.text ? `<div class="pebs-vb-text">${esc(t.text)}</div>` : ""}</div>`;
        }).join("") + "</div>").join("");
    }

    // Kurzzeilen gesammelt holen: alle Einträge der Karte ohne frische Antwort mit einem Aufruf
    static planen(karte, k) {
      const r = PebsVerbund.cache.get(k);
      if (r && (r.laedt || Date.now() - r.zeit < PebsVerbund.MERKEN_MS)) return;
      PebsVerbund.wartend.add(k);
      PebsVerbund.karteZuletzt = karte;
      clearTimeout(PebsVerbund.uhr);
      PebsVerbund.uhr = setTimeout(() => PebsVerbund.laden(), 80);
    }

    static async laden() {
      const karte = PebsVerbund.karteZuletzt;
      const hass = karte && karte._hass;
      const keys = [...PebsVerbund.wartend].slice(0, 120);
      PebsVerbund.wartend.clear();
      if (!hass || typeof hass.callWS !== "function" || !keys.length) return;
      const liste = keys.map((k) => ({ ref: k, ...PebsVerbund.eintraege.get(k) })).filter((e) => e.herkunft);
      keys.forEach((k) => PebsVerbund.cache.set(k, { ...(PebsVerbund.cache.get(k) || {}), laedt: true, zeit: Date.now() }));
      let antwort = null;
      try {
        const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: liste }, return_response: true });
        antwort = (w && w.response && w.response.eintraege) || {};
      } catch (x) {
        antwort = {};
      }
      keys.forEach((k) => {
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, laedt: false, zeit: Date.now(), daten: antwort[k] || { anzahl: 0 }, voll: alt.voll && antwort[k] ? alt.voll : null });
        PebsVerbund.zeichnen(k);
      });
    }

    static async vollLaden(karte, k) {
      const hass = karte && karte._hass;
      const e = PebsVerbund.eintraege.get(k);
      if (!hass || !e) return;
      try {
        const w = await hass.callWS({ type: "call_service", domain: "pebs_assistent", service: "zusammenhang", service_data: { eintraege: [{ ref: k, ...e }], voll: true }, return_response: true });
        const d = w && w.response && w.response.eintraege && w.response.eintraege[k];
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, daten: d || alt.daten, voll: d || { gruppen: [] }, vollFehler: "", zeit: Date.now() });
      } catch (x) {
        const alt = PebsVerbund.cache.get(k) || {};
        PebsVerbund.cache.set(k, { ...alt, vollFehler: `Nicht geladen: ${x.message || x}` });
      }
      PebsVerbund.zeichnen(k);
    }

    // nur die eigene Zeile neu zeichnen – in allen Karten, die sie zeigen
    static zeichnen(k) {
      for (const karte of PebsVerbund.karten) {
        const w = karte.shadowRoot;
        if (!w || typeof w.querySelectorAll !== "function") continue;
        w.querySelectorAll(`[data-pebs-vb="${k}"]`).forEach((el) => { el.innerHTML = PebsVerbund.zeile(k); });
      }
    }

    static binden(karte) {
      PebsVerbund.karten.add(karte);
      const w = karte.shadowRoot;
      if (!w || typeof w.addEventListener !== "function") return;
      if (!w.__pebsVbBlatt) {
        try {
          w.__pebsVbBlatt = new CSSStyleSheet();
          w.__pebsVbBlatt.replaceSync(PebsVerbund.STIL);
        } catch (x) {
          w.__pebsVbBlatt = "ohne";
        }
      }
      if (w.__pebsVbBlatt !== "ohne" && Array.isArray(w.adoptedStyleSheets) && !w.adoptedStyleSheets.includes(w.__pebsVbBlatt)) {
        try {
          w.adoptedStyleSheets = [...w.adoptedStyleSheets, w.__pebsVbBlatt];
        } catch (x) {
          /* ohne eigenen Stil */
        }
      }
      if (w.__pebsVbAn) return;
      w.__pebsVbAn = true;
      const handeln = (ev) => {
        const t = ev.target && ev.target.closest ? ev.target : null;
        if (!t) return;
        const link = t.closest("[data-pebs-vb-link]");
        const auf = link ? null : t.closest("[data-pebs-vb-auf]");
        if (!link && !auf) return;
        if (ev.type === "keydown" && ev.key !== "Enter" && ev.key !== " ") return;
        ev.preventDefault();
        ev.stopPropagation();
        if (link) {
          PebsVerbund.navigieren(link.dataset.pebsVbLink);
          return;
        }
        const k = auf.dataset.pebsVbAuf;
        if (PebsVerbund.offen.has(k)) PebsVerbund.offen.delete(k);
        else {
          PebsVerbund.offen.add(k);
          const r = PebsVerbund.cache.get(k);
          if (!r || !r.voll) PebsVerbund.vollLaden(karte, k);
        }
        PebsVerbund.zeichnen(k);
      };
      w.addEventListener("click", handeln, true);
      w.addEventListener("keydown", handeln, true);
    }

    static navigieren(pfad) {
      if (!pfad) return;
      window.history.pushState(null, "", pfad);
      window.dispatchEvent(new CustomEvent("location-changed", { detail: { replace: false } }));
    }

    // nach einer eigenen Antwort (Erledigt, Ignorieren …): Kurzzeilen neu holen
    static vergessen() {
      PebsVerbund.cache.clear();
    }

    static esc(s) {
      return String(s === null || s === undefined ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
    }
  }
  PebsVerbund.MERKEN_MS = 120000;
  PebsVerbund.eintraege = new Map(); // Schlüssel → { herkunft, id, schluessel, bezuege }
  PebsVerbund.cache = new Map(); // Schlüssel → { zeit, laedt, daten, voll, vollFehler }
  PebsVerbund.offen = new Set();
  PebsVerbund.wartend = new Set();
  PebsVerbund.karten = new Set();
  PebsVerbund.karteZuletzt = null;
  PebsVerbund.uhr = null;
  PebsVerbund.STIL = `.pebs-vb { margin:6px 0 0; font-size:.85rem; line-height:1.35; }
    .pebs-vb:empty { display:none; }
    .pebs-vb .pebs-vb-kopf { display:flex; align-items:flex-start; gap:6px; padding:5px 8px; border-radius:8px; cursor:pointer;
      border:1px dashed var(--divider-color, #ddd); color:var(--secondary-text-color, #727272); -webkit-user-select:none; user-select:none; }
    .pebs-vb .pebs-vb-kopf:hover { background:rgba(var(--rgb-primary-color, 3, 169, 244), .06); }
    .pebs-vb .pebs-vb-kopf:focus-visible { outline:2px solid var(--primary-color, #03a9f4); outline-offset:1px; }
    .pebs-vb .pebs-vb-kopf b { color:var(--primary-text-color, #212121); font-weight:600; }
    .pebs-vb .pebs-vb-kopf > span { flex:1; min-width:0; overflow-wrap:anywhere; }
    .pebs-vb ha-icon { --mdc-icon-size:16px; width:16px; height:16px; display:inline-flex; flex:none; margin:1px 0 0; }
    .pebs-vb .pebs-vb-kopf > ha-icon:first-child { color:var(--primary-color, #03a9f4); }
    .pebs-vb .pebs-vb-erledigt { display:flex; align-items:center; gap:6px; margin:4px 2px 0; color:var(--success-color, #43a047); font-size:.82rem; }
    .pebs-vb .pebs-vb-inhalt { margin:4px 0 0 10px; padding-left:10px; border-left:2px solid var(--divider-color, #ddd); display:flex; flex-direction:column; gap:8px; }
    .pebs-vb .pebs-vb-gname { display:flex; align-items:center; gap:5px; font-weight:600; font-size:.8rem; color:var(--secondary-text-color, #727272);
      text-transform:none; margin-bottom:2px; }
    .pebs-vb .pebs-vb-treffer { padding:3px 0; }
    .pebs-vb .pebs-vb-titel { display:flex; flex-wrap:wrap; align-items:baseline; gap:6px; color:var(--primary-text-color, #212121); overflow-wrap:anywhere; }
    .pebs-vb .pebs-vb-titel a { color:var(--primary-color, #03a9f4); text-decoration:none; font-size:.8rem; cursor:pointer; }
    .pebs-vb .pebs-vb-text { font-size:.8rem; color:var(--secondary-text-color, #727272); white-space:pre-line; overflow-wrap:anywhere; }
    .pebs-vb .pebs-vb-stand { font-size:.72rem; padding:0 6px; border-radius:8px; border:1px solid var(--warning-color, #ffa600); color:var(--warning-color, #ffa600); }
    .pebs-vb .pebs-vb-stand.zu { border-color:var(--success-color, #43a047); color:var(--success-color, #43a047); }
    .pebs-vb .pebs-vb-klein { font-size:.8rem; color:var(--secondary-text-color, #727272); }
    @media print { .pebs-vb { display:none !important; } }`;
  // ------------------------------------------------------------------ Ende „Verbund“


  // ------------------------------------------------------------------ Die Karte
  // ------------------------------------------------------------------ Auf- und Zuklappen (gleich in allen peBs-Karten)
  // Jeder aufklappbare Bereich (<details>) zeigt rechts in seiner Überschrift einen Doppelpfeil als Markierung: nach unten =
  // lässt sich aufklappen, nach oben = ist offen. Die ganze Zeile der Überschrift reagiert auf Tipp und Klick, ein Tipp auf
  // eine offene Überschrift klappt den Bereich wieder zu. Ist ein Bereich offen, steht an seinem Ende die Zeile „Zuklappen“
  // mit Doppelpfeil nach oben – auch sie reagiert auf ganzer Breite. Danach rollt die Überschrift wieder ins Bild, falls sie
  // nach oben hinausgeschoben war. Am Aufbau der Karte ändert sich nichts: Pfeil und Zeile unten sind reine Gestaltung
  // (::after), der Tipp auf die Zeile unten wird an der Wurzel abgefangen; die Karte erfährt das Zuklappen wie gewohnt über
  // „toggle“. Ausnehmen: <details data-pebs-klapp="aus"> (z. B. Menüs, die nur wie ein Aufklapp-Bereich gebaut sind).
  // Einbinden: PebsKlappen.anbinden(shadowRoot) – auch für Fenster mit eigener Wurzel; mehrfaches Anbinden schadet nicht.
  class PebsKlappen {
    static anbinden(wurzel) {
      if (!wurzel) return null;
      let k = PebsKlappen.gebunden.get(wurzel);
      if (!k) {
        k = new PebsKlappen(wurzel);
        PebsKlappen.gebunden.set(wurzel, k);
      }
      return k;
    }

    constructor(wurzel) {
      this.wurzel = wurzel;
      try {
        const blatt = new CSSStyleSheet();
        blatt.replaceSync(PebsKlappen.stil());
        wurzel.adoptedStyleSheets = [...(wurzel.adoptedStyleSheets || []), blatt];
      } catch (e) {
        return; // ältere Browser oder Tests ohne echtes DOM: ohne Pfeil und ohne Zeile unten
      }
      if (typeof wurzel.addEventListener !== "function") return;
      wurzel.addEventListener("click", (e) => this.klick(e));
    }

    // Ein Klick, der den Bereich selbst trifft (nicht seinen Inhalt), und zwar in der Zeile ganz unten
    klick(e) {
      const d = e.target;
      if (!d || d.localName !== "details" || !d.open || d.getAttribute("data-pebs-klapp") === "aus") return;
      if (!PebsKlappen.inZeileUnten(d, e.clientY)) return;
      e.preventDefault();
      d.open = false;
      const kopf = d.querySelector(":scope > summary") || d;
      const zeigen = () => {
        const r = kopf.getBoundingClientRect();
        const hoehe = window.innerHeight || document.documentElement.clientHeight;
        if (r.top < 64 || r.bottom > hoehe) kopf.scrollIntoView({ block: "center", behavior: "auto" });
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(zeigen);
      else zeigen();
    }

    static inZeileUnten(d, y) {
      const r = d.getBoundingClientRect();
      let hoehe = 40, rand = 0;
      try {
        const zeile = getComputedStyle(d, "::after"), eigen = getComputedStyle(d);
        const px = (v) => parseFloat(v) || 0;
        hoehe = (px(zeile.height) || 20) + px(zeile.paddingTop) + px(zeile.paddingBottom) + px(zeile.borderTopWidth);
        rand = px(eigen.paddingBottom) + px(eigen.borderBottomWidth);
      } catch (e) {
        /* dann mit den üblichen Maßen */
      }
      return y >= r.bottom - rand - hoehe - 1 && y <= r.bottom;
    }

    static pfeil(pfad) {
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="#8a8a8a" d="${pfad}"/></svg>`;
      return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
    }

    static stil() {
      const K = `details:not([data-pebs-klapp="aus"])`;
      const runter = PebsKlappen.pfeil("M16.59,5.59L18,7L12,13L6,7L7.41,5.59L12,10.17L16.59,5.59M16.59,11.59L18,13L12,19L6,13L7.41,11.59L12,16.17L16.59,11.59Z");
      const hoch = PebsKlappen.pfeil("M7.41,18.41L6,17L12,11L18,17L16.59,18.41L12,13.83L7.41,18.41M7.41,12.41L6,11L12,5L18,11L16.59,12.41L12,7.83L7.41,12.41Z");
      return `
        ${K} > summary { cursor: pointer; list-style: none; position: relative; box-sizing: border-box; padding-right: 30px;
          min-height: 28px; -webkit-tap-highlight-color: transparent; }
        ${K} > summary::-webkit-details-marker { display: none; }
        ${K} > summary::marker { content: ""; }
        ${K} > summary::after { content: ""; position: absolute; right: 4px; top: 50%; width: 22px; height: 22px;
          margin: -11px 0 0; padding: 0; border: 0; transform: none; background: ${runter} center / 22px 22px no-repeat; }
        ${K}[open] > summary::after { background-image: ${hoch}; }
        ${K}[open]::after { content: "Zuklappen"; display: block; box-sizing: content-box; height: 20px; line-height: 20px;
          margin: 8px 0 0; padding: 10px 30px 10px 4px; border-top: 1px solid var(--divider-color, rgba(127, 127, 127, 0.3));
          color: var(--secondary-text-color, #727272); font-size: 13px; font-weight: 400; text-align: left; cursor: pointer;
          background: ${hoch} right 4px center / 22px 22px no-repeat; -webkit-tap-highlight-color: transparent; }
      `;
    }
  }
  PebsKlappen.gebunden = new WeakMap();
  // ------------------------------------------------------------------ Ende „Auf- und Zuklappen“

  // ------------------------------------------------------------------ Fragezeichen und Zahnrad (gleich in allen peBs-Karten)
  // Über der Karte steht rechts außen eine schmale Zeile mit zwei Zeichen: Fragezeichen = Erklärungen (grün umrandet),
  // Zahnrad = Einstellungen (blau umrandet). Nur die Zeichen öffnen (nicht die Zeile, kein Pfeil nach unten); der Bereich
  // geht direkt darunter auf und schiebt die Karte nach unten. Oben und unten hat er je eine Zeile in der Rahmenfarbe mit
  // Pfeil nach oben, die auf ganzer Breite schließt. Die Erklärungen sind nach Abschnitten gegliedert (Balken über die
  // ganze Breite): „Zu den Einstellungen“ (nur solange sie offen sind), „Zum Reiter …“ (nur der gerade offene), „Allgemein“.
  // Muster: peBs FRITZ!Box-Infos 1.14.0 (Wünsche des Nutzers vom 30.12.2026); Stand des Bausteins: 30.12.2026.
  //
  // Einbinden (Karten, die alles neu zeichnen – shadowRoot.innerHTML = …):
  //   direkt nach dem Zeichnen, vor dem Anbinden der Klicks:
  //     PebsLeiste.zeichnen(this, { hilfe: () => [[titel, html], …], einst: () => html, geaendert: bool, neu: () => this._render() });
  //   hilfe  – Abschnitte der Erklärungen; leere fallen weg. Fehlt hilfe, gibt es kein Fragezeichen.
  //   einst  – eigene Einstellungen der Karte als HTML (wird in den blauen Bereich gesetzt). Fehlt einst, zeigt die Karte
  //            das Zahnrad nur, wenn „peBs Menü-Zahlen“ Schalter für sie hat (es fragt dann pebsEinstellungenPlatz() ab).
  //   einstHilfe – Erklärung zu den Einstellungen (HTML), steht bei offenen Einstellungen als erster Abschnitt.
  //   geaendert – oranger Punkt am Zahnrad (nicht gespeicherte Änderungen).
  //   schonen – true: Erklärungen und Einstellungen nur bei Änderung neu setzen, die Einstellungen nie, während darin
  //            getippt wird (für Karten, die nur Teile neu zeichnen und ihre Klicks an der Wurzel abfangen).
  //   neu    – zeichnet die Karte neu, wenn ein Bereich auf- oder zugeht. Fehlt neu (Karten, die ihr Gerüst nur einmal bauen),
  //            zeichnet nur der Baustein seine Zeile und Bereiche neu.
  //   In der Karte außerdem: pebsEinstellungenPlatz() { return PebsLeiste.platz(this); }
  // Der Baustein hält seine Zeile und die beiden Bereiche in einem eigenen Knoten und setzt ihn nach jedem Zeichnen wieder
  // an den Anfang – so überleben die Schalter von „peBs Menü-Zahlen“ das Neuzeichnen. Offen/zu merkt er sich selbst:
  // PebsLeiste.offen(karte, "einst" | "hilfe") und PebsLeiste.oeffnen(karte, name, auf = true, zeichnen = true).
  class PebsLeiste {
    static stand(karte) {
      return (karte._pl ||= { hilfe: false, einst: false, mz: 0, knoten: null, opt: {}, gebunden: false });
    }

    static offen(karte, name) { return !!PebsLeiste.stand(karte)[name === "hilfe" ? "hilfe" : "einst"]; }

    static oeffnen(karte, name, auf = true, zeichnen = true) {
      const p = PebsLeiste.stand(karte), n = name === "hilfe" ? "hilfe" : "einst";
      if (p[n] === !!auf) return;
      p[n] = !!auf;
      if (!zeichnen) return;
      if (typeof p.opt.neu === "function") p.opt.neu(); else PebsLeiste.zeichnen(karte, p.opt); // ohne „neu“ zeichnet nur der Baustein neu
    }

    // Für „peBs Menü-Zahlen“ (ab 2.14.0): Platz für seine Schalter, solange die Einstellungen offen sind
    static platz(karte) {
      const p = PebsLeiste.stand(karte), neu = !PebsLeiste.mzDa(p);
      p.mz = Date.now();
      if (neu && p.knoten) PebsLeiste.leiste(karte); // jetzt ist bekannt, dass es Schalter gibt: Zahnrad zeigen
      return p.einst && p.knoten ? p.knoten.querySelector("#pl-mz") : null;
    }

    static mzDa(p) { return Date.now() - p.mz < 20000; }

    static esc(s) { return String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }

    static bauen(karte) {
      const p = PebsLeiste.stand(karte);
      if (p.knoten) return p.knoten;
      const k = p.knoten = document.createElement("div");
      k.id = "pl";
      const zu = (name, icon, text) => `<div id="pl-${name}" class="pl pl-${name}" hidden><button type="button" class="pl-zu" data-pl="${name}-zu" title="${text} schließen"><ha-icon icon="${icon}"></ha-icon><span>${text}</span><i class="pl-version"></i><b>▴</b></button><div id="pl-${name}-inhalt" class="pl-inhalt"></div>${name === "einst" ? `<div id="pl-mz" class="pl-inhalt pl-mz"></div>` : ""}<button type="button" class="pl-zu unten" data-pl="${name}-zu" data-unten="1" title="${text} schließen"><b>▴</b>${text} schließen</button></div>`;
      k.innerHTML = `<style>${PebsLeiste.stil()}</style><div id="pl-leiste"></div>${zu("hilfe", "mdi:help-circle-outline", "Erklärungen")}${zu("einst", "mdi:cog-outline", "Einstellungen")}`;
      return k;
    }

    static binden(karte) {
      const p = PebsLeiste.stand(karte), w = karte.shadowRoot;
      if (p.gebunden || !w || typeof w.addEventListener !== "function") return;
      p.gebunden = true;
      w.addEventListener("click", (ev) => {
        const el = (ev.composedPath?.() || []).find((x) => x?.dataset?.pl);
        if (!el || !p.knoten?.contains(el)) return;
        ev.stopPropagation();
        const a = el.dataset.pl;
        if (a === "hilfe") PebsLeiste.oeffnen(karte, "hilfe", !p.hilfe);
        else if (a === "einst") PebsLeiste.oeffnen(karte, "einst", !p.einst);
        else if (a === "hilfe-zu" || a === "einst-zu") {
          PebsLeiste.oeffnen(karte, a.startsWith("hilfe") ? "hilfe" : "einst", false);
          // unten geschlossen: die Zeile mit den Zeichen wieder ins Bild holen (nur so weit wie nötig)
          if (el.dataset.unten) {
            const z = p.knoten.querySelector("#pl-leiste");
            if (typeof PebsPosition !== "undefined" && PebsPosition.zeigen) PebsPosition.zeigen(z);
          }
        }
      }, true);
    }

    static leiste(karte) {
      const p = PebsLeiste.stand(karte), o = p.opt, ziel = p.knoten.querySelector("#pl-leiste");
      const mitHilfe = typeof o.hilfe === "function", mitEinst = typeof o.einst === "function" || PebsLeiste.mzDa(p);
      if (!mitEinst && p.einst) p.einst = false;
      const html = !mitHilfe && !mitEinst ? "" : `<div class="pl-leiste">${mitHilfe ? `<button type="button" class="pl-knopf pl-k-hilfe${p.hilfe ? " an" : ""}" data-pl="hilfe" aria-expanded="${p.hilfe}" aria-label="Erklärungen" title="Erklärungen zu dem, was gerade offen ist"><ha-icon icon="mdi:help-circle-outline"></ha-icon></button>` : ""}${mitEinst ? `<button type="button" class="pl-knopf pl-k-einst${p.einst ? " an" : ""}" data-pl="einst" aria-expanded="${p.einst}" aria-label="Einstellungen" title="Einstellungen${o.geaendert ? " – nicht gespeicherte Änderungen" : ""}"><ha-icon icon="mdi:cog-outline"></ha-icon>${o.geaendert ? `<span class="pl-punkt">•</span>` : ""}</button>` : ""}</div>`;
      if (p.leisteHtml !== html) { ziel.innerHTML = html; p.leisteHtml = html; }
    }

    static zeichnen(karte, opt = {}) {
      const w = karte.shadowRoot;
      if (!w || typeof document === "undefined" || typeof w.insertBefore !== "function") return; // Tests ohne echtes DOM: ohne Zeile
      const p = PebsLeiste.stand(karte);
      p.opt = opt;
      const k = PebsLeiste.bauen(karte);
      PebsLeiste.binden(karte);
      if (w.firstChild !== k) w.insertBefore(k, w.firstChild);
      // Versionsnummer der Karte rechts in der Kopfzeile beider Bereiche (opt.version), statt unten in den Erklärungen
      k.querySelectorAll(".pl-version").forEach((v) => { const nr = opt.version || karte.pebsVersion; const s = nr ? `Version ${nr}` : ""; if (v.textContent !== s) v.textContent = s; });
      PebsLeiste.leiste(karte);
      const teil = (titel, html) => (html ? `<div class="pl-teil"><div class="pl-titel">${titel}</div>${html}</div>` : "");
      const hilfe = k.querySelector("#pl-hilfe"), einst = k.querySelector("#pl-einst");
      // zuerst die Einstellungen: Ihre Erklärung („Zu den Einstellungen“) kann dabei erst entstehen
      einst.hidden = !p.einst;
      const eigen = p.einst && typeof opt.einst === "function" ? opt.einst() || "" : "";
      const ziel = k.querySelector("#pl-einst-inhalt");
      // schonen: Bereich nur bei Änderung neu setzen und nie, während darin getippt wird (Karten, die nur Teile neu zeichnen)
      const aktiv = w.activeElement, tippt = opt.schonen && aktiv && ziel.contains(aktiv) && /^(INPUT|TEXTAREA|SELECT)$/.test(aktiv.tagName);
      if (!(opt.schonen && (tippt || p.einstHtml === eigen))) { ziel.innerHTML = eigen; p.einstHtml = eigen; }
      ziel.hidden = !eigen;
      const hilfeAuf = p.hilfe && typeof opt.hilfe === "function";
      hilfe.hidden = !hilfeAuf;
      const hilfeHtml = hilfeAuf
        ? (p.einst && opt.einstHilfe ? teil("Zu den Einstellungen", typeof opt.einstHilfe === "function" ? opt.einstHilfe() : opt.einstHilfe) : "")
          + (opt.hilfe() || []).filter(Boolean).map(([t, h]) => teil(t, h)).join("")
        : "";
      // schonen: Aufgeklapptes bleibt offen, solange sich der Text nicht ändert
      if (!(opt.schonen && p.hilfeHtml === hilfeHtml)) { k.querySelector("#pl-hilfe-inhalt").innerHTML = hilfeHtml; p.hilfeHtml = hilfeHtml; }
    }

    static stil() {
      const grund = "var(--card-background-color, var(--ha-card-background, #fff))";
      return `
        #pl { display: block; color: var(--primary-text-color); font-size: 14px; }
        .pl-leiste { display: flex; justify-content: flex-end; align-items: center; gap: 2px; min-height: 32px; padding: 0 8px; }
        .pl-knopf { position: relative; flex: none; display: flex; align-items: center; justify-content: center; width: 40px; height: 32px; padding: 0; border: 0; border-radius: 8px; background: none; color: var(--secondary-text-color); cursor: pointer; --mdc-icon-size: 20px; }
        .pl-knopf:hover, .pl-knopf:focus-visible { color: var(--primary-color); background: color-mix(in srgb, var(--primary-color) 10%, transparent); outline: none; }
        .pl-knopf.pl-k-einst.an { color: #1976d2; } .pl-knopf.pl-k-hilfe.an { color: var(--success-color, #43a047); }
        .pl-punkt { position: absolute; top: -2px; right: 4px; font-size: 20px; line-height: 1; color: var(--accent-color, #ff9800); }
        .pl { --pl-farbe: #1976d2; --pl-grund: color-mix(in srgb, var(--primary-text-color) 7%, ${grund}); --pl-kopf: color-mix(in srgb, var(--primary-text-color) 28%, ${grund});
          margin: 0 8px 8px; border: 2px solid var(--pl-farbe); border-radius: 12px; overflow: hidden; background: var(--pl-grund); color: var(--primary-text-color); }
        .pl[hidden], .pl-inhalt[hidden] { display: none; }
        .pl-hilfe { --pl-farbe: var(--success-color, #43a047); --pl-grund: color-mix(in srgb, var(--success-color, #43a047) 9%, ${grund}); --pl-kopf: color-mix(in srgb, var(--success-color, #43a047) 46%, ${grund}); }
        .pl-zu { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 26px; margin: 0; padding: 2px 12px; border: 0; border-radius: 0; background: var(--pl-farbe); font: inherit; font-size: 13px; font-weight: 600; color: #fff; cursor: pointer; text-align: left; --mdc-icon-size: 16px; }
        .pl-zu span { flex: 1; min-width: 0; } .pl-zu .pl-version { flex: none; font-style: normal; font-weight: 400; font-size: 12px; opacity: .9; } .pl-zu b { flex: none; font-size: 13px; padding: 0 6px; }
        .pl-zu.unten { justify-content: center; font-weight: 500; } .pl-zu.unten b { padding: 0 6px 0 0; }
        .pl-inhalt { padding: 6px 12px 8px; } .pl-mz:empty { display: none; } .pl-inhalt:not([hidden]) + .pl-mz { border-top: 1px solid var(--divider-color); }
        .pl-titel { margin: 10px -12px 4px; padding: 6px 12px; background: var(--pl-kopf); font-size: 12px; font-weight: 700; text-transform: uppercase; letter-spacing: .04em; color: var(--primary-text-color); }
        .pl-hilfe .pl-inhalt { padding-top: 0; } .pl-hilfe .pl-teil:first-child > .pl-titel { margin-top: 0; }
        .pl-einst #pl-einst-inhalt h3, .pl-einst #pl-einst-inhalt h4 { margin: 14px -12px 8px; padding: 6px 12px; background: var(--pl-kopf); font-size: 13.5px; font-weight: 700; display: flex; align-items: center; gap: 6px; }
        .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: -6px; }
        /* Einstellungen, die die Karte bisher als eigenen Kasten (.einst) in sich zeigte: ohne dessen Rahmen */
        #pl .pl-einst .einst { border: 0; border-radius: 0; padding: 0; margin: 0; background: none; }
        /* Einstellungen, die die Karte bisher als Fenster (.dialog) zeigte: hier ohne Kasten, Schatten und feste Breite */
        #pl .pl-einst .dialog { position: static; width: auto; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; overflow: visible; transform: none; animation: none; }
        /* … oder als Kasten in der Kopfzeile (.panel.settings mit eigener Überschrift .p-title) */
        #pl .pl-einst .panel { max-width: none; margin: 0; padding: 0; border: 0; border-radius: 0; box-shadow: none; background: none; }
        #pl .pl-einst .panel > .p-title:first-child { display: none; }
        /* Erklärungen als Zeilen – gleich, wie die Karte ihre zugeklappten Erklärungen baut (details.pebs-hilfe, .hilfe, .erkl …) */
        #pl .pl-hilfe details { margin: 0; padding: 0; border: 0; border-radius: 0; background: none; box-shadow: none; }
        #pl .pl-hilfe details + details { border-top: 1px solid color-mix(in srgb, var(--pl-farbe) 18%, transparent); }
        #pl .pl-hilfe details > summary { display: flex; align-items: center; gap: 6px; margin: 0; padding: 8px 0; font-size: 14px; font-weight: 400; color: var(--primary-text-color); cursor: pointer; list-style: none; }
        #pl .pl-hilfe details > summary::-webkit-details-marker { display: none; }
        #pl .pl-hilfe details > summary ha-icon { --mdc-icon-size: 18px; flex: none; color: var(--secondary-text-color); transform: none; }
        #pl .pl-hilfe details > summary .pebs-hilfe-pfeil, #pl .pl-hilfe details > summary .pfeil, #pl .pl-hilfe details > summary ha-icon[icon^="mdi:chevron"] { display: none; }
        #pl .pl-hilfe details > :not(summary) { font-size: 13.5px; line-height: 1.45; color: var(--primary-text-color); }
        #pl .pl-hilfe details ul { margin: 0; padding-left: 18px; display: flex; flex-direction: column; gap: 5px; }
        #pl .pl-hilfe details p { margin: 6px 0 0; }
        /* Aufklappbare Zeilen hinterlegt: zugeklappt grau, aufgeklappt oben und unten in der Farbe des Bereichs (hellgrün bzw. hellblau) */
        .pl { --pl-zeile: color-mix(in srgb, var(--primary-text-color) 9%, var(--pl-grund)); --pl-zeile-offen: color-mix(in srgb, var(--pl-farbe) 26%, var(--pl-grund)); }
        #pl .pl details > summary { background-color: var(--pl-zeile); }
        #pl .pl details[open] > summary, #pl .pl details[open]::after { background-color: var(--pl-zeile-offen); }
        #pl .pl details[open]::after { border-top: 0; color: var(--primary-text-color); }
        #pl .pl-hilfe details > summary { margin: 0 -12px; padding: 4px 42px 4px 12px; min-height: 0; }
        #pl .pl-hilfe details > summary::after { right: 12px; }
        #pl .pl-hilfe details[open]::after { margin: 10px -12px 0; padding: 2px 42px 2px 12px; background-position: right 12px center; }
        #pl .pl-einst details[open]::after { padding-top: 2px; padding-bottom: 2px; }
        /* Keine feinen Trennlinien zwischen den Abschnitten der Einstellungen: Die Überschriften-Balken trennen schon */
        #pl .pl-einst #pl-einst-inhalt section { border-top: 0; border-bottom: 0; margin: 0; padding: 0; }
        /* Kein Leerraum vor den Überschriften-Balken: oben direkt unter der Kopfzeile, dazwischen nur 6 px Luft zum Inhalt davor */
        #pl .pl-einst .pl-inhalt { padding-top: 0; }
        #pl .pl-einst #pl-einst-inhalt h3, #pl .pl-einst #pl-einst-inhalt h4 { margin-top: 6px; }
        #pl .pl-einst #pl-einst-inhalt > :first-child > h3:first-child, #pl .pl-einst #pl-einst-inhalt > :first-child > h4:first-child, #pl .pl-einst #pl-einst-inhalt > h3:first-child, #pl .pl-einst #pl-einst-inhalt > h4:first-child { margin-top: 0; }
        #pl .pl-einst #pl-einst-inhalt section > :last-child { margin-bottom: 0; }
        #pl .pl-einst #pl-einst-inhalt hr { display: none; }
        #pl .pl-hilfe details > :not(summary) { margin-top: 8px; }
        @media print { #pl { display: none; } }
      `;
    }
  }
  // ------------------------------------------------------------------ Ende „Fragezeichen und Zahnrad“

  class EinkaeufeKarte extends HTMLElement {
    constructor() {
      super();
      this.attachShadow({ mode: "open" });
      PebsPosition.anbinden(this.shadowRoot); // Angetipptes bleibt beim Neuzeichnen an seiner Stelle
      PebsKlappen.anbinden(this.shadowRoot); // Doppelpfeil und „Zuklappen“ an jeder aufklappbaren Zeile
      this._mk = new PebsMarkieren(this.shadowRoot, { tips: ".tip" });
      PebsLeeren.anbinden(this.shadowRoot); // ✕ zum Leeren in allen Eingabe- und Suchfeldern
      PebsAuswahl.anbinden(this.shadowRoot, 'select[data-f="kategorie"]'); // helles Feld mit Liste
      PebsAz.anbinden(this.shadowRoot); // Auswahllisten von A bis Z
      PebsAktualisieren.anbinden(this.shadowRoot); // animierter Aktualisieren-Knopf
      this._tab = "uebersicht";
      this._zeitraum = "monat";
      this._monate24 = false;
      this._offen = new Set(); // aufgeklappt: b:<Bon>, pr:<Produkt>, k:<Kategorie>, s:<Sorte>, einzeln (Preisvergleich)
      this._suche = { bons: "", produkte: "", vergleich: "" };
      this._bonFilter = "alle"; // alle | summe | ohne_buchung | aus
      this._bonKat = ""; // nur Bons mit dieser Kategorie
      this._bonLaden = ""; // nur Bons aus diesem Laden
      this._bonZeit = ""; // nur Bons aus diesem Zeitraum (Kennung wie _zeitraum)
      this._produktSort = "ausgaben";
      this._produktKat = "";
      this._produktOffen = ""; // Produkt mit ganzem Preisverlauf
      this._form = null; // { art: position | produkt | notiz, bon, key, id, werte }
      this._kontoWerte = {}; // Kategorie → getippte Kategorie im Konto
      this._einst = false;
      this._markiert = "";
      this._mehr = { bons: 60, produkte: 60 };
      this._signiert = {}; // Bon → { pfad, bis } (Kassenzettel aus Paperless ansehen)
      this._laedt = new Set(); // Bons, deren Positionen gerade geholt werden
      this._geholt = new Set(); // Bons, deren Positionen schon einmal von selbst geholt wurden
      this.shadowRoot.addEventListener("click", (e) => this._klick(e));
      this.shadowRoot.addEventListener("change", (e) => this._aenderung(e));
      this.shadowRoot.addEventListener("input", (e) => this._eingabe(e));
      this.shadowRoot.addEventListener("keydown", (e) => {
        if (e.key === "Enter" && e.target.matches?.("input[data-enter]")) {
          e.preventDefault();
          this.shadowRoot.querySelector(`[data-aktion="${CSS.escape(e.target.dataset.enter)}"]`)?.click();
        }
      });
      this.shadowRoot.addEventListener("pointermove", (e) => this._tipZeigen(e));
      this.shadowRoot.addEventListener("pointerleave", () => this._tipWeg(), true);
    }

    // Rückmeldung beim Speichern (Knopf blinkt, dann ✓ oder ✗)
    get _sp() {
      if (!this.__sp) this.__sp = new PebsSpeichern(this.shadowRoot);
      return this.__sp;
    }

    setConfig(c) {
      this._c = { titel: "Einkäufe", ...(c || {}) };
      if (TABS.some(([t]) => t === this._c.tab)) this._tab = this._c.tab;
      this._darstellen();
    }

    static getStubConfig() {
      return {};
    }

    getCardSize() {
      return 10;
    }

    getGridOptions() {
      return { columns: "full", rows: "auto", min_columns: 6 };
    }

    // ab 1.10.0: Reiter für die Fragen an Claude (Baustein „Weitergeben“ schickt ihn mit) und die orange Zahl je Eintrag –
    // Schlüssel wie bei PebsWeitergeben.knoepfe; ältere Fragen ohne Reiter zählen bei „Übersicht“
    pebsReiter() {
      return this._tab;
    }

    _cz(...ids) {
      return PebsWeitergeben.claudeZahl(this, PebsWeitergeben.claudeAnzahl(this, HERKUNFT, ...ids));
    }

    set hass(h) {
      const erst = !this._hass;
      this._hass = h;
      if (PebsWeitergeben.claudeNeu(this, h) && !erst && this._d) this._darstellen();
      const dunkel = !!h?.themes?.darkMode;
      if (dunkel !== this._dunkel) {
        this._dunkel = dunkel;
        if (!erst && this._d) this._darstellen();
      }
      if (erst) {
        this._laden();
        this._abonnieren();
      } else if (!this._abo) {
        const s = h.states?.["sensor.pebs_einkaeufe"]?.last_updated;
        if (s && s !== this._sensorStand) {
          this._sensorStand = s;
          this._neu();
        }
      }
    }

    connectedCallback() {
      // Sprung aus einer anderen peBs-Karte (Kontoauszüge, Assistent): ?pebs_einkauf=<Bon> bzw. ?pebs_produkt=<Produkt>
      if (!this._ortHoerer) this._ortHoerer = () => setTimeout(() => this._sprungLesen(), 0);
      window.addEventListener("location-changed", this._ortHoerer);
      window.addEventListener("popstate", this._ortHoerer);
      this._sprungLesen();
      if (this._hass && !this._abo) this._abonnieren();
      if (!this._ro && typeof ResizeObserver !== "undefined") {
        this._ro = new ResizeObserver(() => {
          const b = this.clientWidth;
          if (Math.abs(b - (this._breite || 0)) > 20) {
            this._breite = b;
            clearTimeout(this._roTimer);
            this._roTimer = setTimeout(() => this._zeichnen(), 150);
          }
        });
        this._ro.observe(this);
      }
    }

    disconnectedCallback() {
      if (this._ortHoerer) {
        window.removeEventListener("location-changed", this._ortHoerer);
        window.removeEventListener("popstate", this._ortHoerer);
      }
      if (this._abo) {
        this._abo.then((weg) => weg && weg()).catch(() => {});
        this._abo = null;
      }
      if (this._ro) {
        this._ro.disconnect();
        this._ro = null;
      }
    }

    _abonnieren() {
      if (this._abo || !this._hass?.connection?.subscribeMessage || !this.isConnected) return;
      this._abo = this._hass.connection.subscribeMessage(() => this._neu(), { type: `${DOMAIN}/abonnieren` });
      this._abo.catch(() => { this._abo = null; });
    }

    _neu() {
      clearTimeout(this._neuTimer);
      this._neuTimer = setTimeout(() => this._laden(true), 800);
    }

    async _dienst(dienst, daten = {}) {
      const r = await this._hass.callWS({ type: "call_service", domain: DOMAIN, service: dienst, service_data: daten, return_response: true });
      return r && r.response;
    }

    // hintergrund: neue Daten von Home Assistant, nicht vom Antippen – dann Markierung nicht zerstören
    async _laden(hintergrund = false) {
      if (!this._hass) return;
      if (!this._hass.services?.[DOMAIN]?.daten) {
        this._fehler = "Die Integration „peBs Einkäufe“ ist nicht eingerichtet (Einstellungen › Geräte & Dienste).";
        this._darstellen();
        return;
      }
      try {
        // aufgeklappte ältere Bons mit Positionen, das aufgeklappte Produkt mit ganzem Verlauf
        const ids = [...this._offen].filter((k) => k.startsWith("b:")).map((k) => k.slice(2)).slice(0, 20);
        this._d = await this._dienst("daten", { ...(ids.length ? { ids } : {}), ...(this._produktOffen ? { produkt: this._produktOffen } : {}) });
        this._fehler = null;
      } catch (e) {
        this._fehler = `Daten nicht lesbar: ${e.message || e}`;
      }
      if (!hintergrund) this._sprungLesen(false);
      if (hintergrund && this._beschaeftigt()) {
        this._nachholen(true);
        return;
      }
      this._darstellen();
    }

    // Positionen eines älteren Bons holen (daten liefert sie nur für die letzten Monate)
    async _ladeBon(bid) {
      if (this._laedt.has(bid) || !this._hass) return;
      this._laedt.add(bid);
      try {
        const r = await this._dienst("daten", { ids: [bid], nur_bons: true });
        const neu = (r?.bons || []).find((x) => x.id === bid);
        const i = (this._d?.bons || []).findIndex((x) => x.id === bid);
        if (neu && i >= 0) this._d.bons[i] = neu;
      } catch (e) {
        this._meldungSpaeter = `Artikel nicht lesbar: ${e.message || e}`;
      } finally {
        this._laedt.delete(bid);
      }
      this._darstellen();
    }

    _nachholen(start = false) {
      if (start) this._wartet = true;
      clearTimeout(this._nachholTimer);
      if (!this._wartet) return;
      if (this._beschaeftigt()) {
        this._nachholTimer = setTimeout(() => this._nachholen(), 2000);
        return;
      }
      this._wartet = false;
      this._darstellen();
    }

    _auswahl() {
      const s = this.shadowRoot.getSelection ? this.shadowRoot.getSelection() : document.getSelection();
      if (!s || s.type !== "Range" || !String(s).trim()) return null;
      const n = s.anchorNode;
      return !n || this.shadowRoot.contains(n) || n === this ? s : null;
    }

    _beschaeftigt() {
      return !!(this._auswahl() || this._mk.belegt());
    }

    _meldung(text, fehler = false) {
      const el = this.shadowRoot.querySelector(".meldung");
      if (!el) return;
      el.textContent = text;
      el.style.display = text ? "block" : "none";
      el.style.color = fehler ? "var(--error-color, #db4437)" : "";
      clearTimeout(this._meldungTimer);
      if (text) this._meldungTimer = setTimeout(() => { el.style.display = "none"; }, fehler ? 9000 : 5000);
    }

    // ------------------------------------------------------------------ Sprung aus anderen Karten
    _sprungLesen(zeichnen = true) {
      const q = new URLSearchParams(location.search);
      const bon = (q.get(PARAM) || "").trim().slice(0, 60);
      const produkt = (q.get(PARAM_PRODUKT) || "").trim().slice(0, 60);
      const schluessel = bon || produkt ? location.pathname + location.search : "";
      if (!schluessel || schluessel === this._sprungZuletzt || !this._d) return;
      this._sprungZuletzt = schluessel;
      if (bon) {
        const b = this._bon(bon);
        if (b) this._bonZeigen(bon, true);
        else this._meldungSpaeter = "Diesen Kassenzettel gibt es hier noch nicht – Claude liest ihn beim nächsten Lauf (Zahnrad › Quellen).";
      }
      if (produkt) {
        if (this._produkt(produkt)) this._produktZeigen(produkt, true);
        else this._meldungSpaeter = "Dieses Produkt gibt es hier nicht (mehr).";
      }
      if (zeichnen) this._darstellen();
    }

    // oben: Sprung aus einer anderen Karte – dann an den oberen Rand, sonst nur so weit, dass der Anfang zu sehen ist
    _bonZeigen(bid, oben = false) {
      this._tab = "bons";
      this._bonFilter = "alle";
      this._bonKat = "";
      this._bonLaden = "";
      this._bonZeit = "";
      this._suche.bons = "";
      this._offen.add(`b:${bid}`);
      this._markiert = `b:${bid}`;
      this._scrollZu = `b:${bid}`;
      this._scrollOben = oben;
      const i = this._bonsGefiltert().findIndex((b) => b.id === bid);
      if (i >= this._mehr.bons) this._mehr.bons = i + 20;
      if (!this._bon(bid)?.positionen && !this._geholt.has(bid)) {
        this._geholt.add(bid);
        this._ladeBon(bid);
      }
    }

    _produktZeigen(pid, oben = false) {
      this._tab = "produkte";
      this._suche.produkte = "";
      this._produktKat = "";
      this._offen.add(`pr:${pid}`);
      this._markiert = `pr:${pid}`;
      this._scrollZu = `pr:${pid}`;
      this._scrollOben = oben;
      const i = this._produkteGefiltert().findIndex((p) => p.id === pid);
      if (i >= this._mehr.produkte) this._mehr.produkte = i + 20;
      const p = this._produkt(pid);
      if (p && p.anzahl > (p.verlauf || []).length && this._produktOffen !== pid) {
        this._produktOffen = pid;
        this._laden();
      }
    }

    // ------------------------------------------------------------------ Ereignisse
    _klick(e) {
      const a = e.target.closest("[data-aktion]");
      if (!a) {
        this._tipWeg();
        return;
      }
      // Wer Text markiert (ziehen, doppelt klicken), will kopieren – Zeilen dann nicht auf- und zuklappen
      if (!a.matches("button, a, input, select, label") && (e.detail > 1 || this._auswahl())) return;
      const [art, wert, extra] = a.dataset.aktion.split("|");
      e.stopPropagation();
      if (a.tagName === "A") e.preventDefault();
      this[`_a_${art}`]?.(wert, extra, a);
    }

    _aenderung(e) {
      const el = e.target;
      if (el.dataset.f && this._form) {
        this._form.werte[el.dataset.f] = el.type === "checkbox" ? el.checked : el.value;
        if (el.dataset.neu) this._darstellen();
      } else if (el.dataset.pkat !== undefined) {
        this._produktKat = el.value;
        this._darstellen();
      } else if (el.dataset.kk) {
        this._kontoWerte[el.dataset.kk] = el.value;
      }
    }

    _eingabe(e) {
      const el = e.target;
      if (el.dataset.suche) {
        this._suche[el.dataset.suche] = el.value;
        clearTimeout(this._sucheTimer);
        this._sucheTimer = setTimeout(() => this._darstellen(), 250);
      } else if (el.dataset.f && this._form && el.type !== "checkbox") {
        this._form.werte[el.dataset.f] = el.value;
      } else if (el.dataset.kk) {
        this._kontoWerte[el.dataset.kk] = el.value;
      }
    }

    _tipZeigen(e) {
      const el = e.target.closest?.("[data-tip]");
      const tip = this.shadowRoot.querySelector(".tip");
      if (!tip) return;
      if (!el || !el.dataset.tip || e.pointerType === "touch") {
        tip.style.display = "none";
        return;
      }
      const karte = this.shadowRoot.querySelector("ha-card").getBoundingClientRect();
      tip.innerHTML = el.dataset.tip;
      tip.style.display = "block";
      const w = tip.offsetWidth;
      let x = e.clientX - karte.left + 12;
      if (x + w > karte.width - 6) x = e.clientX - karte.left - w - 12;
      tip.style.left = `${Math.max(4, x)}px`;
      tip.style.top = `${e.clientY - karte.top + 12}px`;
    }

    _tipWeg() {
      const tip = this.shadowRoot.querySelector(".tip");
      if (tip) tip.style.display = "none";
    }

    // ------------------------------------------------------------------ Daten
    _kats() { return this._d?.kategorien || []; }

    _kat(id) {
      return this._kats().find((k) => k.id === id) || { id, name: id || "–", icon: "mdi:help-circle-outline", bereich: "sonstiges", konto: "" };
    }

    _bereichFarbe(bereich) {
      const f = this._dunkel ? FARBEN_DUNKEL : FARBEN_HELL;
      return { lebensmittel: f[2], haushalt: f[0], sonstiges: f[3] }[bereich] || (this._dunkel ? GRAU_DUNKEL : GRAU_HELL);
    }

    _katFarbe(id) { return this._bereichFarbe(this._kat(id).bereich); }

    // Farbe je Laden (die häufigsten zuerst) – gleich in Preisverlauf und Legende
    _ladenFarbe(name) {
      if (!this._ladenReihe) {
        const alle = this._d?.statistik?.zeitraeume?.alle?.laeden || [];
        this._ladenReihe = [...alle].sort((a, b) => b.bons - a.bons).map((l) => l.laden);
      }
      const i = this._ladenReihe.indexOf(name);
      const f = this._dunkel ? FARBEN_DUNKEL : FARBEN_HELL;
      return i >= 0 && i < 7 ? f[i] : (this._dunkel ? GRAU_DUNKEL : GRAU_HELL);
    }

    _bons() { return this._d?.bons || []; }
    _bon(id) { return this._bons().find((b) => b.id === id); }
    _produkte() { return this._d?.statistik?.produkte || []; }
    _produkt(id) { return this._produkte().find((p) => p.id === id); }
    _zr(z = this._zeitraum) { return this._d?.statistik?.zeitraeume?.[z] || null; }
    _personText(n) { return n || "Familie"; }
    _haushalt() { return this._d?.haushalt || []; }

    _bonStimmt(b) { return !!(b.pruefung?.stimmt || b.summe_ok); }

    _lesen(id) { return this._d?.lesen?.[id] || null; }

    _lesenLaeuft(id) {
      const l = this._lesen(id);
      return !!l && ["geplant", "faellig", "laeuft"].includes(l.status);
    }

    _tageAlt(iso) {
      const h = Date.parse(this._d?.heute || new Date().toISOString().slice(0, 10));
      const t = Date.parse(iso || "");
      return Number.isFinite(t) ? Math.round((h - t) / 86400000) : 0;
    }

    _ohneBuchung(b) {
      return !!this._d?.kontoauszuege && !b.aus && b.karte > 0.005 && !b.buchung && this._tageAlt(b.datum) > 7;
    }

    _bonsGefiltert() {
      const z = this._bonZeit ? this._zr(this._bonZeit) : null;
      const s = this._suche.bons.trim();
      return this._bons().filter((b) => {
        if (this._bonFilter === "summe" && (b.aus || this._bonStimmt(b))) return false;
        if (this._bonFilter === "ohne_buchung" && !this._ohneBuchung(b)) return false;
        if (this._bonFilter === "aus" && !b.aus) return false;
        if (this._bonFilter === "doppelt" && !this._doppelt(b.id)) return false;
        if (this._bonKat && !(Math.abs(b.kategorien?.[this._bonKat] || 0) >= 0.005)) return false;
        if (this._bonLaden && b.haendler !== this._bonLaden) return false;
        if (z && !(b.datum >= z.von && b.datum <= z.bis)) return false;
        if (s) {
          const text = [b.haendler, b.filiale, datum(b.datum), b.datum, zahlF(b.summe, 2), b.notiz,
            ...(b.positionen || []).map((q) => `${q.name} ${q.sorte || ""} ${q.text}`)].join(" ");
          if (!passt(text, s)) return false;
        }
        return true;
      });
    }

    // ab 1.2.0: gleiche Kassenzettel (gleicher Laden, Tag und Betrag) – die Gruppe des Bons, der Vorschlag zuerst
    _doppelt(bid) {
      return (this._d?.doppelt || []).find((g) => Array.isArray(g) && g.includes(bid)) || null;
    }

    _produkteGefiltert() {
      const s = this._suche.produkte.trim();
      let liste = this._produkte().filter((p) => (!this._produktKat || p.kategorie === this._produktKat)
        && (!s || passt(`${p.name} ${p.sorte} ${this._kat(p.kategorie).name} ${(p.laeden || []).join(" ")}`, s)));
      const sort = {
        haeufig: (a, b) => b.anzahl - a.anzahl || b.summe_12m - a.summe_12m,
        teurer: (a, b) => (ok(b.aenderung) ? b.aenderung : -9) - (ok(a.aenderung) ? a.aenderung : -9),
        name: (a, b) => a.name.localeCompare(b.name, "de"),
        neu: (a, b) => (b.letzter || "").localeCompare(a.letzter || ""),
      }[this._produktSort];
      if (sort) liste = [...liste].sort(sort);
      return liste;
    }

    // ------------------------------------------------------------------ Darstellen
    // ab 1.17.0: Die Einstellungen stehen im blauen Bereich hinter dem Zahnrad über der Karte (Baustein PebsLeiste) –
    // this._einst liest und setzt, ob er offen ist.
    get _einst() { return PebsLeiste.offen(this, "einst"); }
    set _einst(auf) { PebsLeiste.oeffnen(this, "einst", !!auf, false); }
    pebsEinstellungenPlatz() { return PebsLeiste.platz(this); }
    get pebsVersion() { return VERSION; } // steht rechts in der Kopfzeile des grünen und des blauen Bereichs

    _darstellen() {
      if (this._mk.halten(() => this._darstellen())) return;
      const root = this.shadowRoot;
      if (!this._c) return;
      if (this._fehler && !this._d) {
        root.innerHTML = `<style>${STIL}</style><ha-card><div class="lade fehlertext">${esc(this._fehler)}</div></ha-card>`;
        return;
      }
      if (!this._d) {
        root.innerHTML = `<style>${STIL}</style><ha-card><div class="lade">Einkäufe werden geladen …</div></ha-card>`;
        return;
      }
      this._ladenReihe = null;
      // Fokus und Schreibmarke eines Felds über das Neuzeichnen retten
      const aktiv = root.activeElement;
      const ds = aktiv?.dataset || {};
      const sel = ds.f ? `[data-f="${CSS.escape(ds.f)}"]` : ds.suche ? `[data-suche="${CSS.escape(ds.suche)}"]`
        : ds.kk ? `[data-kk="${CSS.escape(ds.kk)}"]` : "";
      const fokus = sel ? { sel, a: aktiv.selectionStart, b: aktiv.selectionEnd } : null;
      let inhalt = "";
      try {
        this._plTeile = []; /* ab 1.17.0: Erklärungen sammeln, sie stehen hinter dem Fragezeichen */ inhalt = this._inhaltHtml();
      } catch (e) {
        inhalt = `<div class="fehlertext">Darstellung fehlgeschlagen: ${esc(e.message)}</div>`;
      }
      const st = this._d.stand || {};
      const zahl = { bons: (this._d.offen_beleg ?? this._d.offen_summe ?? 0) + (this._d.offen_doppelt || 0), produkte: this._d.offen_beleg === undefined ? this._d.offen_kategorie || 0 : 0 };
      PebsFeld.einsetzen(root, `<style>${STIL}</style><ha-card>
        <div class="kopf"><ha-icon icon="mdi:cart-outline"></ha-icon><div class="t">${esc(this._c.titel)}
          <div class="stand">${st.zeit ? pebsStand(st.zeit) : "noch nicht gelesen"}${st.laeuft ? " · wird gelesen …" : ""}</div></div>
          <button class="rund" data-aktion="aktualisieren" data-pebs-ak="${st.laeuft ? "laeuft" : ""}" title="Kassenzettel, Aufträge und Buchungen jetzt neu lesen" aria-label="Aktualisieren"><ha-icon icon="mdi:refresh"></ha-icon></button>
        </div>
        <div class="tabs" role="tablist">${((cz) => TABS.map(([t, name, icon]) => `<button role="tab" aria-selected="${this._tab === t}" class="${this._tab === t ? "an" : ""}" data-aktion="tab|${t}"><ha-icon icon="${icon}"></ha-icon>${name}${zahl[t] ? `<span class="zahl" title="${t === "bons" ? "Summe stimmt nicht oder doppelt" : "Kategorie unklar"}">${zahl[t]}</span>` : ""}${PebsWeitergeben.claudeZahl(this, cz[t])}</button>`).join(""))(PebsWeitergeben.claudeJeReiter(this, HERKUNFT, TABS.map((x) => x[0]), "uebersicht"))}</div>
        <div class="meldung" style="display:none"></div>
        <div class="inhalt">${inhalt}</div>
        <div class="tip"></div>
      </ha-card>`, fokus?.sel);
      // ab 1.17.0: Fragezeichen (Erklärungen) und Zahnrad (Einstellungen) über der Karte
      const plHilfe = this._plTeile || [];
      this._plTeile = null;
      PebsLeiste.zeichnen(this, {
        hilfe: () => [[`Zum Reiter „${esc((TABS.find((x) => x[0] === this._tab) || TABS[0])[1])}“`, plHilfe.filter(([k]) => k !== "allgemein").map((x) => x[1]).join("")], ["Allgemein", this._hilfeAllgemein()]],
        einst: () => { this._plTeile = []; try { const html = this._einstHtml(); this._plEinstHilfe = this._plTeile.map((x) => x[1]).join(""); return html; } finally { this._plTeile = null; } },
        einstHilfe: () => this._plEinstHilfe || "",
        neu: () => this._darstellen(),
      });
      if (fokus) {
        const el = root.querySelector(fokus.sel);
        if (el) {
          PebsFeld.setzen(root, el, fokus.a, fokus.b);
        }
      }
      if (this._meldungSpaeter) {
        this._meldung(this._meldungSpaeter);
        this._meldungSpaeter = "";
      }
      requestAnimationFrame(() => {
        this._zeichnen();
        if (this._scrollZu) {
          const ziel = root.querySelector(`[data-anker="${CSS.escape(this._scrollZu)}"]`);
          const oben = !!this._scrollOben;
          this._scrollZu = "";
          this._scrollOben = false;
          PebsPosition.zeigen(ziel, { oben });
        }
      });
    }

    _inhaltHtml() {
      const teile = [];
      teile.push(this._hinweiseHtml());
      if (this._tab === "bons") teile.push(this._bonsHtml());
      else if (this._tab === "produkte") teile.push(this._produkteHtml());
      else if (this._tab === "vergleich") teile.push(this._vergleichHtml());
      else if (this._tab === "kategorien") teile.push(this._kategorienHtml());
      else teile.push(this._uebersichtHtml());
      return teile.join("");
    }

    _hinweiseHtml() {
      const d = this._d;
      const h = [];
      const q = d.stand?.quellen || {};
      if (!d.assistent) {
        h.push(`<div class="hinweis offen"><ha-icon icon="mdi:alert-outline"></ha-icon><div><div class="t">peBs Assistent ab 1.51.0 nötig</div>Die Kassenzettel liest Claude über den peBs Assistenten. Bitte den Assistenten im Marketplace aktualisieren${q.assistent?.alt ? " – die eingerichtete Fassung kennt Kassenzettel noch nicht" : ""}.</div></div>`);
      }
      const doppelt = (d.doppelt || []).length;
      if (doppelt && ["uebersicht", "bons"].includes(this._tab) && this._bonFilter !== "doppelt") {
        h.push(`<div class="hinweis offen"><ha-icon icon="mdi:content-duplicate"></ha-icon><div><div class="t">${doppelt === 1 ? "Ein Kassenzettel ist" : `${doppelt} Kassenzettel sind`} wohl doppelt da</div>Gleicher Laden, Tag und Betrag – etwa Papierbon und eBon oder zweimal gescannt. Bis du entscheidest, zählen alle.
          <div class="knoepfe"><button class="k haupt" data-aktion="bonFilter|doppelt|tab"><ha-icon icon="mdi:content-duplicate"></ha-icon>Ansehen</button></div></div></div>`);
      }
      // ab 1.14.0: geprüft wird je Beleg – im Formular des peBs Assistenten (Grundregel: Eingaben nur noch dort)
      if (["uebersicht", "bons"].includes(this._tab) && (d.offen_beleg || 0) > 0) {
        h.push(`<div class="hinweis offen"><ha-icon icon="mdi:receipt-text-edit-outline"></ha-icon><div><div class="t">${d.offen_beleg === 1 ? "Ein Beleg ist" : `${d.offen_beleg} Belege sind`} noch zu prüfen</div>Claude konnte nicht alles zuordnen (Bezeichnung, Zuordnung oder Summe). Im peBs Assistenten steht dafür ein Formular mit dem Beleg daneben – unter „Zu tun“ › „Zu entscheiden“ › „Einkäufe: Beleg prüfen“.
          <div class="knoepfe"><button class="k haupt" data-aktion="entscheiden|beleg"><ha-icon icon="mdi:robot-outline"></ha-icon>Im Assistenten prüfen</button></div></div></div>`);
      }
      return h.join("");
    }

    _zeitraumChips() {
      return `<div class="chips">${ZEITRAEUME.map(([z, name]) => `<button class="${this._zeitraum === z ? "an" : ""}" data-aktion="zeitraum|${z}">${name}</button>`).join("")}</div>`;
    }

    _wartend() {
      return Object.entries(this._d?.lesen || {}).filter(([id, x]) => !this._bon(id) && ["geplant", "faellig", "laeuft"].includes(x.status)).length;
    }

    // ------------------------------------------------------------------ Übersicht
    _uebersichtHtml() {
      const d = this._d;
      const s = d.statistik || {};
      const teile = [this._hilfeAllgemein()];
      if (!s.anzahl_bons) {
        const warten = this._wartend();
        teile.push(`<div class="leer" style="text-align:left">
          <h3><ha-icon icon="mdi:receipt-text-plus-outline"></ha-icon>Noch keine Kassenzettel</h3>
          <p>Kassenzettel abfotografieren oder scannen und im <b>peBs Assistenten</b> hochladen (oder in den Import-Ordner bzw. nach Paperless legen). Claude liest beim nächsten Lauf jeden Artikel mit Preis, Menge und Kategorie.</p>
          ${warten ? `<p><b>${warten} Kassenzettel</b> warten schon auf Claude – sie kommen mit dem nächsten Lauf.</p>` : ""}
          <div class="knoepfe">${d.assistent ? `<button class="k haupt" data-aktion="hochladen"><ha-icon icon="mdi:upload"></ha-icon>Im Assistenten hochladen</button>` : ""}<button class="k" data-aktion="nachholen"><ha-icon icon="mdi:history"></ha-icon>Ältere aus Paperless nachholen</button></div></div>`);
        return teile.join("");
      }
      const z = this._zr() || { summe: 0, bons: 0, kategorien: [], laeden: [], personen: [] };
      const vergleich = { monat: "vormonat", jahr: "vorjahr" }[this._zeitraum];
      const vz = vergleich ? this._zr(vergleich) : null;
      const t = s.teuerung || {};
      const groesste = (z.kategorien || [])[0];
      teile.push(`<div class="leiste">${this._zeitraumChips()}</div>`);
      teile.push(`<div class="kpis">
        <div class="kpi"><div class="l">Ausgaben laut Kassenzettel</div><div class="w">${eur(z.summe)}</div><div class="s">${vz ? `${esc(ZEITRAEUME.find(([k]) => k === vergleich)[1])}: ${eur(vz.summe)}` : `${datumK(z.von)} – ${datumK(z.bis)}`}</div></div>
        <div class="kpi klickbar" data-aktion="bonsZeit|${this._zeitraum}"><div class="l">Kassenzettel</div><div class="w">${zahlF(z.bons)}</div><div class="s">Ø ${eur(z.schnitt_bon)} je Einkauf</div></div>
        <div class="kpi klickbar" data-aktion="tab|kategorien"><div class="l">Größte Kategorie</div><div class="w">${groesste ? esc(this._kat(groesste.id).name) : "–"}</div><div class="s">${groesste ? `${eur(groesste.summe)} · ${zahlF((groesste.anteil || 0) * 100)} %` : "noch nichts"}</div></div>
        <div class="kpi klickbar" data-aktion="teuerungZeigen"><div class="l">Meine Teuerung (1 Jahr)</div><div class="w ${ok(t.rate) ? (t.rate > 0 ? "plus" : "minus") : ""}">${ok(t.rate) ? pct(t.rate, 1) : "–"}</div><div class="s">${ok(t.rate) ? `aus ${t.produkte} Produkten` : `ab ${t.mindestens || 5} Produkten (jetzt ${t.produkte || 0})`}</div></div>
      </div>`);
      teile.push(`<h3><ha-icon icon="mdi:shape-outline"></ha-icon>Kategorien<span class="r">${esc(ZEITRAEUME.find(([k]) => k === this._zeitraum)[1])}</span></h3>`);
      teile.push(this._katBalkenHtml(z.kategorien || [], 8));
      teile.push(`<h3><ha-icon icon="mdi:chart-bar"></ha-icon>Je Monat<span class="r"><button class="link" data-aktion="monate24">${this._monate24 ? "12 Monate" : "24 Monate"}</button></span></h3>
        <div class="leg">${BEREICHE.map(([b, n]) => `<span><i style="background:${this._bereichFarbe(b)}"></i>${esc(n)}</span>`).join("")}</div>
        <div class="chart" data-chart="monate"></div>`);
      if ((z.laeden || []).length) {
        teile.push(`<h3><ha-icon icon="mdi:store-outline"></ha-icon>Läden<span class="r">${z.laeden.length}</span></h3>`);
        const max = Math.max(...z.laeden.map((l) => l.summe), 1);
        teile.push(z.laeden.slice(0, 8).map((l) => `<div class="zeile klickbar" data-aktion="bonsLaden|${esc(l.laden)}">
          <div class="n"><ha-icon icon="mdi:store-outline"></ha-icon>${esc(l.laden)}</div><div class="b">${eur(l.summe)}<small>${l.bons} Bon${l.bons === 1 ? "" : "s"}</small></div>
          <div class="balken"><div style="width:${(100 * l.summe / max).toFixed(1)}%;background:${this._ladenFarbe(l.laden)}"></div></div></div>`).join(""));
      }
      teile.push(this._teuerungHtml());
      return teile.join("");
    }

    // Balken je Kategorie (Tippen: Bons mit dieser Kategorie)
    _katBalkenHtml(liste, anzahl = 99, aktion = "katBons") {
      if (!liste.length) return `<div class="leer">In diesem Zeitraum keine Kassenzettel</div>`;
      const max = Math.max(...liste.map((k) => k.summe), 0.01);
      const offen = this._offen.has("katalle");
      const zeigen = offen ? liste : liste.slice(0, anzahl);
      let html = zeigen.map((k) => {
        const kat = this._kat(k.id);
        return `<div class="zeile klickbar" data-aktion="${aktion}|${k.id}">
          <div class="n"><ha-icon icon="${esc(kat.icon)}"></ha-icon>${esc(kat.name)}</div>
          <div class="b">${eur(k.summe)}<small>${ok(k.anteil) ? `${zahlF(k.anteil * 100)} %` : ""}</small></div>
          <div class="balken"><div style="width:${Math.max(0, (100 * k.summe) / max).toFixed(1)}%;background:${this._katFarbe(k.id)}"></div></div></div>`;
      }).join("");
      if (liste.length > anzahl) html += `<div class="knoepfe"><button class="k" data-aktion="katAlle"${offen ? "" : " data-pebs-weiter"}>${offen ? "Weniger zeigen" : `Alle ${liste.length} Kategorien`}</button></div>`;
      return html;
    }

    _teuerungHtml() {
      const t = this._d.statistik?.teuerung || {};
      const zeile = (x) => `<div class="tz klickbar" data-aktion="produkt|${esc(x.id)}" style="cursor:pointer">
        <div class="n">${esc(x.name)}</div><div class="w">${esc(wertText(x.alt, x.einheit))} → ${esc(wertText(x.neu, x.einheit))}</div>
        <div class="p ${x.aenderung > 0 ? "plus" : "minus"}">${pct(x.aenderung)}</div></div>`;
      const teurer = t.teurer || [];
      const billiger = t.billiger || [];
      const hk = this._hilfeK("teuerung", "So wird die Teuerung berechnet", [
        "Für jedes Produkt, das du in den letzten 3 Monaten gekauft hast, vergleicht die Karte den Preis mit dem Preis <b>desselben Produkts</b> etwa ein Jahr davor (± 2 Monate) – je kg, Liter oder Stück, Rabatte eingerechnet.",
        "Die <b>persönliche Teuerung</b> gewichtet jedes Produkt mit dem, was du in 12 Monaten dafür ausgegeben hast. Sie steht da, sobald mindestens 5 Produkte vergleichbar sind – also frühestens ein Jahr nach den ersten Kassenzetteln.",
        "Ein anderer Laden zählt mit: Wer die Milch jetzt beim Discounter statt im Supermarkt kauft, sieht das als günstiger.",
      ]);
      let html = `<h3 data-anker="teuerung"><ha-icon icon="mdi:trending-up"></ha-icon>Preise gegenüber dem Vorjahr${hk.knopf}</h3>${hk.text}`;
      if (!teurer.length && !billiger.length) {
        html += `<div class="leer">Noch kein Preis von vor einem Jahr – das kommt mit der Zeit${t.produkte ? "" : " (oder mit älteren Kassenzetteln aus Paperless)"}.</div>`;
        return html;
      }
      if (teurer.length) html += `<h4>Teurer geworden</h4>${teurer.slice(0, 6).map(zeile).join("")}`;
      if (billiger.length) html += `<h4>Günstiger geworden</h4>${billiger.slice(0, 6).map(zeile).join("")}`;
      return html;
    }

    // ------------------------------------------------------------------ Bons
    _bonsHtml() {
      const alle = this._bons();
      const n = {
        summe: alle.filter((b) => !b.aus && !this._bonStimmt(b)).length,
        ohne_buchung: alle.filter((b) => this._ohneBuchung(b)).length,
        aus: alle.filter((b) => b.aus).length,
        doppelt: alle.filter((b) => this._doppelt(b.id)).length,
      };
      const teile = [this._hilfe("bons", "So funktioniert's", [
        "<b>Jede Zeile des Belegs an ihrem Platz (neu in 1.15):</b> Im Belegformular des peBs Assistenten hat jede Artikelzeile des Belegs ihre eigene Zeile, in der Reihenfolge des Belegs – auch wenn Claude dort nur den Text oder nur den Preis lesen konnte. Eingetragen ist nur, was in genau dieser Zeile zu lesen war; der Rest steht leer und orange da („Preis fehlt“, „Bezeichnung fehlt“). Ein Text wird nie mit dem Preis einer anderen Zeile verbunden. Eine Zeile ohne Preis zählt hier mit 0 €, bis du ihn im Formular einträgst – so lange bleibt der Beleg offen. Unter „Zu entscheiden“ steht das Formular zugeklappt da und nennt nur, was fehlt.",
        "<b>Belegformular (neu in 1.14):</b> Jeder Beleg ist ein Formular im <b>peBs Assistenten</b> – Belegdatum, Zahlungsvermerk, Absender, Gesamtsumme, MwSt., Netto, Brutto und jede Zeile mit Stück, Einzelpreis, Gesamtpreis, Bezeichnung und wohin sie in der Auswertung gehört (suchen durch Tippen, „neu anlegen“ für eine eigene Kategorie). Kann Claude alles zuordnen, ist der Beleg von selbst abgeschlossen. Sonst steht er dort unter „Zu tun“ › „Zu entscheiden“ › „Einkäufe: Beleg prüfen“ mit dem Foto daneben, bis nichts mehr offen ist. <b>„Beleg bearbeiten“</b> im aufgeklappten Bon springt dorthin – auch bei abgeschlossenen, ändern geht jederzeit. Was du im Formular speicherst, überschreibt Claude nicht mehr (außer du lässt neu lesen).",
        "<b>Tags in Paperless (neu in 1.14):</b> Erst nach dem Abschließen bekommt der Beleg in Paperless seine Tags – aus den Zuordnungen seiner Zeilen (Lotto → „Lotto“, Tanken → „Auto“ und „Tanken Benzin“, Lebensmittel → „Lebensmittel“ …) – und verlässt dort den Posteingang. Fehlende Tags legt der peBs Assistent an.",
        "Jeder Kassenzettel mit seinen Artikeln. <b>Antippen</b> klappt ihn auf; ein Tipp auf einen Artikel ändert <b>Kategorie</b> und <b>für wen</b> er war – auf Wunsch für alle Käufe dieses Produkts.",
        "<b>Summe prüfen</b>: Ergeben die gelesenen Artikel nicht die Summe auf dem Bon, war wohl eine Zeile unleserlich. „Claude neu lesen lassen“ schickt den Bon mit den Seitenbildern noch einmal an Claude; „Summe so lassen“ nimmt ihn aus der Liste – der Rest bleibt dann in der Kategorie der Buchung.",
        "<b>Artikel ohne Namen</b> (neu in 1.3, erweitert in 1.4): Konnte Claude eine Zeile nicht lesen – oder fehlte beim Lesen Geld zur Summe –, steht der Betrag ohne Namen im Bon, ohne Produkt und nicht im Preisvergleich. Im peBs Assistenten unter „Zu entscheiden“ (oder hier: Artikel antippen) entscheidest du: <b>„Noch 1 × …“</b> zählt den Betrag zu einem Artikel des Bons mit genau diesem Stückpreis – meist hat Claude eine Menge wie „2 x“ übersehen; <b>Name und Kategorie</b> machen daraus einen eigenen Artikel; <b>Claude neu lesen lassen</b> schickt den Kassenzettel mit den Bildern noch einmal an Claude.",
        "<b>Wieder trennen</b> (neu in 1.4): Ein zugezählter Betrag steht beim Artikel als „inkl. … × von dir zugezählt“. Artikel antippen, „Wieder trennen“ – dann steht die Zeile ohne Namen wieder einzeln da.",
        "<b>Buchung</b>: peBs Kontoauszüge findet die Kartenzahlung zum Bon (gleicher Betrag, bis 7 Tage später) und teilt sie nach den Kategorien der Artikel auf. „Im Konto“ zeigt, wie. Bar Bezahltes hat keine Buchung – es zählt hier trotzdem mit.",
        "<b>Nicht mitzählen</b> nimmt einen Bon aus allen Auswertungen und aus der Aufteilung der Buchung (z. B. ein Bon, der doppelt gescannt wurde).",
        "<b>Doppelt?</b> (neu in 1.2): Haben zwei Kassenzettel denselben Laden, Tag und Betrag (bei Uhrzeit höchstens 15 Minuten auseinander), ist es wohl derselbe Einkauf – etwa Papierbon und eBon aus der App oder zweimal gescannt. Sie stehen unter „Doppelt?“ und im peBs Assistenten unter „Zu entscheiden“. Im aufgeklappten Bon wählst du: <b>diesen behalten</b> (die anderen zählen nicht mehr mit – auch nicht in der Aufteilung der Buchung und in der Kostenaufstellung) oder <b>verschiedene Einkäufe</b> (dann fragt keiner mehr). Bis dahin zählen alle.",
        "<b>Auswahl als helles Feld mit Liste (neu in 1.20):</b> Die Kategorie beim Bearbeiten eines Produkts ist ein helles Feld mit dem jetzigen Wert und einem Pfeil – wie „Gerätekategorie“ in der Geräteverwaltung. Antippen klappt direkt darunter die Liste auf, der jetzige Wert ist blau hinterlegt; bei langen Listen grenzt oben ein Suchfeld ein (die Tastatur geht erst auf, wenn du hineintippst). Eine Zeile antippen übernimmt den Wert, noch einmal aufs Feld tippen klappt ohne Änderung zu.",
        "<b>Auswahllisten von A bis Z (neu in 1.16):</b> Auswahllisten mit Namen – zum Beispiel Personen, Kategorien, Konten oder Gruppen – sind alphabetisch sortiert, ebenso die Vorschläge, die beim Tippen in einem Feld erscheinen. Umlaute stehen bei ihrem Grundbuchstaben (Ä bei A), Groß- und Kleinschreibung spielt keine Rolle. Einträge wie „alle“, „automatisch“ oder „bitte wählen“ bleiben oben, ein Eintrag zum Neuanlegen bleibt unten. Listen mit eigener Reihenfolge – Zeiträume, Jahre, Sortierung, Zustand, Einheiten – bleiben, wie sie sind.",
        "<b>✕ zum Leeren:</b> Steht in einem Such- oder Eingabefeld etwas, zeigt es rechts ein ✕ – in Suchfeldern immer, in den anderen Feldern, während du darin schreibst (am Rechner auch beim Darüberfahren). Ein Tipp darauf leert das Feld; ein Suchfeld leert sich, ohne dass die Tastatur aufgeht. Strg+Z holt den Text gleich danach zurück. Datum und Uhrzeit haben kein ✕.",
      ])];
      teile.push(`<div class="leiste"><div class="suche"><input type="search" data-suche="bons" placeholder="Laden, Datum, Betrag, Artikel …" value="${esc(this._suche.bons)}" aria-label="Kassenzettel suchen"></div></div>
        <div class="leiste"><div class="chips">
          <button class="${this._bonFilter === "alle" ? "an" : ""}" data-aktion="bonFilter|alle">Alle</button>
          ${n.summe || this._bonFilter === "summe" ? `<button class="${this._bonFilter === "summe" ? "an" : ""}" data-aktion="bonFilter|summe"><ha-icon icon="mdi:receipt-text-remove-outline"></ha-icon>Summe prüfen (${n.summe})</button>` : ""}
          ${n.ohne_buchung || this._bonFilter === "ohne_buchung" ? `<button class="${this._bonFilter === "ohne_buchung" ? "an" : ""}" data-aktion="bonFilter|ohne_buchung"><ha-icon icon="mdi:bank-off-outline"></ha-icon>Ohne Buchung (${n.ohne_buchung})</button>` : ""}
          ${n.doppelt || this._bonFilter === "doppelt" ? `<button class="${this._bonFilter === "doppelt" ? "an" : ""}" data-aktion="bonFilter|doppelt"><ha-icon icon="mdi:content-duplicate"></ha-icon>Doppelt? (${n.doppelt})</button>` : ""}
          ${n.aus || this._bonFilter === "aus" ? `<button class="${this._bonFilter === "aus" ? "an" : ""}" data-aktion="bonFilter|aus"><ha-icon icon="mdi:eye-off-outline"></ha-icon>Nicht mitgezählt (${n.aus})</button>` : ""}
        </div></div>`);
      const aktiv = [
        this._bonKat ? [`Kategorie: ${this._kat(this._bonKat).name}`, "kat"] : null,
        this._bonLaden ? [`Laden: ${this._bonLaden}`, "laden"] : null,
        this._bonZeit ? [`Zeitraum: ${(ZEITRAEUME.find(([k]) => k === this._bonZeit) || ["", this._bonZeit])[1]}`, "zeit"] : null,
      ].filter(Boolean);
      if (aktiv.length) teile.push(`<div class="leiste"><div class="chips">${aktiv.map(([t, k]) => `<button class="an" data-aktion="bonFilterWeg|${k}" title="Filter entfernen">${esc(t)} ✕</button>`).join("")}</div></div>`);
      const liste = this._bonsGefiltert();
      if (!liste.length) {
        teile.push(`<div class="leer">${alle.length ? "Keine passenden Kassenzettel." : "Noch keine Kassenzettel – im peBs Assistenten hochladen."}</div>`);
        return teile.join("");
      }
      const summe = liste.filter((b) => !b.aus).reduce((a, b) => a + (this._bonKat ? (b.kategorien?.[this._bonKat] || 0) : b.summe), 0);
      teile.push(`<div class="klein">${liste.length} Kassenzettel · ${this._bonKat ? `davon ${esc(this._kat(this._bonKat).name)}` : "zusammen"} ${eur(summe)}</div>`);
      let monat = "";
      const zeigen = liste.slice(0, this._mehr.bons);
      for (const b of zeigen) {
        const m = (b.datum || "").slice(0, 7);
        if (m !== monat) {
          monat = m;
          const imMonat = liste.filter((x) => (x.datum || "").slice(0, 7) === m && !x.aus);
          const ms = imMonat.reduce((a, x) => a + (this._bonKat ? (x.kategorien?.[this._bonKat] || 0) : x.summe), 0);
          teile.push(`<div class="monat"><span>${m ? esc(monatL(m)) : "ohne Datum"}</span><span>${eur(ms)} · ${imMonat.length}</span></div>`);
        }
        teile.push(this._bonZeileHtml(b));
      }
      if (liste.length > zeigen.length) teile.push(`<div class="knoepfe"><button class="k" data-aktion="mehr|bons" data-pebs-weiter>Weitere ${Math.min(60, liste.length - zeigen.length)} von ${liste.length - zeigen.length} zeigen</button></div>`);
      return teile.join("");
    }

    _bonZeileHtml(b) {
      const offen = this._offen.has(`b:${b.id}`);
      const marken = [];
      if (b.aus) marken.push(`<span class="marke"><ha-icon icon="mdi:eye-off-outline"></ha-icon>${b.doppelt_auto ? "Dublette – von selbst aussortiert" : b.doppelt_von ? "doppelt – zählt nicht" : "zählt nicht"}</span>`);
      if (this._doppelt(b.id)) marken.push(`<span class="marke orange" title="Gleicher Laden, Tag und Betrag wie ein anderer Kassenzettel"><ha-icon icon="mdi:content-duplicate"></ha-icon>doppelt?</span>`);
      if (!b.aus && !this._bonStimmt(b)) marken.push(`<span class="marke rot"><ha-icon icon="mdi:alert-outline"></ha-icon>Summe prüfen</span>`);
      if (this._lesenLaeuft(b.id)) marken.push(`<span class="marke blau"><ha-icon icon="mdi:robot-outline"></ha-icon>Claude liest neu</span>`);
      if (b.buchung) marken.push(`<span class="marke gruen" title="Buchung in peBs Kontoauszüge gefunden"><ha-icon icon="mdi:bank-check"></ha-icon>${b.buchung.aufgeteilt ? "aufgeteilt" : "Buchung"}</span>`);
      else if (this._ohneBuchung(b)) marken.push(`<span class="marke orange" title="Noch keine passende Kartenzahlung in peBs Kontoauszüge"><ha-icon icon="mdi:bank-off-outline"></ha-icon>keine Buchung</span>`);
      if (b.bar > 0.005) marken.push(`<span class="marke"><ha-icon icon="mdi:cash"></ha-icon>bar</span>`);
      if (b.gutschein > 0.005) marken.push(`<span class="marke"><ha-icon icon="mdi:ticket-percent-outline"></ha-icon>Gutschein</span>`);
      if (b.person) marken.push(`<span class="marke"><ha-icon icon="mdi:account-outline"></ha-icon>${esc(b.person)}</span>`);
      const kat = this._bonKat ? b.kategorien?.[this._bonKat] : null;
      return `<div class="eintrag ${this._markiert === `b:${b.id}` ? "markiert" : ""}" data-anker="b:${esc(b.id)}"><div class="zeile klickbar ${b.aus ? "aus" : ""}" data-aktion="bon|${esc(b.id)}" role="button" aria-expanded="${offen}">
        <div class="n"><ha-icon icon="mdi:receipt-text-outline"></ha-icon>${esc(b.haendler || "Unbekannter Laden")}${this._cz(`einkauf:bon:${b.id}`)}${b.filiale ? `<span class="klein"> · ${esc(b.filiale)}</span>` : ""}</div>
        <div class="b">${eur(b.summe)}${ok(kat) ? `<small>davon ${eur(kat)}</small>` : ""}</div>
        <div class="u">${esc(datum(b.datum))}${b.uhrzeit ? ` ${esc(b.uhrzeit)}` : ""} · ${b.anzahl} Artikel ${marken.join(" ")}</div>
      </div>${offen ? `<div class="det">${this._bonDetailHtml(b)}</div>` : ""}</div>`;
    }

    // ab 1.8.0: beide Kassenzettel mit ihren Artikeln direkt unter der Frage – was nur auf einem steht, ist orange
    _doppeltPaarHtml(gruppe) {
      const liste = gruppe.map((x) => this._bon(x)).filter(Boolean).slice(0, 4);
      const preis = (q) => Math.round((q.preis || 0) * 100);
      return `<div class="dub-paar">${liste.map((x) => {
        if (!x.positionen && !this._geholt.has(x.id)) {
          this._geholt.add(x.id);
          setTimeout(() => this._ladeBon(x.id), 0);
        }
        const rest = liste.filter((y) => y !== x && y.positionen).map((y) => y.positionen.map(preis));
        const zeilen = (x.positionen || []).map((q) => {
          const nur = rest.some((r) => {
            const i = r.indexOf(preis(q));
            if (i < 0) return true;
            r.splice(i, 1);
            return false;
          });
          return `<div class="dub-pos ${nur ? "nur" : ""}"><span>${esc(q.name)}</span><span>${eur(q.preis)}</span></div>`;
        });
        return `<div class="box"><b>${esc(x.titel || x.haendler)}</b><div class="klein">${x.uhrzeit ? `${esc(x.uhrzeit)} Uhr` : "ohne Uhrzeit"} · ${x.anzahl} Artikel · ${eur(x.summe)}</div>
          ${zeilen.length ? zeilen.join("") : `<div class="klein">${this._laedt.has(x.id) || !x.positionen ? "Artikel werden geholt …" : "Keine Artikel gelesen."}</div>`}
          ${x.dok || (x.paperless_id && this._hass?.user?.is_admin) ? `<div class="knoepfe"><button class="k" data-aktion="bonAnsehen|${esc(x.id)}"><ha-icon icon="mdi:file-document-outline"></ha-icon>Kassenzettel ansehen</button></div>` : ""}</div>`;
      }).join("")}</div>`;
    }

    _bonDetailHtml(b) {
      const d = this._d;
      const teile = [];
      const lesen = this._lesen(b.id);
      if (this._lesenLaeuft(b.id)) {
        teile.push(`<div class="hinweis"><ha-icon icon="mdi:robot-outline"></ha-icon><div>Claude liest diesen Kassenzettel ${lesen.status === "laeuft" ? "gerade" : "beim nächsten Lauf"} neu – mit den Seitenbildern aus Paperless.</div></div>`);
      } else if (lesen && (lesen.fehler || ["gescheitert", "abgebrochen"].includes(lesen.status))) {
        teile.push(`<div class="hinweis offen"><ha-icon icon="mdi:alert-outline"></ha-icon><div>Neu lesen hat nicht geklappt${lesen.fehler ? `: ${esc(lesen.fehler)}` : "."}</div></div>`);
      }
      // ab 1.2.0: wohl derselbe Einkauf wie andere Kassenzettel
      const gruppe = this._doppelt(b.id);
      if (gruppe) {
        const andere = gruppe.filter((x) => x !== b.id).map((x) => this._bon(x)).filter(Boolean);
        const vorschlag = gruppe[0] === b.id;
        teile.push(`<div class="hinweis offen"><ha-icon icon="mdi:content-duplicate"></ha-icon><div><div class="t">Ist das doppelt?</div>
          ${this._doppeltPaarHtml(gruppe)}
          ${andere.map((x) => `<div class="klein">· ${esc(datum(x.datum))}${x.uhrzeit ? ` ${esc(x.uhrzeit)}` : ""} · ${x.anzahl} Artikel · ${eur(x.summe)}${x.quelle === "lesen" ? " · aus Paperless nachgeholt" : ""}${this._bonStimmt(x) ? "" : " · Summe prüfen"} <button class="link" data-aktion="zumBon|${esc(x.id)}">ansehen</button></div>`).join("")}
          <div class="klein" style="margin-top:4px">${vorschlag ? "Vorschlag: diesen behalten (Summe stimmt bzw. mehr Artikel)." : "Vorschlag: den anderen behalten."} Bis du entscheidest, zählen alle.</div>
          <div class="knoepfe"><button class="k ${vorschlag ? "haupt" : ""}" data-aktion="doppeltBehalten|${esc(b.id)}"><ha-icon icon="mdi:check"></ha-icon>Diesen behalten</button>${andere.length === 1 ? `<button class="k ${vorschlag ? "" : "haupt"}" data-aktion="doppeltBehalten|${esc(andere[0].id)}"><ha-icon icon="mdi:eye-off-outline"></ha-icon>Diesen nicht mitzählen</button>` : ""}<button class="k" data-aktion="doppeltVerschieden|${esc(b.id)}"><ha-icon icon="mdi:call-split"></ha-icon>Verschiedene Einkäufe</button></div></div></div>`);
      } else if (b.aus && b.doppelt_von) {
        const v = this._bon(b.doppelt_von);
        teile.push(`<div class="hinweis"><ha-icon icon="mdi:content-duplicate"></ha-icon><div>${b.doppelt_auto ? "War sicher eine Dublette und zählt deshalb nicht mit" : "Zählt nicht mit"} – derselbe Einkauf wie der Kassenzettel${v ? ` vom ${esc(datum(v.datum))}${v.uhrzeit ? ` ${esc(v.uhrzeit)}` : ""} <button class="link" data-aktion="zumBon|${esc(v.id)}">ansehen</button>` : ", der bleibt"}. „Wieder mitzählen“ hebt das auf${b.doppelt_auto ? " – beide gelten dann als verschiedene Einkäufe" : ""}.</div></div>`);
      }
      const p = b.pruefung || {};
      if (!b.aus && !this._bonStimmt(b) && ok(p.differenz)) {
        teile.push(`<div class="hinweis offen"><ha-icon icon="mdi:receipt-text-remove-outline"></ha-icon><div><div class="t">Die Artikel ergeben ${eur(p.positionen)}, der Bon ${eur(b.summe)}</div>
          ${eur(Math.abs(p.differenz))} ${p.differenz > 0 ? "fehlen" : "zu viel"} – vermutlich war eine Zeile nicht lesbar. Der Rest bleibt in der Kategorie der Buchung.</div></div>`);
      }
      // Positionen
      if (!b.positionen) {
        if (!this._geholt.has(b.id)) {
          this._geholt.add(b.id);
          setTimeout(() => this._ladeBon(b.id), 0);
          teile.push(`<div class="leer">Artikel werden geholt …</div>`);
        } else if (this._laedt.has(b.id)) {
          teile.push(`<div class="leer">Artikel werden geholt …</div>`);
        } else {
          teile.push(`<div class="leer">Artikel nicht verfügbar. <button class="link" data-aktion="bonHolen|${esc(b.id)}">Noch einmal holen</button></div>`);
        }
      } else if (!b.positionen.length) {
        teile.push(`<div class="leer">Keine Artikel gelesen.</div>`);
      } else {
        teile.push(`<div class="box" style="padding:2px 4px">${b.positionen.map((q) => this._posHtml(b, q)).join("")}</div>`);
      }
      // Summe und Zahlung
      const zahlung = [["karte", "Karte", "mdi:credit-card-outline"], ["bar", "Bar", "mdi:cash"], ["gutschein", "Gutschein", "mdi:ticket-percent-outline"], ["sonstiges", "Sonstiges", "mdi:wallet-outline"]]
        .filter(([k]) => Math.abs(b[k] || 0) >= 0.005).map(([k, n]) => `${n} ${eur(b[k])}`);
      teile.push(`<div class="klein" style="margin:6px 2px">Summe ${eur(b.summe)}${zahlung.length ? ` · bezahlt: ${esc(zahlung.join(" + "))}` : ""}${b.paperless_id ? ` · Paperless ${esc(b.paperless_id)}` : ""}</div>`);
      // Buchung und Aufteilung
      if (b.buchung) {
        const bu = b.buchung;
        teile.push(`<div class="box"><div style="display:flex;gap:8px;align-items:flex-start"><ha-icon icon="mdi:bank-check" style="color:${GRUEN};--mdc-icon-size:20px;flex:none"></ha-icon><div style="flex:1;min-width:0">
          <div><b>Buchung</b> vom ${esc(datum(bu.datum))} über ${eur(Math.abs(bu.betrag))}${bu.konto ? ` · ${esc(bu.konto)}` : ""}</div>
          <div class="klein">${esc(bu.name || "")}${bu.grund === "eindeutig" ? " · zugeordnet, weil es die einzige passende Zahlung war" : ""}</div>
          ${this._aufteilungHtml(b)}
          <div class="knoepfe"><button class="k" data-aktion="zurBuchung|${esc(b.id)}"><ha-icon icon="mdi:bank-outline"></ha-icon>In den Kontoauszügen ansehen</button></div></div></div></div>`);
      } else if (d.kontoauszuege && !b.aus) {
        const text = b.karte > 0.005
          ? (this._tageAlt(b.datum) > 7 ? "Noch keine passende Kartenzahlung in peBs Kontoauszüge gefunden – fehlt vielleicht der neueste Export, oder es wurde anders bezahlt." : "Die Buchung kommt meist ein paar Tage später – sie wird dann zugeordnet und aufgeteilt.")
          : "Bar bezahlt – dazu gibt es keine Buchung. Der Einkauf zählt hier trotzdem mit.";
        teile.push(`<div class="box"><div class="klein">${esc(text)}</div>${b.karte > 0.005 ? this._aufteilungHtml(b, "So würde die Buchung aufgeteilt:") : ""}</div>`);
      }
      // Für wen der ganze Einkauf ist
      const haushalt = this._haushalt();
      if (haushalt.length) {
        const wahl = b.person;
        teile.push(`<div style="margin-top:8px"><div class="klein">Für wen war der Einkauf? (gilt für alle Artikel ohne eigene Person)</div><div class="kchips">
          <button class="${!wahl ? "an" : ""}" data-aktion="bonFuer|${esc(b.id)}|"><ha-icon icon="mdi:account-group-outline"></ha-icon>Familie</button>
          ${haushalt.map((n) => `<button class="${wahl === n ? "an" : ""}" data-aktion="bonFuer|${esc(b.id)}|${esc(n)}"><ha-icon icon="mdi:account-outline"></ha-icon>${esc(n)}</button>`).join("")}</div></div>`);
      }
      // Notiz
      if (this._form?.art === "notiz" && this._form.bon === b.id) {
        teile.push(`<div class="form"><div class="feld"><label class="breit"><span>Notiz</span><input type="text" data-f="notiz" maxlength="500" value="${esc(this._form.werte.notiz)}" data-enter="notizSpeichern|${esc(b.id)}"></label></div>
          <div class="knoepfe"><button class="k haupt" data-aktion="notizSpeichern|${esc(b.id)}"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button><button class="k" data-aktion="formZu">Abbrechen</button></div></div>`);
      } else if (b.notiz) {
        teile.push(`<div class="klein" style="margin-top:6px"><ha-icon icon="mdi:note-text-outline" style="--mdc-icon-size:15px"></ha-icon> ${esc(b.notiz)}</div>`);
      }
      // ab 1.14.0: Stand des Belegs (Formular im peBs Assistenten)
      const bs = this._d?.beleg?.[b.id];
      if (this._d?.beleg && !b.aus) {
        teile.push(`<div class="klein" style="margin-top:6px"><ha-icon icon="${bs?.zu ? "mdi:check-circle-outline" : "mdi:receipt-text-edit-outline"}" style="--mdc-icon-size:15px"></ha-icon> ${bs?.zu ? `Beleg abgeschlossen${bs.von === "claude" ? " – Claude konnte alles zuordnen" : bs.von === "hand" ? " – von dir geprüft" : ""}` : "Beleg noch zu prüfen – im peBs Assistenten unter „Zu entscheiden“"}${bs?.hand ? " · von Hand geändert" : ""}</div>`);
      }
      // Knöpfe
      const k = [];
      if (this._d?.beleg && window.pebsAssistent?.oeffnen) k.push(`<button class="k${bs?.zu ? "" : " haupt"}" data-aktion="belegBearbeiten|${esc(b.id)}"><ha-icon icon="mdi:receipt-text-edit-outline"></ha-icon>Beleg bearbeiten</button>`);
      if (b.dok || (b.paperless_id && this._hass?.user?.is_admin)) k.push(`<button class="k" data-aktion="bonAnsehen|${esc(b.id)}"><ha-icon icon="mdi:file-document-outline"></ha-icon>Kassenzettel ansehen</button>`);
      if (b.paperless_id && !this._lesenLaeuft(b.id) && this._hass?.services?.pebs_assistent?.werte_lesen) k.push(`<button class="k" data-aktion="nachlesen|${esc(b.id)}"><ha-icon icon="mdi:image-search-outline"></ha-icon>Claude neu lesen lassen</button>`);
      if (!b.aus && !this._bonStimmt(b)) k.push(`<button class="k" data-aktion="summeOk|${esc(b.id)}|1"><ha-icon icon="mdi:check"></ha-icon>Summe so lassen</button>`);
      if (b.summe_ok && !p.stimmt) k.push(`<button class="k" data-aktion="summeOk|${esc(b.id)}|"><ha-icon icon="mdi:restore"></ha-icon>Summe wieder prüfen</button>`);
      k.push(`<button class="k" data-aktion="notiz|${esc(b.id)}"><ha-icon icon="mdi:note-edit-outline"></ha-icon>Notiz</button>`);
      k.push(b.aus
        ? `<button class="k" data-aktion="bonAus|${esc(b.id)}|"><ha-icon icon="mdi:eye-outline"></ha-icon>Wieder mitzählen</button>`
        : `<button class="k rot" data-aktion="bonAus|${esc(b.id)}|1"><ha-icon icon="mdi:eye-off-outline"></ha-icon>Nicht mitzählen</button>`);
      teile.push(`<div class="knoepfe">${k.join("")}</div>`);
      teile.push(PebsWeitergeben.knoepfe(this, {
        id: `einkauf:bon:${b.id}`, titel: `Kassenzettel ${b.haendler || ""} vom ${datum(b.datum)}`.trim(),
        text: PebsWeitergeben.text(`Summe ${eur(b.summe)} · ${b.anzahl} Artikel`,
          ...(b.positionen || []).filter((q) => q.typ === "ware").map((q) => `${q.name}: ${eur(q.netto)} (${this._kat(q.kategorie).name})`)),
        quelle: HERKUNFT, tags: ["Finanzen"], fragen: true,
      }, { kompakt: true }));
      // peBs-Verbund (ab 1.6.0): Dokument im Assistenten, Paperless-Kennung, Buchung – wie logik.verbund_bezuege
      const vb = [];
      const dok = String(b.dok || (String(b.id || "").startsWith("d") ? b.id : ""));
      if (/^d[0-9a-z]{2,39}$/.test(dok)) vb.push(`dokument:${dok}`);
      if (b.paperless_id) vb.push(`paperless:${b.paperless_id}`);
      if (b.buchung?.uid) vb.push(`buchung:${b.buchung.uid}`);
      teile.push(PebsVerbund.html(this, { herkunft: DOMAIN, id: b.id, schluessel: PebsWeitergeben.schluessel({ quelle: HERKUNFT, id: `einkauf:bon:${b.id}` }), bezuege: vb }));
      return teile.join("");
    }

    _aufteilungHtml(b, titel = "Im Konto aufgeteilt auf:") {
      const a = (b.aufteilung || []).filter((x) => Math.abs(x.betrag) >= 0.005);
      if (!a.length || (a.length === 1 && !a[0].kategorie)) return "";
      return `<div class="klein" style="margin-top:6px">${esc(titel)}</div><table><tbody>${a.map((x) => `<tr><td>${esc(x.kategorie || "Kategorie der Buchung (nicht gelesen)")}</td><td class="z">${eur(x.betrag)}</td></tr>`).join("")}</tbody></table>`;
    }

    _posHtml(b, q) {
      const formOffen = this._form?.art === "position" && this._form.bon === b.id && this._form.key === q.key;
      const kat = this._kat(q.kategorie);
      const ware = q.typ === "ware";
      const preisKlein = q.typ === "rabatt"
        ? (q.netto === 0 ? "auf die Artikel verteilt" : "")
        : Math.abs((q.netto ?? q.preis) - q.preis) >= 0.005 ? `mit Rabatt ${eur(q.netto)}`
          : q.einheit === "stk" && q.menge > 1 && ok(q.einzelpreis) ? `${zahlF(q.menge)} × ${eur(q.einzelpreis)}` : "";
      // ab 1.4.0: zugezählte Zeilen ohne Namen
      const dazu = Array.isArray(q.dazu) ? q.dazu : [];
      const dazuText = dazu.length ? `inkl. ${zahlF(dazu.reduce((s, x) => s + (Number(x.stueck) || 0), 0))} × von dir zugezählt` : "";
      const angaben = [q.text && q.text !== q.name ? `„${q.text}“` : "", mengeText(q), q.grundpreis ? wertText(q.grundpreis, q.grund_einheit) : "", dazuText].filter(Boolean);
      const chips = [];
      if (ware || q.typ === "pfand") chips.push(`<span class="marke" style="background:${this._katFarbe(q.kategorie)}22"><ha-icon icon="${esc(kat.icon)}"></ha-icon>${esc(kat.name)}${q.kategorie_von === "hand" || q.kategorie_von === "produkt_hand" ? " ✓" : ""}</span>`);
      if (ware && q.fuer) chips.push(`<span class="marke"><ha-icon icon="mdi:account-outline"></ha-icon>${esc(q.fuer)}</span>`);
      return `<div class="pos ${q.typ !== "ware" ? q.typ : ""} ${formOffen ? "an" : ""}" ${ware ? `data-aktion="pos|${esc(b.id)}|${esc(q.key)}"` : ""}>
        <div class="pn">${esc(q.typ === "rabatt" ? (q.name || "Rabatt") : q.name)}${q.sorte && q.sorte !== q.name ? `<span class="klein"> · ${esc(q.sorte)}</span>` : ""}</div>
        <div class="pb">${eur(q.preis)}${preisKlein ? `<small>${esc(preisKlein)}</small>` : ""}</div>
        ${angaben.length ? `<div class="pt">${esc(angaben.join(" · "))}</div>` : ""}
        ${chips.length ? `<div class="pchips">${chips.join("")}</div>` : ""}
      </div>${formOffen ? this._posFormHtml(b, q) : ""}`;
    }

    _posFormHtml(b, q) {
      const w = this._form.werte;
      const p = q.produkt ? this._produkt(q.produkt) : null;
      const alle = w.alle !== false && !!q.produkt;
      const von = VON_TEXT[q.kategorie_von] ? ` (${VON_TEXT[q.kategorie_von]})` : "";
      const kats = this._kats().filter((k) => k.id !== "pfand");
      const haushalt = this._haushalt();
      let html = `<div class="form"><h4><ha-icon icon="mdi:pencil-outline"></ha-icon>${esc(q.name)}</h4>${this._posDazuHtml(q)}
        <div class="klein">Kategorie: <b>${esc(this._kat(q.kategorie).name)}</b>${esc(von)}${q.konto ? ` · im Konto: ${esc(q.konto)}` : ""}</div>
        <div class="kchips">${kats.map((k) => `<button class="${q.kategorie === k.id ? "an" : ""}" data-aktion="posKat|${k.id}"><ha-icon icon="${esc(k.icon)}"></ha-icon>${esc(k.name)}</button>`).join("")}${q.kategorie_von === "hand" ? `<button data-aktion="posKat|"><ha-icon icon="mdi:restore"></ha-icon>wieder automatisch</button>` : ""}</div>
        ${q.produkt ? `<label class="haken"><input type="checkbox" data-f="alle" ${alle ? "checked" : ""}> Für alle Käufe von „${esc(p?.name || q.name)}“ (auch künftige)</label>` : ""}`;
      if (haushalt.length) {
        const fuerVon = q.fuer_von === "hand" || q.fuer_von === "produkt";
        html += `<div class="klein" style="margin-top:8px">Für wen? <b>${esc(this._personText(q.fuer))}</b>${VON_TEXT[q.fuer_von] ? ` (${esc(VON_TEXT[q.fuer_von])})` : ""}${q.fuer ? " · zählt in der Kostenaufstellung bei dieser Person" : ""}</div>
          <div class="kchips"><button class="${!q.fuer ? "an" : ""}" data-aktion="posFuer|"><ha-icon icon="mdi:account-group-outline"></ha-icon>Familie</button>
          ${haushalt.map((n) => `<button class="${q.fuer === n ? "an" : ""}" data-aktion="posFuer|${esc(n)}"><ha-icon icon="mdi:account-outline"></ha-icon>${esc(n)}</button>`).join("")}
          ${fuerVon ? `<button data-aktion="posFuer|*"><ha-icon icon="mdi:restore"></ha-icon>wieder automatisch</button>` : ""}</div>`;
      }
      // Produkt: ansehen, anderem zuordnen, eigenes Produkt
      const andere = this._produkte().filter((x) => x.id !== q.produkt);
      html += `<div class="klein" style="margin-top:8px">Produkt: ${p ? `<button class="link" data-aktion="produkt|${esc(p.id)}">${esc(p.name)}</button> · ${kaeufe(p.anzahl)}` : esc(q.name)} – die Bonzeile „${esc(q.text)}“ ${esc(b.haendler || "")} gehört immer zu diesem Produkt.</div>
        ${andere.length ? `<div class="feld"><label class="breit"><span>Gehört zu einem anderen Produkt? (Name tippen und wählen)</span><input type="text" list="pebs-ek-produkte" data-f="produkt" value="${esc(w.produkt || "")}" placeholder="z. B. ${esc(andere[0].name)}" data-enter="posProdukt"></label></div>
        <datalist id="pebs-ek-produkte">${andere.slice(0, 600).map((x) => `<option value="${esc(`${x.name}${x.sorte ? ` (${x.sorte})` : ""} #${x.id}`)}"></option>`).join("")}</datalist>` : ""}
        <div class="knoepfe">${andere.length ? `<button class="k" data-aktion="posProdukt"><ha-icon icon="mdi:link-variant"></ha-icon>Diesem Produkt zuordnen</button>` : ""}
          <button class="k" data-aktion="posProdukt|neu" title="Die Bonzeile ist ein eigenes Produkt (z. B. falsch mit einem anderen zusammengelegt)"><ha-icon icon="mdi:link-variant-off"></ha-icon>Eigenes Produkt</button>
          <button class="k haupt" data-aktion="formZu"><ha-icon icon="mdi:check"></ha-icon>Fertig</button></div></div>`;
      return html;
    }

    // ab 1.4.0: Zeile ohne Namen einem Artikel des Bons zuzählen bzw. eine zugezählte wieder trennen
    _posDazuHtml(q) {
      const teile = [];
      const kandidaten = q.unlesbar && !q.produkt && Array.isArray(q.kandidaten) ? q.kandidaten : [];
      if (q.unlesbar && !q.produkt) {
        teile.push(`<div class="hinweis offen"><ha-icon icon="mdi:help-circle-outline"></ha-icon><div>Claude hat ${eur(q.preis)} ohne Namen eingetragen – eine Zeile war nicht zu lesen, oder beim Lesen fehlte Geld zur Summe (oft eine übersehene Menge wie „2 x“).${kandidaten.length ? " Gehört der Betrag zu einem dieser Artikel? Er zählt dann dort mit." : " Gib ihm unten eine Kategorie – oder lass Claude den Bon neu lesen."}
          ${kandidaten.length ? `<div class="knoepfe">${kandidaten.map((k, i) => `<button class="k ${i === 0 ? "haupt" : ""}" data-aktion="posDazu|${esc(k.key)}"><ha-icon icon="mdi:plus-circle-outline"></ha-icon>Noch ${esc(zahlF(k.stueck))} × ${esc(k.name)}</button>`).join("")}</div>
          <div class="klein">Danach: ${kandidaten.map((k) => `${esc(k.name)} ${esc(zahlF(k.menge))} Stück für ${eur(k.preis)}`).join(" bzw. ")}.</div>` : ""}</div></div>`);
      }
      for (const x of Array.isArray(q.dazu) ? q.dazu : []) {
        teile.push(`<div class="hinweis"><ha-icon icon="mdi:plus-circle-outline"></ha-icon><div>${eur(x.preis)} aus einer Zeile ohne Namen zählst du hierzu (${esc(zahlF(x.stueck))} Stück).
          <div class="knoepfe"><button class="k" data-aktion="posDazuWeg|${esc(x.key)}"><ha-icon icon="mdi:call-split"></ha-icon>Wieder trennen</button></div></div></div>`);
      }
      return teile.join("");
    }

    // ------------------------------------------------------------------ Produkte
    _produkteHtml() {
      const teile = [this._hilfe("produkte", "So funktioniert's", [
        "Jeder Artikel wird einem <b>Produkt</b> zugeordnet – dieselbe Bonzeile im selben Laden immer demselben. So entsteht je Produkt ein <b>Preisverlauf</b>.",
        "Verglichen wird der Preis <b>je kg, Liter oder Stück</b> (Grundpreis), wenn Menge oder Packungsgröße bekannt sind – sonst der Preis je Stück. Rabatte auf den ganzen Einkauf sind anteilig eingerechnet.",
        "Hat Claude eine Packungsgröße nicht gelesen, trag sie beim Produkt ein – dann rechnet die Karte für alle Käufe den Grundpreis.",
        "Dasselbe Produkt unter zwei Namen (etwa aus zwei Läden): beim einen „Zusammenführen mit …“ wählen – dann zählen alle Käufe zusammen und der Preisvergleich zeigt beide Läden.",
        "Die Kategorie eines Produkts gilt für alle seine Käufe; „Kategorie im Konto“ legt fest, wie peBs Kontoauszüge die Buchung aufteilt.",
      ])];
      teile.push(`<div class="leiste"><div class="suche"><input type="search" data-suche="produkte" placeholder="Produkt, Sorte, Laden …" value="${esc(this._suche.produkte)}" aria-label="Produkte suchen"></div>
        <select data-pebs-az class="klein" data-pkat aria-label="Kategorie"><option value="">Alle Kategorien</option>${this._kats().map((k) => `<option value="${k.id}" ${this._produktKat === k.id ? "selected" : ""}>${esc(k.name)}</option>`).join("")}</select></div>
        <div class="leiste"><div class="chips">${[["ausgaben", "Ausgaben 12 M"], ["haeufig", "Häufig"], ["teurer", "Teurer geworden"], ["neu", "Zuletzt gekauft"], ["name", "A–Z"]].map(([k, n]) => `<button class="${this._produktSort === k ? "an" : ""}" data-aktion="produktSort|${k}">${n}</button>`).join("")}</div></div>`);
      const liste = this._produkteGefiltert();
      if (!liste.length) {
        teile.push(`<div class="leer">${this._produkte().length ? "Kein passendes Produkt." : "Noch keine Produkte – sie entstehen aus den Kassenzetteln."}</div>`);
        return teile.join("");
      }
      teile.push(`<div class="klein">${liste.length} Produkte</div>`);
      const zeigen = liste.slice(0, this._mehr.produkte);
      for (const p of zeigen) teile.push(this._produktZeileHtml(p));
      if (liste.length > zeigen.length) teile.push(`<div class="knoepfe"><button class="k" data-aktion="mehr|produkte" data-pebs-weiter>Weitere ${Math.min(60, liste.length - zeigen.length)} von ${liste.length - zeigen.length} zeigen</button></div>`);
      return teile.join("");
    }

    _produktZeileHtml(p) {
      const offen = this._offen.has(`pr:${p.id}`);
      const kat = this._kat(p.kategorie);
      const aend = ok(p.aenderung) && Math.abs(p.aenderung) >= 0.005
        ? `<small class="${p.aenderung > 0 ? "plus" : "minus"}">${pct(p.aenderung)} zum Kauf davor</small>`
        : p.anzahl > 1 ? `<small>wie zuvor</small>` : `<small>${kaeufe(p.anzahl)}</small>`;
      return `<div class="eintrag ${this._markiert === `pr:${p.id}` ? "markiert" : ""}" data-anker="pr:${esc(p.id)}"><div class="zeile klickbar" data-aktion="produkt|${esc(p.id)}" role="button" aria-expanded="${offen}">
        <div class="n"><ha-icon icon="${esc(kat.icon)}" style="color:${this._katFarbe(p.kategorie)}"></ha-icon>${esc(p.name)}${this._cz(`einkauf:produkt:${p.id}`)}${p.sorte && p.sorte !== p.name ? `<span class="klein"> · ${esc(p.sorte)}</span>` : ""}</div>
        <div class="b">${esc(ok(p.wert) ? wertText(p.wert, p.einheit) : "–")}${aend}</div>
        <div class="u">${kaeufe(p.anzahl)} · zuletzt ${esc(datumK(p.letzter))} bei ${esc(p.laden)} · 12 Monate ${eur(p.summe_12m)}${p.kategorie === "sonstiges" && !p.kategorie_hand ? ` <span class="marke orange">Kategorie unklar</span>` : ""}</div>
      </div>${offen ? `<div class="det">${this._produktDetailHtml(p)}</div>` : ""}</div>`;
    }

    _produktDetailHtml(p) {
      const teile = [];
      const verlauf = p.verlauf || [];
      const laeden = [...new Set(verlauf.map((v) => v.laden))];
      teile.push(`<div class="leg">${laeden.map((l) => `<span><i style="background:${this._ladenFarbe(l)}"></i>${esc(l)}</span>`).join("")}<span>${p.vergleich === "grund" ? `je ${esc({ kg: "kg", l: "Liter", stk: "Stück", m: "Meter" }[p.einheit] || p.einheit)}` : "je Stück"}</span></div>
        <div class="chart" data-chart="preis" data-produkt="${esc(p.id)}"></div>`);
      const st = [];
      if (ok(p.schnitt)) st.push(`<div class="kpi"><div class="l">Durchschnitt</div><div class="w">${esc(wertText(p.schnitt, p.einheit))}</div><div class="s">${kaeufe(p.anzahl)} seit ${esc(datumK(p.erster))}</div></div>`);
      if (p.guenstigst) st.push(`<div class="kpi"><div class="l">Am günstigsten</div><div class="w minus">${esc(wertText(p.guenstigst.wert, p.einheit))}</div><div class="s">${esc(datumK(p.guenstigst.datum))} · ${esc(p.guenstigst.laden)}</div></div>`);
      if (p.teuerst) st.push(`<div class="kpi"><div class="l">Am teuersten</div><div class="w plus">${esc(wertText(p.teuerst.wert, p.einheit))}</div><div class="s">${esc(datumK(p.teuerst.datum))} · ${esc(p.teuerst.laden)}</div></div>`);
      if (ok(p.seit_erstem)) st.push(`<div class="kpi"><div class="l">Seit dem ersten Kauf</div><div class="w ${p.seit_erstem > 0 ? "plus" : "minus"}">${pct(p.seit_erstem, 1)}</div><div class="s">Ausgaben gesamt ${eur(p.summe)}</div></div>`);
      if (st.length) teile.push(`<div class="kpis">${st.join("")}</div>`);
      if (p.vergleich !== "grund" && !p.inhalt) teile.push(`<div class="klein">Tipp: Mit der Packungsgröße (unten) vergleicht die Karte den Preis je kg bzw. Liter – auch zwischen verschiedenen Packungen.</div>`);
      // Käufe
      const zeilen = [...verlauf].reverse().slice(0, this._offen.has(`prk:${p.id}`) ? 200 : 8);
      teile.push(`<table><thead><tr><th>Datum</th><th>Laden</th><th class="z">Menge</th><th class="z">Preis</th><th class="z">${p.vergleich === "grund" ? esc(EINHEIT_TEXT[p.einheit] || "€") : "€/Stück"}</th></tr></thead><tbody>
        ${zeilen.map((v) => `<tr><td><button class="link" data-aktion="zumBon|${esc(v.bon)}">${esc(datumK(v.datum))}</button></td><td>${esc(v.laden)}</td><td class="z">${esc(v.mengeneinheit === "stk" ? `${zahlF(v.menge, v.menge % 1 ? 2 : 0)}×` : `${zahlF(v.menge, 3)} ${v.mengeneinheit}`)}</td><td class="z">${eur(v.preis)}</td><td class="z">${ok(v.wert) ? esc(zahlF(v.wert, v.wert < 0.1 ? 3 : 2)) : "–"}</td></tr>`).join("")}</tbody></table>
        ${verlauf.length > 8 || p.anzahl > verlauf.length ? `<div class="knoepfe"><button class="k" data-aktion="alleKaeufe|${esc(p.id)}"${this._offen.has(`prk:${p.id}`) ? "" : " data-pebs-weiter"}>${this._offen.has(`prk:${p.id}`) ? "Weniger zeigen" : `Alle ${p.anzahl} Käufe`}</button></div>` : ""}`);
      // Bearbeiten
      if (this._form?.art === "produkt" && this._form.id === p.id) teile.push(this._produktFormHtml(p));
      else {
        const angaben = [`Kategorie: ${this._kat(p.kategorie).name}${p.kategorie_hand ? " (von dir)" : ""}`, p.konto ? `im Konto: ${p.konto}` : "",
          p.inhalt ? `Packung: ${zahlF(p.inhalt, p.inhalt % 1 ? 2 : 0)} ${p.inhalt_einheit}` : "", p.fuer ? `für ${p.fuer}` : ""].filter(Boolean);
        teile.push(`<div class="klein" style="margin-top:6px">${esc(angaben.join(" · "))}</div>
          <div class="knoepfe"><button class="k" data-aktion="produktForm|${esc(p.id)}"><ha-icon icon="mdi:pencil-outline"></ha-icon>Bearbeiten</button></div>`);
      }
      teile.push(PebsWeitergeben.knoepfe(this, {
        id: `einkauf:produkt:${p.id}`, titel: `Preis von ${p.name}`,
        text: PebsWeitergeben.text(ok(p.wert) ? `Zuletzt ${wertText(p.wert, p.einheit)} bei ${p.laden} (${datum(p.letzter)})` : "",
          p.guenstigst ? `Am günstigsten ${wertText(p.guenstigst.wert, p.einheit)} bei ${p.guenstigst.laden} (${datum(p.guenstigst.datum)})` : "",
          ok(p.schnitt) ? `Durchschnitt ${wertText(p.schnitt, p.einheit)} aus ${p.anzahl === 1 ? "einem Kauf" : `${p.anzahl} Käufen`}` : ""),
        quelle: HERKUNFT, tags: ["Einkauf"], fragen: true,
      }, { kompakt: true }));
      return teile.join("");
    }

    _produktFormHtml(p) {
      const w = this._form.werte;
      const haushalt = this._haushalt();
      const namen = this._d.konto_namen || [];
      const andere = this._produkte().filter((x) => x.id !== p.id);
      return `<div class="form"><h4><ha-icon icon="mdi:pencil-outline"></ha-icon>Produkt bearbeiten</h4>
        <div class="feld">
          <label><span>Name</span><input type="text" data-f="name" maxlength="80" value="${esc(w.name)}"></label>
          <label><span>Sorte (für den Preisvergleich)</span><input type="text" data-f="sorte" maxlength="60" value="${esc(w.sorte)}" placeholder="z. B. H-Milch 3,5 %"></label>
          <label><span>Kategorie</span><select data-pebs-az data-f="kategorie">${this._kats().filter((k) => k.id !== "pfand").map((k) => `<option value="${k.id}" ${w.kategorie === k.id ? "selected" : ""}>${esc(k.name)}</option>`).join("")}</select></label>
          <label><span>Kategorie im Konto (leer = wie die Kategorie)</span><input type="text" list="pebs-ek-konto" data-f="konto" maxlength="80" value="${esc(w.konto)}" placeholder="${esc(this._kat(w.kategorie).konto || "Haupt/Unter")}"></label>
          <label><span>Packungsgröße</span><input type="text" inputmode="decimal" data-f="inhalt" value="${esc(String(w.inhalt ?? "").replace(".", ","))}" placeholder="z. B. 500" maxlength="10"></label>
          <label><span>Einheit der Packung</span><select data-f="inhalt_einheit">${["", "g", "kg", "ml", "l", "stk", "m"].map((e) => `<option value="${e}" ${w.inhalt_einheit === e ? "selected" : ""}>${e ? esc({ stk: "Stück" }[e] || e) : "–"}</option>`).join("")}</select></label>
          ${haushalt.length ? `<label><span>Immer für</span><select data-pebs-az data-f="fuer"><option value="">automatisch (wie der Bon)</option>${haushalt.map((n) => `<option value="${esc(n)}" ${w.fuer === n ? "selected" : ""}>${esc(n)}</option>`).join("")}</select></label>` : ""}
        </div>
        <datalist id="pebs-ek-konto">${namen.map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
        <div class="knoepfe"><button class="k haupt" data-aktion="produktSpeichern|${esc(p.id)}"><ha-icon icon="mdi:content-save-outline"></ha-icon>Speichern</button><button class="k" data-aktion="formZu">Abbrechen</button></div>
        ${andere.length ? `<div class="feld" style="margin-top:10px"><label class="breit"><span>Zusammenführen mit … (dasselbe Produkt unter anderem Namen)</span><input type="text" list="pebs-ek-ziel" data-f="zu" value="${esc(w.zu || "")}" placeholder="Name tippen und wählen" data-enter="produktZu|${esc(p.id)}"></label></div>
        <datalist id="pebs-ek-ziel">${andere.slice(0, 600).map((x) => `<option value="${esc(`${x.name}${x.sorte ? ` (${x.sorte})` : ""} #${x.id}`)}"></option>`).join("")}</datalist>
        <div class="knoepfe"><button class="k" data-aktion="produktZu|${esc(p.id)}"><ha-icon icon="mdi:merge"></ha-icon>Zusammenführen</button></div>` : ""}
      </div>`;
    }

    // ------------------------------------------------------------------ Preisvergleich
    _vergleichHtml() {
      const sorten = this._d.statistik?.sorten || [];
      const teile = [this._hilfe("vergleich", "So funktioniert's", [
        "Claude gibt jedem Artikel eine <b>Sorte</b> – etwa „H-Milch 3,5 %“, „Butter“, „Bananen“ –, unabhängig von Marke und Laden. Hier steht je Sorte der <b>Grundpreis</b> (€ je kg, Liter oder Stück) in jedem Laden der letzten 12 Monate.",
        "Oben stehen Sorten, die du in mehreren Läden gekauft hast – mit dem günstigsten zuerst. Eigenmarke und Markenware derselben Sorte zählen zusammen; die Produkte darunter zeigen, welche es waren.",
        "Stimmt eine Sorte nicht, ändere sie beim Produkt (Reiter Produkte › Bearbeiten).",
      ])];
      const s = this._suche.vergleich.trim();
      const liste = sorten.filter((x) => !s || passt(`${x.sorte} ${x.laeden.map((l) => l.laden).join(" ")}`, s));
      teile.push(`<div class="leiste"><div class="suche"><input type="search" data-suche="vergleich" placeholder="Sorte oder Laden …" value="${esc(this._suche.vergleich)}" aria-label="Sorten suchen"></div></div>`);
      if (!liste.length) {
        teile.push(`<div class="leer">${sorten.length ? "Keine passende Sorte." : "Noch nichts zu vergleichen – dafür braucht es Artikel mit Menge oder Packungsgröße."}</div>`);
        return teile.join("");
      }
      const mehrere = liste.filter((x) => x.laeden.length > 1);
      const einzeln = liste.filter((x) => x.laeden.length <= 1);
      if (mehrere.length) {
        teile.push(`<h3><ha-icon icon="mdi:scale-balance"></ha-icon>In mehreren Läden gekauft<span class="r">${mehrere.length}</span></h3>`);
        teile.push(mehrere.slice(0, this._offen.has("vgl_alle") ? 500 : 40).map((x) => this._sorteHtml(x)).join(""));
        if (mehrere.length > 40) teile.push(`<div class="knoepfe"><button class="k" data-aktion="vglAlle"${this._offen.has("vgl_alle") ? "" : " data-pebs-weiter"}>${this._offen.has("vgl_alle") ? "Weniger zeigen" : `Alle ${mehrere.length} zeigen`}</button></div>`);
      }
      if (einzeln.length) {
        const offen = this._offen.has("einzeln") || !mehrere.length;
        teile.push(`<h3><ha-icon icon="mdi:store-outline"></ha-icon>Nur in einem Laden gekauft<span class="r"><button class="link" data-aktion="einzeln">${offen ? "zuklappen" : `${einzeln.length} zeigen`}</button></span></h3>`);
        if (offen) teile.push(`<table><thead><tr><th>Sorte</th><th>Laden</th><th class="z">Ø</th><th class="z">Käufe</th></tr></thead><tbody>${einzeln.slice(0, 300).map((x) => `<tr><td>${esc(x.sorte)}</td><td>${esc(x.laeden[0]?.laden || "")}</td><td class="z">${esc(wertText(x.laeden[0]?.schnitt, x.einheit))}</td><td class="z">${x.anzahl}</td></tr>`).join("")}</tbody></table>`);
      }
      return teile.join("");
    }

    _sorteHtml(x) {
      const best = x.laeden[0];
      const teuer = x.laeden[x.laeden.length - 1];
      const spar = best && teuer && teuer.schnitt > 0 ? 1 - best.schnitt / teuer.schnitt : null;
      const produkte = (x.produkte || []).map((id) => this._produkt(id)).filter(Boolean);
      return `<div class="box" data-anker="s:${esc(x.id)}"><div style="display:flex;gap:8px;align-items:baseline"><b style="flex:1">${esc(x.sorte)}</b><span class="klein">${esc(EINHEIT_TEXT[x.einheit] || "")}</span></div>
        <table><thead><tr><th>Laden</th><th class="z">Ø</th><th class="z">günstigst</th><th class="z">Käufe</th><th class="z">zuletzt</th></tr></thead><tbody>
        ${x.laeden.map((l, i) => `<tr class="${i === 0 ? "best" : ""}"><td><i style="display:inline-block;width:8px;height:8px;border-radius:2px;margin-right:5px;background:${this._ladenFarbe(l.laden)}"></i>${esc(l.laden)}</td><td class="z">${esc(zahlF(l.schnitt, l.schnitt < 0.1 ? 3 : 2))}</td><td class="z">${esc(zahlF(l.min, l.min < 0.1 ? 3 : 2))}</td><td class="z">${l.anzahl}</td><td class="z">${esc(datumK(l.letzter))}</td></tr>`).join("")}</tbody></table>
        ${ok(spar) && spar >= 0.005 ? `<div class="klein" style="margin-top:4px">Bei <b>${esc(best.laden)}</b> im Schnitt <b class="minus">${zahlF(spar * 100)} % günstiger</b> als bei ${esc(teuer.laden)}.</div>` : ""}
        ${produkte.length ? `<div class="klein" style="margin-top:4px">Produkte: ${produkte.map((p) => `<button class="link" data-aktion="produkt|${esc(p.id)}">${esc(p.name)}</button>`).join(", ")}</div>` : ""}
      </div>`;
    }

    // ------------------------------------------------------------------ Kategorien
    _kategorienHtml() {
      const z = this._zr() || { kategorien: [], personen: [], summe: 0 };
      const teile = [this._hilfe("kategorien", "So funktioniert's", [
        "Jeder Artikel zählt in genau einer <b>Kategorie</b>. Pfand zählt als Pfand, Rabatte auf den ganzen Einkauf sind anteilig auf die Artikel verteilt.",
        "<b>Für wen</b>: Claude erkennt manches selbst (Babynahrung, Tierfutter …); sonst gilt, für wen der ganze Bon ist, und sonst die Familie. Ändern lässt sich das je Artikel, je Produkt oder je Bon. Artikel mit Person zählen auch in peBs Kostenaufstellung bei dieser Person (neu in 1.1).",
        "<b>Kategorie im Konto</b> (unten): Wie peBs Kontoauszüge die Buchung eines Bons aufteilt. Jede Kategorie hier zeigt auf eine Kategorie dort – Standard ist z. B. „Lebensmittel/Obst & Gemüse“. Trag ein, was zu deinen Kategorien in Finanzguru passt (Vorschläge beim Tippen); leer heißt Standard. „Sonstiges“ bleibt in der Kategorie der Buchung.",
      ])];
      teile.push(`<div class="leiste">${this._zeitraumChips()}</div>`);
      const kats = z.kategorien || [];
      if (!kats.length) teile.push(`<div class="leer">In diesem Zeitraum keine Kassenzettel.</div>`);
      for (const [bereich, name] of BEREICHE) {
        const liste = kats.filter((k) => this._kat(k.id).bereich === bereich);
        if (!liste.length) continue;
        const summe = liste.reduce((a, k) => a + k.summe, 0);
        teile.push(`<h3><i style="display:inline-block;width:10px;height:10px;border-radius:3px;background:${this._bereichFarbe(bereich)}"></i>${esc(name)}<span class="r">${eur(summe)}${z.summe > 0 ? ` · ${zahlF((100 * summe) / z.summe)} %` : ""}</span></h3>`);
        for (const k of liste) teile.push(this._katZeileHtml(k));
      }
      // Personen
      const personen = (z.personen || []).filter((p) => Math.abs(p.summe) >= 0.005);
      if (personen.length && (personen.length > 1 || personen[0].name)) {
        teile.push(`<h3><ha-icon icon="mdi:account-group-outline"></ha-icon>Für wen</h3>`);
        const max = Math.max(...personen.map((p) => p.summe), 0.01);
        for (const p of personen) {
          teile.push(`<div class="zeile"><div class="n"><ha-icon icon="${p.name ? "mdi:account-outline" : "mdi:account-group-outline"}"></ha-icon>${esc(this._personText(p.name))}</div><div class="b">${eur(p.summe)}</div>
            <div class="u">${(p.kategorien || []).slice(0, 4).map((k) => `${esc(this._kat(k.id).name)} ${eur(k.summe, 0)}`).join(" · ")}</div>
            <div class="balken"><div style="width:${((100 * p.summe) / max).toFixed(1)}%;background:var(--primary-color)"></div></div></div>`);
        }
      }
      teile.push(this._kontoZuordnungHtml());
      return teile.join("");
    }

    _katZeileHtml(k) {
      const kat = this._kat(k.id);
      const offen = this._offen.has(`k:${k.id}`);
      let det = "";
      if (offen) {
        const prod = this._produkte().filter((p) => p.kategorie === k.id).slice(0, 10);
        det = `<div class="det">${prod.length ? `<div class="klein">Häufigste Produkte (12 Monate)</div>${prod.map((p) => `<div class="tz klickbar" style="cursor:pointer" data-aktion="produkt|${esc(p.id)}"><div class="n">${esc(p.name)}</div><div class="w">${p.anzahl}×</div><div class="p">${eur(p.summe_12m)}</div></div>`).join("")}` : `<div class="klein">Keine Produkte.</div>`}
          <div class="knoepfe"><button class="k" data-aktion="katBons|${k.id}"><ha-icon icon="mdi:receipt-text-outline"></ha-icon>Kassenzettel mit ${esc(kat.name)}</button></div></div>`;
      }
      const max = Math.max(...(this._zr()?.kategorien || []).map((x) => x.summe), 0.01);
      return `<div class="eintrag" data-anker="k:${k.id}"><div class="zeile klickbar" data-aktion="kat|${k.id}" role="button" aria-expanded="${offen}">
        <div class="n"><ha-icon icon="${esc(kat.icon)}"></ha-icon>${esc(kat.name)}</div>
        <div class="b">${eur(k.summe)}<small>${ok(k.anteil) ? `${zahlF(k.anteil * 100)} %` : ""}</small></div>
        <div class="balken"><div style="width:${Math.max(0, (100 * k.summe) / max).toFixed(1)}%;background:${this._katFarbe(k.id)}"></div></div>
      </div>${det}</div>`;
    }

    _kontoZuordnungHtml() {
      const namen = this._d.konto_namen || [];
      const zeilen = this._kats().map((k) => {
        const wert = this._kontoWerte[k.id] ?? k.konto ?? "";
        const geaendert = wert !== (k.konto ?? "");
        const neu = wert && namen.length && !namen.includes(wert);
        return `<div class="kk"><label><span class="kkn"><ha-icon icon="${esc(k.icon)}"></ha-icon>${esc(k.name)}${neu ? ` <span class="marke blau" title="Gibt es in peBs Kontoauszüge noch nicht – entsteht dort mit dem ersten aufgeteilten Bon">neu</span>` : ""}</span>
          <input type="text" list="pebs-ek-konto2" data-kk="${k.id}" value="${esc(wert)}" placeholder="${esc(k.konto_standard || "Kategorie der Buchung")}" maxlength="80" data-enter="kontoSpeichern|${k.id}" aria-label="${esc(`Kategorie im Konto für ${k.name}`)}"></label>
          <button class="k${geaendert ? " haupt" : ""}" data-aktion="kontoSpeichern|${k.id}" title="Speichern" aria-label="Speichern"><ha-icon icon="mdi:content-save-outline"></ha-icon></button>
</div>`;
      }).join("");
      return `<h3 data-anker="konto"><ha-icon icon="mdi:bank-transfer"></ha-icon>Kategorie im Konto</h3>
        <div class="klein">So teilt peBs Kontoauszüge die Buchung eines Kassenzettels auf (Kategorie dort als „Haupt/Unter“, Vorschläge beim Tippen). Leer = Standard. „neu“: gibt es dort noch nicht – entsteht mit dem ersten aufgeteilten Bon.</div>
        <datalist id="pebs-ek-konto2">${namen.map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
        ${zeilen}`;
    }

    // ------------------------------------------------------------------ Einstellungen und Hilfe
    _einstHtml() {
      const d = this._d;
      const q = d.stand?.quellen || {};
      const n = d.nachholen || {};
      const warten = this._wartend();
      const zeilen = [
        ["mdi:robot-outline", "peBs Assistent", q.assistent?.da ? `${q.assistent.kassenzettel || 0} Kassenzettel ausgewertet` : (q.assistent?.alt ? "zu alt – bitte auf 1.51.0 aktualisieren" : "nicht eingerichtet")],
        ["mdi:image-search-outline", "Werte lesen (ältere Bons, neu lesen)", q.lesen?.da ? `${q.lesen.auftraege || 0} Aufträge${q.lesen.naechster_lauf ? ` · nächster Lauf ${esc(zeit(q.lesen.naechster_lauf))}` : ""}` : "–"],
        ["mdi:bank-outline", "peBs Kontoauszüge", !q.konto?.da ? "nicht eingerichtet"
          : q.konto.einkaeufe ? `${q.konto.zugeordnet || 0} Bons einer Buchung zugeordnet`
            : q.konto.alt ? "zu alt – ab 1.26.0 teilt es Buchungen auf"
              : "verbunden – die Zuordnung kommt mit der nächsten Auswertung der Kontoauszüge"],
      ];
      const fehler = (d.stand?.fehler || []).filter(Boolean);
      const hk = this._hilfeK("herein", "So kommen Kassenzettel herein", [
          "<b>Fotografieren oder scannen</b> (z. B. mit der Kamera-App oder einer Scan-App wie Genius Scan) und im <b>peBs Assistenten</b> hochladen – oder als PDF in den Import-Ordner legen. Der Assistent legt sie nach Paperless; Claude liest bei der nächsten Auswertung jeden Artikel.",
          "<b>eBon</b>: Viele Ketten schicken den Kassenzettel per App oder Mail als PDF (z. B. REWE, Lidl Plus, dm). So ein PDF ist besser lesbar als jedes Foto – einfach weiterleiten bzw. hochladen.",
          "Lange Bons: am besten flach hinlegen und in Teilen fotografieren – mehrere Fotos werden im Assistenten zu einem Dokument.",
          "<b>Bar bezahlt</b>: Auch diese Bons zählen in Kategorien, Preisverlauf und Vergleich – nur ohne Buchung.",
        ]);
      return `<div class="einst">
        <h4><ha-icon icon="mdi:database-import-outline"></ha-icon>Quellen${hk.knopf}</h4>${hk.text}
        ${zeilen.map(([icon, name, text]) => `<div class="zeile"><div class="n"><ha-icon icon="${icon}"></ha-icon>${esc(name)}</div><div class="b"></div><div class="u">${text}</div></div>`).join("")}
        ${fehler.length ? `<div class="fehlertext">${esc(fehler.join(" · "))}</div>` : ""}
        <h4><ha-icon icon="mdi:history"></ha-icon>Ältere Kassenzettel aus Paperless</h4>
        <div class="klein">Kassenzettel, die schon in Paperless liegen (Dokumenttyp „Kassenzettel“), gibt die Karte zum Lesen an Claude – je Lauf ${6} Stück. Claude liest sie mit der nächsten geplanten Aufgabe.</div>
        ${n.zeit ? `<div class="klein">Zuletzt ${esc(zeit(n.zeit))}: ${n.fehler ? `<span class="fehlertext">${esc(n.fehler)}</span>` : `${n.gefunden ?? 0} in Paperless, ${n.neu ?? 0} an Claude gegeben${n.rest ? `, ${n.rest} noch übrig` : ""}`}</div>` : ""}
        ${warten ? `<div class="klein"><b>${warten}</b> warten auf Claude.</div>` : ""}
        <div class="knoepfe"><button class="k" data-aktion="nachholen"><ha-icon icon="mdi:history"></ha-icon>Jetzt nachholen</button></div>
      </div>`;
    }

    /* Kleines Fragezeichen am Abschnitt (ab 1.18.0, Wunsch des Nutzers vom 31.12.2026, gleich in allen peBs-Karten mit
       Abschnitts-Erklärungen): Die Erklärung eines einzelnen Abschnitts steht nicht oben hinter dem großen Fragezeichen,
       sondern hinter einem kleinen grünen Fragezeichen rechts in der Überschrift des Abschnitts. Liefert { knopf, text }:
       knopf gehört in die Überschrift, text direkt darunter. Tippen öffnet und schließt ohne Neuzeichnen; was offen ist,
       bleibt beim Neuzeichnen offen (_hkOffen). */
    _hilfeK(key, titel, punkte, nachsatz = "") {
      const liste = (punkte || []).filter(Boolean);
      if (!liste.length && !nachsatz) return { knopf: "", text: "" };
      if (!this._hkOffen) {
        this._hkOffen = new Set();
        (this.shadowRoot || this).addEventListener("click", (ev) => {
          const b = ev.target && ev.target.closest ? ev.target.closest("[data-hk]") : null;
          if (!b) return;
          ev.preventDefault();
          ev.stopPropagation();
          const k = b.dataset.hk, auf = !this._hkOffen.has(k), wurzel = this.shadowRoot || this;
          if (auf) this._hkOffen.add(k); else this._hkOffen.delete(k);
          wurzel.querySelectorAll(".hk-knopf").forEach((x) => {
            if (x.dataset.hk !== k) return;
            x.classList.toggle("an", auf);
            x.setAttribute("aria-expanded", String(auf));
            const i = x.querySelector("ha-icon");
            if (i) i.setAttribute("icon", auf ? "mdi:help-circle" : "mdi:help-circle-outline");
          });
          wurzel.querySelectorAll(".hk-text").forEach((x) => { if (x.dataset.hkText === k) x.hidden = !auf; });
        }, true);
      }
      const auf = this._hkOffen.has(String(key));
      const k = String(key).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
      const knopf = `<button type="button" class="hk-knopf${auf ? " an" : ""}" data-hk="${k}" aria-expanded="${auf}" aria-label="Erklärung: ${titel}" title="Erklärung: ${titel}"><ha-icon icon="${auf ? "mdi:help-circle" : "mdi:help-circle-outline"}"></ha-icon></button>`;
      const text = `<div class="hk-text" data-hk-text="${k}"${auf ? "" : " hidden"}><div class="hk-inhalt"><ul>${liste.map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div><button type="button" class="hk-zu" data-hk="${k}"><ha-icon icon="mdi:chevron-up"></ha-icon>Zuklappen</button></div>`;
      return { knopf, text };
    }

    _hilfe(key, titel, punkte, nachsatz = "") {
      if (!this._hilfeOffen) {
        this._hilfeOffen = new Set();
        const wurzel = this.shadowRoot || this;
        wurzel.addEventListener("click", (ev) => {
          const el = ev.target.closest?.("summary")?.parentElement;
          if (el?.dataset?.hilfe) { if (el.open) this._hilfeOffen.delete(el.dataset.hilfe); else this._hilfeOffen.add(el.dataset.hilfe); }
        }, true);
        wurzel.addEventListener("toggle", (ev) => {
          const el = ev.target;
          if (el?.dataset?.hilfe) { if (el.open) this._hilfeOffen.add(el.dataset.hilfe); else this._hilfeOffen.delete(el.dataset.hilfe); }
        }, true);
      }
      const html = `<details class="pebs-hilfe" data-hilfe="${key}"${this._hilfeOffen.has(key) ? " open" : ""}><summary><ha-icon icon="mdi:help-circle-outline"></ha-icon><span>${titel}</span><ha-icon class="pebs-hilfe-pfeil" icon="mdi:chevron-down"></ha-icon></summary><div class="pebs-hilfe-text"><ul>${punkte.filter(Boolean).map((p) => `<li>${p}</li>`).join("")}</ul>${nachsatz ? `<p>${nachsatz}</p>` : ""}</div></details>`;
      if (this._plTeile) { this._plTeile.push([String(key), html]); return ""; } // ab 1.17.0: hinter das Fragezeichen
      return html;
    }

    _hilfeAllgemein() {
      return this._hilfe("allgemein", "Wichtig zu wissen", [
        "<b>Sprung direkt zum Beleg (neu in 1.19):</b> „Beleg bearbeiten“ an einem Kassenzettel, der noch geprüft werden muss, öffnet im peBs Assistenten unter „Zu entscheiden“ nicht mehr nur die Liste „Einkäufe: Beleg prüfen“, sondern springt zu genau diesem Beleg – er ist dort umrandet. Braucht peBs Assistent ab 1.114. „Für wen war der Einkauf?“, Kategorie und „Zählt nicht mit“ bleiben hier am Kassenzettel – das ist Eintragen und Korrigieren, keine offene Frage.",
        "<b>Kleines Fragezeichen am Abschnitt (neu in 1.18):</b> Die Erklärung zu einem einzelnen Abschnitt steht jetzt direkt dort – hinter dem kleinen grünen <b>Fragezeichen</b> rechts in seiner Überschrift (bei „Preise gegenüber dem Vorjahr“ und in den Einstellungen bei „Quellen“). Tippen öffnet sie grün umrandet direkt darunter, ein zweiter Tipp oder „Zuklappen“ schließt sie. Das große Fragezeichen über der Karte erklärt weiter die Karte als Ganzes.",
        "<b>Fragezeichen und Zahnrad (neu in 1.17):</b> Alle Erklärungen stehen jetzt hinter dem <b>Fragezeichen</b> rechts über der Karte – immer nur die zu dem, was gerade offen ist, und darunter „Allgemein“. Das <b>Zahnrad</b> daneben öffnet die Einstellungen; dort stehen auch die Schalter „Im Menü mitzählen“. Nur die beiden Zeichen öffnen. Der Bereich geht direkt darunter auf (Erklärungen grün, Einstellungen blau umrandet) und lässt sich oben und unten über die Zeile mit dem Pfeil schließen.",
        "<b>Auf- und Zuklappen (neu in 1.17):</b> Jede aufklappbare Zeile zeigt rechts einen Doppelpfeil und reagiert auf ganzer Breite. Ist sie offen, steht an ihrem Ende die Zeile „Zuklappen“; ein Tipp auf die offene Überschrift schließt sie ebenfalls. Neu in 1.17.1: Aufklappbare Zeilen sind hinterlegt (zugeklappt grau, offen hellgrün bzw. in den Einstellungen hellblau) und schmaler, in den Einstellungen gibt es keine Trennlinien und Leerräume mehr vor den Überschriften, und die Versionsnummer steht rechts in der Kopfzeile neben dem Pfeil.",
        "<b>Jeder Beleg zählt (neu in 1.13):</b> Nicht nur Kassenzettel aus Läden, auch Belege von Restaurant, Imbiss, Tankstelle, Eintritt oder Friseur stehen hier mit allen Zeilen. Dafür gibt es die Kategorien Restaurant &amp; Imbiss, Eintritt &amp; Ausflüge, Tanken &amp; Laden und Dienstleistung &amp; Parken. Im Konto bleibt die Buchung in ihrer Kategorie, es zählt also nichts doppelt. Ältere Belege holt „nachholen“. Lange Bons gehen bis 1000 Zeilen (vorher 200).",
        "<b>Lotto &amp; Glücksspiel (neu in 1.12):</b> Lotto-Einzahlungen, Eurojackpot, Toto und Rubbellose haben eine eigene Kategorie und zählen nicht mehr unter „Sonstiges“ – auch auf Kassenzetteln, die schon gelesen sind. Steht Lotto mit Lebensmitteln auf einem Bon, zählt jede Zeile für sich.",
        "<b>Nicht lesbare Zeilen (neu in 1.11):</b> Kann Claude auf einem Kassenzettel etwas nicht lesen oder stimmt die Summe nicht, liest er ihn einmal von selbst mit den Bildern nach. Bleibt eine Zeile unlesbar, steht sie im peBs Assistenten unter „Zu entscheiden“ – mit Zeilennummer („Zeile 3 von 5“), dem Bild dieser Zeile und Feldern für Bezeichnung, Stückzahl, Einzelpreis und Kategorie. Was du dort einträgst, gilt nur für diesen Bon; passt die Summe dann nicht, sagt es die Meldung.",
        "<b>Nach einem Neustart (neu in 1.10.2):</b> Neu geholt wird erst, wenn Home Assistant fertig gestartet ist – ein paar Minuten danach ist alles aktuell. So hält das Einlesen den Start nicht auf.",
        "<b>Fragen an Claude als orange Zahl (neu in 1.10):</b> Hast du über „Claude fragen“ etwas gefragt, steht eine orange Zahl mit Sprechblase am Kassenzettel bzw. Produkt und am Reiter, an dem du gefragt hast – genauso links im Menü und oben am Tab. Sie zählt vom Absenden, bis du die Antwort gesehen hast (Eintrag aufklappen). Grau ist sie, wenn „Fragen an Claude“ im Balken über der Karte nicht mitzählt.",
        "<b>Zuletzt aktualisiert (neu in 1.9):</b> Beim ⟳ steht immer mit Datum und Uhrzeit, wann die Daten zuletzt geholt wurden. Drückst du darauf, dreht es sich, bis es fertig ist – danach steht dort die neue Zeit.",
        "<b>Im peBs Assistenten korrigieren</b> (neu in 1.7): Dort steht unter jedem Dokument „Verarbeitet und weitergeleitet an“. „Kein Einkauf“ zählt einen Kassenzettel hier nicht mehr mit. Rückgängig geht an derselben Stelle.",
        "<b>Dazu in anderen Integrationen (neu in 1.6):</b> Unter einem aufgeklappten Kassenzettel steht zugeklappt „Dazu in anderen Integrationen: …“, wenn die Zentrale im peBs Assistenten (ab 1.69) etwas dazu findet – über das Dokument, die Paperless-Kennung und die zugeordnete Buchung: die Zahlung und Hinweise in peBs Kontoauszüge, Garantien, Claude-Fragen und Aufgaben. Antippen zeigt alles, „Öffnen“ springt hin. Umgekehrt zeigen Buchungen und Dokumente dort den Kassenzettel von hier.",
        "<b>Claude antworten (neu in 1.5):</b> Hast du Claude über „Claude fragen“ zu einem Eintrag gefragt, steht unter der letzten Antwort <b>Antworten</b>. Das Feld öffnet sich genau dort; deine Antwort geht als weitere Frage zum selben Eintrag, und Claude sieht dazu seine Antwort davor.",
        "Hier steht jeder <b>Kassenzettel bis zum einzelnen Artikel</b>: was du wo gekauft hast, in welcher Kategorie, für wen – und wie sich die Preise entwickeln.",
        "<b>Woher</b>: Kassenzettel im peBs Assistenten hochladen (Foto, Scan oder eBon-PDF). Claude liest bei der Auswertung jede Zeile mit Preis, Menge, Packungsgröße, Kategorie und Sorte – ohne Kosten für eine KI in Home Assistant. Ältere Kassenzettel aus Paperless holt das Zahnrad nach.",
        "<b>Konto</b>: peBs Kontoauszüge findet die Kartenzahlung zum Bon und teilt sie nach den Kategorien der Artikel auf – in der Buchung steht dann der Kassenzettel mit allen Artikeln, und die Kategorien dort werden genauer.",
        "<b>Lernt mit</b>: Was du einmal änderst (Kategorie eines Produkts, für wen, welches Produkt eine Bonzeile ist), gilt auch für alle künftigen Käufe.",
        "<b>Kostenaufstellung</b> (neu in 1.1): Artikel, die einer bestimmten Person gelten, zählen in peBs Kostenaufstellung (ab 1.7) in der Gruppe dieser Person – je Kategorie, etwa Drogerie & Friseur oder Kleidung. Was für die Familie ist, bleibt dort draußen. Steht der ganze Kassenzettel dort schon als Beleg oder Buchung, wird er um diese Artikel gekürzt – nichts zählt doppelt.",
        "<b>Preisverlauf und Preisvergleich</b>: je Produkt über die Zeit und je Sorte zwischen den Läden – immer je kg, Liter oder Stück.",
        "<b>Dubletten von selbst (neu in 1.8):</b> Ist ein Kassenzettel sicher doppelt – gleicher Laden, Tag und Betrag und dazu dieselbe Uhrzeit oder lauter gleiche Preise –, zählt nur noch der ältere. Du bekommst nur eine Meldung (im peBs Assistenten oben unter „Zu tun“), keine Aufgabe. „Zurückholen“ dort oder „Wieder mitzählen“ hier macht es rückgängig. Gefragt wirst du nur noch, wenn es nicht sicher ist – dann stehen beide Kassenzettel direkt unter der Frage; was nur auf einem steht, ist orange.",
        "<b>Doppelt?</b> (neu in 1.2): Zwei Kassenzettel mit gleichem Laden, Tag und Betrag sind wohl derselbe Einkauf – etwa Papierbon und eBon aus der App oder zweimal gescannt. Sie stehen bei den Bons unter „Doppelt?“; im aufgeklappten Bon behältst du einen (die anderen zählen nicht mehr mit) oder merkst sie als verschiedene Einkäufe. Bis dahin zählen alle.",
        "Unklares (Artikel ohne Kategorie, Bons, deren Summe nicht stimmt, doppelte Kassenzettel) steht zusätzlich im peBs Assistenten unter „Zu entscheiden“.",
        "<b>Kassenzettel beim Entscheiden</b> (neu in 1.3): Unter „Zu entscheiden“ zeigt „Dokument anzeigen“ den Kassenzettel zum Eintrag (mit „Übernehmen“ steht er gleich über der Auswahl, bei „Doppelt?“ jeder in seiner Zeile). <b>Zeilen, die Claude nicht lesen konnte</b>, stehen dort einzeln – mit der Stelle auf dem Bon (zwischen welchen Zeilen). Kategorie wählen und, wenn du es lesen kannst, unter „Was ist es?“ den Namen eintippen: Daraus wird ein Produkt (gibt es den Namen schon, zählt die Zeile dort). Solche Zeilen teilen sich kein Produkt mehr – vorher landeten alle in einem gemeinsamen Produkt.",
      ]);
    }

    // ------------------------------------------------------------------ Diagramme (nach dem Aufbau, wenn die Breite bekannt ist)
    _zeichnen() {
      const d = this._d;
      if (!d) return;
      const breite = (el) => Math.max(260, el.clientWidth || this.clientWidth - 40);
      const mEl = this.shadowRoot.querySelector('.chart[data-chart="monate"]');
      if (mEl) {
        const alle = d.statistik?.monate || [];
        const monate = this._monate24 ? alle : alle.slice(-12);
        const reihen = BEREICHE.map(([b, name]) => ({
          name, farbe: this._bereichFarbe(b),
          werte: monate.map((m) => Object.entries(m.kategorien || {}).filter(([k]) => this._kat(k).bereich === b).reduce((a, [, v]) => a + v, 0)),
        }));
        const rest = monate.map((m, i) => Math.max(0, m.summe - reihen.reduce((a, r) => a + r.werte[i], 0)));
        if (rest.some((v) => v > 0.005)) reihen.push({ name: "nicht gelesen", farbe: this._dunkel ? GRAU_DUNKEL : GRAU_HELL, werte: rest });
        mEl.innerHTML = saeulen({
          breite: breite(mEl), hoehe: 190, labels: monate.map((m) => monatK(m.monat)), tipLabels: monate.map((m) => monatL(m.monat)), reihen,
          extra: (i) => `<br>${monate[i].bons} Kassenzettel`, titel: "Einkäufe je Monat",
        });
      }
      for (const el of this.shadowRoot.querySelectorAll('.chart[data-chart="preis"]')) {
        const p = this._produkt(el.dataset.produkt);
        if (!p) continue;
        const punkte = (p.verlauf || []).filter((v) => ok(v.wert)).map((v) => ({
          t: Date.parse(v.datum), y: v.wert, farbe: this._ladenFarbe(v.laden),
          tip: `<b>${esc(datum(v.datum))}</b><br><i style="background:${this._ladenFarbe(v.laden)}"></i>${esc(v.laden)}<br>${esc(wertText(v.wert, p.einheit))}<br>bezahlt ${esc(eur(v.preis))}`,
        }));
        el.innerHTML = preislinie({ breite: breite(el), hoehe: 170, punkte });
      }
    }

    // ------------------------------------------------------------------ Aktionen
    async _speichern(knopf, dienst, daten, danach) {
      return this._sp.speichern(knopf, async () => {
        let r;
        try {
          r = await this._dienst(dienst, daten);
        } catch (e) {
          return String(e.message || e);
        }
        if (r && r.ok === false) return r.fehler || "Nicht gespeichert.";
        if (danach) danach(r);
        if (r?.text) this._meldungSpaeter = String(r.text).trim(); // nach dem Neuzeichnen zeigen, sonst ist sie gleich weg
        await this._laden();
        return true;
      });
    }

    _a_tab(t) {
      this._tab = t;
      this._form = null;
      this._markiert = "";
      this._darstellen();
    }

    _a_einst() {
      this._einst = !this._einst;
      this._darstellen();
    }

    async _a_aktualisieren(_w, _x, knopf) {
      return PebsAktualisieren.anbinden(this.shadowRoot).aktualisieren(knopf, async () => {
        const r = await this._dienst("aktualisieren");
        await this._laden();
        if (r?.ok === false) return r.fehler || "Nicht aktualisiert.";
        const neu = (r?.neu || 0) + (r?.geaendert || 0);
        if (neu) this._meldung(`${neu} Kassenzettel neu oder geändert.`);
        return true;
      });
    }

    _a_zeitraum(z) {
      this._zeitraum = z;
      this._darstellen();
    }

    _a_monate24() {
      this._monate24 = !this._monate24;
      this._darstellen();
    }

    _a_katAlle() {
      if (this._offen.has("katalle")) this._offen.delete("katalle"); else this._offen.add("katalle");
      this._darstellen();
    }

    _a_teuerungZeigen() {
      this._tab = "uebersicht";
      this._scrollZu = "teuerung";
      this._darstellen();
    }

    _a_katBons(kat) {
      this._tab = "bons";
      this._bonFilter = "alle";
      this._bonKat = kat;
      this._bonLaden = "";
      this._bonZeit = this._zeitraum === "alle" ? "" : this._zeitraum;
      this._suche.bons = "";
      this._mehr.bons = 60;
      this._darstellen();
    }

    _a_bonsLaden(laden) {
      this._tab = "bons";
      this._bonFilter = "alle";
      this._bonKat = "";
      this._bonLaden = laden;
      this._bonZeit = this._zeitraum === "alle" ? "" : this._zeitraum;
      this._suche.bons = "";
      this._mehr.bons = 60;
      this._darstellen();
    }

    _a_bonsZeit(z) {
      this._tab = "bons";
      this._bonFilter = "alle";
      this._bonKat = "";
      this._bonLaden = "";
      this._bonZeit = z === "alle" ? "" : z;
      this._mehr.bons = 60;
      this._darstellen();
    }

    _a_bonFilter(f, tab) {
      this._bonFilter = f;
      if (tab) {
        this._tab = "bons";
        this._bonKat = "";
        this._bonLaden = "";
        this._bonZeit = "";
      }
      this._mehr.bons = 60;
      this._darstellen();
    }

    _a_bonFilterWeg(k) {
      if (k === "kat") this._bonKat = "";
      if (k === "laden") this._bonLaden = "";
      if (k === "zeit") this._bonZeit = "";
      this._darstellen();
    }

    _a_mehr(liste) {
      this._mehr[liste] = (this._mehr[liste] || 60) + 60;
      this._darstellen();
    }

    _a_bon(bid) {
      const k = `b:${bid}`;
      if (this._offen.has(k)) {
        this._offen.delete(k);
        if (this._form?.bon === bid) this._form = null;
      } else {
        this._offen.add(k);
      }
      this._markiert = "";
      this._darstellen();
    }

    _a_bonHolen(bid) {
      this._ladeBon(bid);
      this._darstellen();
    }

    _a_zumBon(bid) {
      if (!this._bon(bid)) {
        this._meldung("Diesen Kassenzettel gibt es nicht mehr.", true);
        return;
      }
      this._bonZeigen(bid);
      this._darstellen();
    }

    _a_pos(bid, key) {
      if (this._form?.art === "position" && this._form.bon === bid && this._form.key === key) this._form = null;
      else this._form = { art: "position", bon: bid, key, werte: { alle: true, produkt: "" } };
      this._darstellen();
    }

    _a_formZu() {
      this._form = null;
      this._darstellen();
    }

    _posAktuell() {
      const f = this._form;
      if (f?.art !== "position") return null;
      const b = this._bon(f.bon);
      const q = (b?.positionen || []).find((x) => x.key === f.key);
      return q ? { f, b, q } : null;
    }

    _a_posKat(kat, _x, knopf) {
      const p = this._posAktuell();
      if (!p) return;
      const alle = p.f.werte.alle !== false && !!p.q.produkt && !!kat;
      return this._speichern(knopf, "position", { bon: p.b.id, key: p.q.key, kategorie: kat, ...(alle ? { alle: true } : {}) });
    }

    _a_posFuer(name, _x, knopf) {
      const p = this._posAktuell();
      if (!p) return;
      const alle = p.f.werte.alle !== false && !!p.q.produkt;
      return this._speichern(knopf, "position", { bon: p.b.id, key: p.q.key, fuer: name, ...(alle ? { alle: true } : {}) });
    }

    _produktAusText(text) {
      const t = String(text || "").trim();
      const m = t.match(/#(p[\w-]+)$/);
      if (m && this._produkt(m[1])) return m[1];
      const gleich = this._produkte().filter((x) => x.name.toLowerCase() === t.toLowerCase());
      return gleich.length === 1 ? gleich[0].id : "";
    }

    _a_posProdukt(wert, _x, knopf) {
      const p = this._posAktuell();
      if (!p) return;
      let ziel = wert === "neu" ? "neu" : this._produktAusText(p.f.werte.produkt);
      if (!ziel) return this._sp.speichern(knopf, async () => "Bitte ein Produkt aus der Liste wählen.");
      return this._speichern(knopf, "position", { bon: p.b.id, key: p.q.key, produkt: ziel }, () => { p.f.werte.produkt = ""; });
    }

    // ab 1.4.0: die offene Zeile ohne Namen einem Artikel zuzählen – sie geht in ihm auf, das Formular schließt
    _a_posDazu(ziel, _x, knopf) {
      const p = this._posAktuell();
      if (!p) return;
      return this._speichern(knopf, "position", { bon: p.b.id, key: p.q.key, dazu: ziel }, () => { this._form = null; });
    }

    _a_posDazuWeg(von, _x, knopf) {
      const p = this._posAktuell();
      if (!p) return;
      return this._speichern(knopf, "position", { bon: p.b.id, key: von, dazu: "" });
    }

    _a_bonFuer(bid, name, knopf) {
      return this._speichern(knopf, "bon", { id: bid, fuer: name || "" });
    }

    _a_summeOk(bid, an, knopf) {
      return this._speichern(knopf, "bon", { id: bid, summe_ok: !!an });
    }

    _a_bonAus(bid, an, knopf) {
      return this._speichern(knopf, "bon", { id: bid, aus: !!an });
    }

    // ab 1.2.0: gleiche Kassenzettel – diesen behalten (die anderen zählen nicht mehr mit) oder verschiedene Einkäufe
    _a_doppeltBehalten(bid, _x, knopf) {
      const gruppe = this._doppelt(bid);
      if (!gruppe) return;
      return this._speichern(knopf, "doppelt", { ids: gruppe, aktion: "behalten", behalten: bid });
    }

    _a_doppeltVerschieden(bid, _x, knopf) {
      const gruppe = this._doppelt(bid);
      if (!gruppe) return;
      return this._speichern(knopf, "doppelt", { ids: gruppe, aktion: "verschieden" });
    }

    _a_notiz(bid) {
      this._form = { art: "notiz", bon: bid, werte: { notiz: this._bon(bid)?.notiz || "" } };
      this._darstellen();
      requestAnimationFrame(() => this.shadowRoot.querySelector('[data-f="notiz"]')?.focus());
    }

    _a_notizSpeichern(bid, _x, knopf) {
      const notiz = this._form?.art === "notiz" ? this._form.werte.notiz : "";
      return this._speichern(knopf, "bon", { id: bid, notiz: notiz || "" }, () => { this._form = null; });
    }

    async _a_nachlesen(bid, _x, knopf) {
      return this._speichern(knopf, "nachlesen", { id: bid });
    }

    async _a_nachholen(_w, _x, knopf) {
      return this._speichern(knopf, "nachholen", {});
    }

    async _a_bonAnsehen(bid) {
      const b = this._bon(bid);
      if (!b) return;
      if (b.dok && window.pebsAssistent?.oeffnen) {
        const offen = await window.pebsAssistent.oeffnen(this._hass, {
          ansicht: "dokument", dokument: b.dok, titel: "Kassenzettel", zurueck: location.pathname + location.search,
          zurueckText: "Zurück zu den Einkäufen", herkunft: "Einkäufe",
        });
        if (offen) return;
      }
      if (b.paperless_id && this._hass?.user?.is_admin) {
        // Paperless-Dokument über den Assistenten (nur für Administratoren), mit kurz gültiger Unterschrift
        const fenster = window.open("", "_blank");
        try {
          const r = await this._hass.callWS({ type: "auth/sign_path", path: `/api/pebs_assistent/paperless/${encodeURIComponent(b.paperless_id)}`, expires: 3600 });
          if (fenster) {
            fenster.opener = null;
            fenster.location.href = r.path;
          } else location.assign(r.path);
          return;
        } catch (e) {
          fenster?.close();
          this._meldung(`Kassenzettel nicht zu öffnen: ${e.message || e}`, true);
          return;
        }
      }
      this._meldung("Der Kassenzettel lässt sich hier nicht öffnen – der peBs Assistent ist nicht erreichbar.", true);
    }

    async _a_zurBuchung(bid) {
      const b = this._bon(bid);
      const bu = b?.buchung;
      if (!bu) return;
      let ort = null;
      try { ort = await window.pebsEinkaeufe.ort(this._hass); } catch (_e) { ort = null; }
      const pfad = ort?.konto?.pfad;
      if (!pfadOk(pfad)) {
        this._meldung("Die Karte von peBs Kontoauszüge steht auf keinem Dashboard.", true);
        return;
      }
      const wort = String(bu.name || "").split(/\s+/).find((w) => w.length >= 3) || "";
      const suche = [wort.slice(0, 40), ok(bu.betrag) ? Math.abs(bu.betrag).toFixed(2).replace(".", ",") : ""].filter(Boolean).join(" ");
      navigieren(`${pfad}?pebs_suche=${encodeURIComponent(suche)}`);
    }

    /* ab 1.14.0: das Belegformular steht nur im peBs Assistenten – offene Belege unter „Zu entscheiden“, abgeschlossene
       im Dokument unter „Beleg bearbeiten“. */
    async _a_belegBearbeiten(bid) {
      const b = this._bon(bid);
      if (!b) return;
      const zu = !!this._d?.beleg?.[bid]?.zu;
      const gemeinsam = { zurueck: location.pathname + location.search, zurueckText: "Zurück zu den Einkäufen", herkunft: "Einkäufe" };
      const offen = await window.pebsAssistent?.oeffnen?.(this._hass, zu && b.dok
        ? { ansicht: "dokument", dokument: b.dok, titel: "Beleg bearbeiten", beleg: true, ...gemeinsam }
        : { ansicht: "entscheiden", ziel: DOMAIN, gruppe: "beleg", eintrag: bid, ...gemeinsam }); // ab 1.19.0: direkt zu diesem Beleg
      if (!offen) this._meldung("Der peBs Assistent ist nicht erreichbar.", true);
      else if (zu && !b.dok) this._meldung("Dieser Beleg liegt nur in Paperless – ändern lässt er sich hier am Artikel.", true);
    }

    async _a_entscheiden(gruppe) {
      const offen = await window.pebsAssistent?.oeffnen?.(this._hass, {
        ansicht: "entscheiden", ziel: DOMAIN, gruppe, zurueck: location.pathname + location.search,
        zurueckText: "Zurück zu den Einkäufen", herkunft: "Einkäufe",
      });
      if (!offen) this._meldung("Der peBs Assistent ist nicht erreichbar.", true);
    }

    async _a_hochladen() {
      const offen = await window.pebsAssistent?.oeffnen?.(this._hass, {
        ansicht: "hochladen", zurueck: location.pathname + location.search, zurueckText: "Zurück zu den Einkäufen", herkunft: "Einkäufe",
      });
      if (!offen) this._meldung("Der peBs Assistent ist nicht erreichbar.", true);
    }

    _a_produkt(pid) {
      const k = `pr:${pid}`;
      if (this._tab !== "produkte") {
        this._form = null;
        this._produktZeigen(pid);
        this._darstellen();
        return;
      }
      if (this._offen.has(k)) {
        this._offen.delete(k);
        if (this._form?.id === pid) this._form = null;
      } else {
        this._offen.add(k);
        const p = this._produkt(pid);
        if (p && p.anzahl > (p.verlauf || []).length && this._produktOffen !== pid) {
          this._produktOffen = pid;
          this._laden();
        }
      }
      this._markiert = "";
      this._darstellen();
    }

    _a_alleKaeufe(pid) {
      const k = `prk:${pid}`;
      if (this._offen.has(k)) this._offen.delete(k); else this._offen.add(k);
      const p = this._produkt(pid);
      if (p && p.anzahl > (p.verlauf || []).length && this._produktOffen !== pid) {
        this._produktOffen = pid;
        this._laden();
        return;
      }
      this._darstellen();
    }

    _a_produktSort(s) {
      this._produktSort = s;
      this._darstellen();
    }

    _a_produktForm(pid) {
      const p = this._produkt(pid);
      if (!p) return;
      this._form = { art: "produkt", id: pid, werte: { name: p.name, sorte: p.sorte || "", kategorie: p.kategorie, konto: p.konto || "",
        inhalt: p.inhalt ?? "", inhalt_einheit: p.inhalt_einheit || "", fuer: p.fuer || "", zu: "" } };
      this._darstellen();
    }

    _a_produktSpeichern(pid, _x, knopf) {
      const w = this._form?.art === "produkt" ? this._form.werte : null;
      if (!w) return;
      const p = this._produkt(pid) || {};
      const daten = { id: pid };
      if (w.name.trim() !== p.name) daten.name = w.name.trim();
      if ((w.sorte || "") !== (p.sorte || "")) daten.sorte = w.sorte;
      if (w.kategorie !== p.kategorie) daten.kategorie = w.kategorie;
      if ((w.konto || "") !== (p.konto || "")) daten.konto = w.konto;
      const inhalt = String(w.inhalt ?? "").trim().replace(",", ".");
      if (inhalt && !(Number(inhalt) > 0)) return this._sp.speichern(knopf, async () => "Packungsgröße bitte als Zahl, z. B. 500 oder 1,5.");
      if (inhalt !== String(p.inhalt ?? "") || (w.inhalt_einheit || "") !== (p.inhalt_einheit || "")) {
        if (inhalt && !w.inhalt_einheit) return this._sp.speichern(knopf, async () => "Bitte die Einheit der Packung wählen.");
        daten.inhalt = inhalt ? Number(inhalt) : "";
        daten.inhalt_einheit = w.inhalt_einheit || "";
      }
      if ((w.fuer || "") !== (p.fuer || "")) daten.fuer = w.fuer || "";
      if (Object.keys(daten).length === 1) {
        this._form = null;
        this._darstellen();
        return;
      }
      return this._speichern(knopf, "produkt", daten, () => { this._form = null; });
    }

    _a_produktZu(pid, _x, knopf) {
      const w = this._form?.art === "produkt" ? this._form.werte : null;
      const ziel = this._produktAusText(w?.zu);
      if (!ziel) return this._sp.speichern(knopf, async () => "Bitte ein Produkt aus der Liste wählen.");
      return this._speichern(knopf, "produkt", { id: pid, zu: ziel }, () => {
        this._form = null;
        this._offen.delete(`pr:${pid}`);
        this._offen.add(`pr:${ziel}`);
        this._scrollZu = `pr:${ziel}`;
      });
    }

    _a_kat(kat) {
      const k = `k:${kat}`;
      if (this._offen.has(k)) this._offen.delete(k); else this._offen.add(k);
      this._darstellen();
    }

    _a_kontoSpeichern(kat, _x, knopf) {
      const k = this._kat(kat);
      const wert = (this._kontoWerte[kat] ?? k.konto ?? "").trim();
      return this._speichern(knopf, "konto_zuordnung", { kategorie: kat, konto: wert === (k.konto_standard || "") ? "" : wert }, () => { delete this._kontoWerte[kat]; });
    }

    _a_vglAlle() {
      if (this._offen.has("vgl_alle")) this._offen.delete("vgl_alle"); else this._offen.add("vgl_alle");
      this._darstellen();
    }

    _a_einzeln() {
      if (this._offen.has("einzeln")) this._offen.delete("einzeln"); else this._offen.add("einzeln");
      this._darstellen();
    }
  }

  customElements.define(TAG, EinkaeufeKarte);

  // Sprung aus anderen peBs-Karten (Kontoauszüge: Buchung mit Kassenzettel; Assistent: Chip „N Artikel“) –
  // false, wenn die Karte auf keinem Dashboard steht
  window.pebsEinkaeufe = Object.assign(window.pebsEinkaeufe || {}, {
    version: VERSION,
    da(hass) { return !!(hass && hass.services && hass.services[DOMAIN]); },
    async ort(hass) {
      const c = this._ortCache;
      if (c && Date.now() - c.zeit < 5 * 60000) return c.wert;
      const wert = await hass.callWS({ type: `${DOMAIN}/ort` });
      this._ortCache = { zeit: Date.now(), wert };
      return wert;
    },
    async oeffnen(hass, auftrag = {}) {
      if (!this.da(hass)) return false;
      let ort;
      try { ort = await this.ort(hass); } catch (_err) { return false; }
      if (!ort || !pfadOk(ort.pfad)) return false;
      const q = new URLSearchParams();
      if (auftrag.bon) q.set(PARAM, String(auftrag.bon).slice(0, 60));
      if (auftrag.produkt) q.set(PARAM_PRODUKT, String(auftrag.produkt).slice(0, 60));
      navigieren(`${ort.pfad}${q.toString() ? `?${q.toString()}` : ""}`);
      return true;
    },
  });

  window.customCards = window.customCards || [];
  if (!window.customCards.some((c) => c.type === TAG)) {
    window.customCards.push({ type: TAG, name: "peBs Einkäufe", description: "Kassenzettel bis zum einzelnen Artikel: Kategorien, für wen, Preisverlauf, Preisvergleich zwischen Läden und persönliche Teuerung", preview: false, documentationURL: "https://github.com/bryce2071/peBs-ha-einkaeufe" });
  }
  console.info(`%c peBs Einkäufe ${VERSION} `, "background:#f47230;color:#fff;border-radius:3px");
})();
