/* Powergaming mit Prozenten – Schadensrechner im Browser.
 * Alle Zahlen kommen aus der Rechenmaschine (../engine.js) und den Daten (../gegenstaende.json).
 * Hier wird nur dargestellt, nicht gerechnet (außer Bonus = Schaden − Grundschaden und Summen). */
import { erzeuge } from '../engine.js';
import * as kt from '../layout/kartentext.js';   // dieselben Kartentexte wie die gedruckten Gegenstandskarten
import { uebersichtIds } from '../layout/uebersichten.js';   // Inhalt der laminierten Übersichten, wie build-karten.js

const ICONS = '../layout/assets/icons-web/';            // 192 px WebP, erzeugt mit layout/make-web-icons.py
const ICONS_ERSATZ = '../layout/assets/icons-klein/';   // 300 px JPG, falls ein WebP fehlt
const SLOTS = [
  { key: 'waffe', titel: 'Waffe' },
  { key: 'ruestung', titel: 'Rüstung' },
  { key: 'zauber', titel: 'Zaubergegenstand' }
];
/* Würfel: 1–2 Minimum, 3–4 Mittelwert, 5–6 Maximum. profil() nennt den Mittelwert „mittel“, treffer()/kampf() „avg“. */
const MODI = [
  { key: 'min', titel: 'Min', wuerfel: '1–2', treffer: 'min' },
  { key: 'mittel', titel: 'Mittel', wuerfel: '3–4', treffer: 'avg' },
  { key: 'max', titel: 'Max', wuerfel: '5–6', treffer: 'max' }
];

const MAX_N = 60;            // höchstens so viele Angriffe im Verlauf
let rpg, daten;
let einheiten = [];         // [{nr, titel, ids}] – welche Gegenstände/Gegner im Arbeitsblatt der Einheit vorkommen
const zu = new Set();      // eingeklappte Abschnitte
const STANDARD = {
  waffe: null, ruestung: null, zauber: null, nachtraeglichAuf: '', gegner: null,
  n: null,                     // Anzahl Angriffe im Verlauf (null = automatisch)
  stufe: null,                 // gewählte Stufen, z. B. '3,8' (null = alle)
  modus: 'mittel',              // Standardrechnung im Material; „Alle“ bleibt wählbar
  rechenweg: 'bonus'
};
const zustand = { ...STANDARD };

/* ---------- Hilfen ---------- */
const $ = sel => document.querySelector(sel);
const el = (tag, attrs = {}, ...kinder) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kinder.flat()) if (k !== null && k !== undefined && k !== false) e.append(k);
  return e;
};
/** Wie replaceChildren, überspringt aber null/false und glättet Arrays. */
const fuellen = (ziel, ...kinder) => ziel.replaceChildren(...kinder.flat(Infinity).filter(k => k !== null && k !== undefined && k !== false));
/** Icon eines Gegenstands oder Gegners. */
const icon = (id, attrs = {}) => el('img', { src: ICONS + id + '.webp', alt: '', width: 192, height: 192, ...attrs,
  onerror: ev => { if (!ev.target.src.endsWith('.jpg')) ev.target.src = ICONS_ERSATZ + id + '.jpg'; } });
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, ...kinder) => {
  const e = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) e.setAttribute(k, v);
  kinder.flat(Infinity).forEach(k => k !== null && k !== undefined && e.append(k));
  return e;
};
/* Zeichen als SVG in einer Strichstärke und in Textfarbe (Emojis sehen auf jedem Gerät anders aus) */
const zeichen = (inhalt, klasse = '') => svg('svg', { viewBox: '0 0 16 16', class: 'zeichen ' + klasse, 'aria-hidden': 'true' }, inhalt);
const strich = d => svg('path', { d, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
const wuerfel = () => zeichen([
  svg('rect', { x: 1.8, y: 1.8, width: 12.4, height: 12.4, rx: 2.6, fill: 'none', stroke: 'currentColor', 'stroke-width': 1.6 }),
  [[5.2, 5.2], [10.8, 5.2], [8, 8], [5.2, 10.8], [10.8, 10.8]].map(([cx, cy]) => svg('circle', { cx, cy, r: 1.15, fill: 'currentColor' }))]);
const haken = () => el('span', { class: 'ok' }, ' ', zeichen(strich('M3 8.5l3.4 3.5L13 4.5')), el('span', { class: 'sr' }, ' besiegt'));
const zahl = x => rpg.fmt(Math.abs(x) < 1e-9 ? 0 : x);
const prozent = p => (p >= 0 ? '+' : '−') + zahl(Math.abs(p)) + ' %';
const faktorText = f => zahl(f);
const aktiveModi = () => (zustand.modus === 'alle' ? MODI : MODI.filter(m => m.key === zustand.modus));
const build = () => {
  const b = {};
  SLOTS.forEach(s => { if (zustand[s.key]) b[s.key] = zustand[s.key]; });
  if (zustand.nachtraeglichAuf) b.nachtraeglichAuf = zustand.nachtraeglichAuf;
  return b;
};
const gewaehlteStufen = () => (zustand.stufe ? zustand.stufe.split(',').map(Number) : []);
/** Sichtbar ist, was in einem Arbeitsblatt der gewählten Stufen vorkommt (keine Stufe gewählt = alles). */
const sichtbar = item => {
  const st = gewaehlteStufen();
  return !st.length || einheiten.some(e => st.includes(e.nr) && e.ids.has(item.id));
};

/* ---------- Zustand in der Adresse (Link teilen, Neuladen) ---------- */
const SCHLUESSEL = ['waffe', 'ruestung', 'zauber', 'nachtraeglichAuf', 'gegner', 'n', 'stufe', 'modus', 'rechenweg'];
function ausAdresse() {
  const p = new URLSearchParams(location.hash.slice(1));
  for (const k of SCHLUESSEL) if (p.has(k)) zustand[k] = p.get(k) || (k === 'nachtraeglichAuf' ? '' : null);
  SLOTS.forEach(s => { const id = zustand[s.key]; if (id && !daten.gegenstaende.some(i => i.id === id && i.slot === s.key)) zustand[s.key] = null; });
  if (zustand.gegner && !daten.gegner.some(g => g.id === zustand.gegner)) zustand.gegner = null;
  if (zustand.modus !== 'alle' && !MODI.some(m => m.key === zustand.modus)) zustand.modus = STANDARD.modus;      // Tippfehler im Link
  if (!['bonus', 'faktor'].includes(zustand.rechenweg)) zustand.rechenweg = STANDARD.rechenweg;
  if (!daten.quellen.includes(zustand.nachtraeglichAuf)) zustand.nachtraeglichAuf = '';
  const gueltig = gewaehlteStufen().filter(n => einheiten.some(e => e.nr === n));
  zustand.stufe = gueltig.length ? [...new Set(gueltig)].sort((a, b) => a - b).join(',') : null;
  zustand.n = zustand.n && Number(zustand.n) >= 1 ? Math.min(MAX_N, Math.round(Number(zustand.n))) : null;
}
function inAdresse() {
  const p = new URLSearchParams();
  for (const k of SCHLUESSEL) if (zustand[k]) p.set(k, zustand[k]);
  history.replaceState(null, '', '#' + p.toString());
}

/* ---------- Texte ---------- */
function aufbauText(a) {
  if (a.art === 'zins') return `Jeder Angriff macht ${zahl(a.prozent)} % mehr Schaden als der vorherige.`;
  if (a.art === 'linear') return a.betrag !== undefined ? `Jeder Angriff macht ${zahl(a.betrag)} SP mehr als der vorherige.` : `Jeder Angriff macht ${zahl(a.prozent)} % des ersten Angriffs mehr.`;
  return '';
}

/* ---------- Karten wie im Material (Texte aus layout/kartentext.js, wie die gedruckten Karten) ---------- */
function bildKarte(id, name) {
  return icon(id, { class: 'karte-bild', alt: name });
}
function karteRahmen(name, typ, inhalt, fuss) {
  return el('article', { class: 'karte' },
    el('h3', { class: 'karte-name' }, name),
    el('p', { class: 'karte-typ' }, typ),
    el('div', { class: 'karte-inhalt' }, inhalt),
    fuss);
}
/** Gegenstandskarte: Bild, Schadenstabelle (nur Waffen), fett die Modifikatoren/Effekte, unten das Würfelband. */
function gegenstandKarte(it, extra = null) {
  const tb = kt.tabelle(it);
  let tabelle = null;
  if (tb.length) {
    const fest = kt.alleFest(tb);
    const kopf = fest ? ['Schadensart', kt.KOPF_FEST] : ['Schadensart', 'Min', 'Mittel', 'Max'];
    tabelle = el('table', { class: 'karte-tabelle' },
      el('thead', {}, el('tr', {}, kopf.map(k => el('th', { scope: 'col' }, k)))),
      el('tbody', {}, tb.map(z => el('tr', {}, el('th', { scope: 'row' }, z.quelle),
        (fest ? [z.mittel] : [z.min, z.mittel, z.max]).map(v => el('td', {}, zahl(v)))))));
  }
  const mods = kt.modZeilen(it);
  const beschreibung = it.beschreibung && !tb.length && !kt.absolutZeilen(it).length ? it.beschreibung : null;
  return karteRahmen(it.name, it.typ, [
    bildKarte(it.id, it.name),
    el('div', { class: 'karte-rechts' }, tabelle,
      mods.length ? el('ul', { class: 'karte-mods' }, mods.map(m => el('li', {}, m))) : null,
      beschreibung ? el('p', { class: 'karte-text' }, beschreibung) : null,
      extra)
  ], kt.hatWuerfel(it) ? el('p', { class: 'karte-wuerfel' }, 'Würfel:  1–2 = Min ·  3–4 = Mittel ·  5–6 = Max') : null);
}
/** Gegnerkarte: Bild, Lebenspunkte, Eigenschaften. */
function gegnerKarte(g) {
  return karteRahmen(g.name, 'Gegner', [
    bildKarte(g.id, g.name),
    el('div', { class: 'karte-rechts' },
      el('p', { class: 'karte-lp' }, `Lebenspunkte (LP): ${zahl(g.lp)}`),
      el('ul', { class: 'karte-mods' }, kt.gegnerZeilen(g).map(z => el('li', {}, z))))
  ], null);
}
const karteVon = id => (daten.gegner.some(g => g.id === id) ? gegnerKarte(rpg.gegner(id)) : gegenstandKarte(rpg.item(id)));

/* ---------- Karte beim Zeigen (Maus), Tippen (Touch) oder Tastatur-Fokus ----------
 * Maus: erst nach kurzer Verzögerung (Durchfahren des Rasters zeigt nichts), danach beim Weiterwandern sofort.
 * Tastatur und Wechsel zwischen Icons: ohne Animation. Ein-/Ausblenden über CSS-Transitions (.offen, .sofort). */
const VERZOEGERUNG = 250, WARM = 300;      // ms
const pop = { el: null, id: null, fest: false, zeiger: 'mouse', offen: false, timer: 0, warmBis: 0 };
function zeigeKarte(id, anker, fest = false, sofort = false) {
  clearTimeout(pop.timer);
  if (!anker) return versteckeKarte(true);
  const warOffen = pop.offen;
  if (pop.id !== id) fuellen(pop.el, karteVon(id));
  pop.id = id; pop.fest = fest;
  if (pop.anker !== anker) pop.anker?.removeAttribute('aria-describedby');
  pop.anker = anker; anker.setAttribute('aria-describedby', 'karte-pop');      // Vorlesehilfen lesen die Karte zum Icon mit
  const r = anker.getBoundingClientRect(), b = pop.el.offsetWidth, h = pop.el.offsetHeight, rand = 8;
  const unten = r.bottom + 8 + h <= innerHeight - rand || r.top - 8 - h < rand;
  let y = unten ? r.bottom + 8 : r.top - 8 - h;
  y = Math.max(rand, Math.min(y, innerHeight - h - rand));
  const x = Math.max(rand, Math.min(r.left + r.width / 2 - b / 2, innerWidth - b - rand));
  pop.el.style.left = x + 'px'; pop.el.style.top = y + 'px';
  // Herkunft: die Karte wächst aus dem Icon heraus (unter dem Icon von oben, über dem Icon von unten)
  pop.el.dataset.seite = unten ? 'unten' : 'oben';
  pop.el.style.transformOrigin = `${Math.round(r.left + r.width / 2 - x)}px ${unten ? '0' : '100%'}`;
  pop.el.classList.toggle('sofort', warOffen || sofort);
  void pop.el.offsetWidth;                 // Startzustand festhalten, dann einblenden
  pop.el.classList.add('offen');
  pop.el.setAttribute('aria-hidden', 'false');
  pop.offen = true;
}
function versteckeKarte(auchFest = false) {
  clearTimeout(pop.timer);
  if (pop.fest && !auchFest) return;
  if (pop.offen) pop.warmBis = performance.now() + WARM;
  pop.el.classList.remove('sofort', 'offen');      // Ausblenden immer mit (kurzer) Transition
  pop.el.setAttribute('aria-hidden', 'true');
  pop.anker?.removeAttribute('aria-describedby');
  pop.offen = false; pop.id = null; pop.fest = false; pop.anker = null;
}

/* ---------- Auswahl: nur Icons ---------- */
function kachel(item, slot, onwahl) {
  const id = item.id;
  return el('button', {
    type: 'button', class: 'kachel', 'aria-pressed': String(zustand[slot] === id), 'aria-label': item.name, 'data-fokus': 'k-' + id, 'data-id': id, 'data-slot': slot,
    onpointerdown: ev => { pop.zeiger = ev.pointerType; },
    onpointerenter: ev => {
      if (ev.pointerType !== 'mouse') return;
      const anker = ev.currentTarget;
      if (pop.offen || performance.now() < pop.warmBis) zeigeKarte(id, anker, false, true);
      else { clearTimeout(pop.timer); pop.timer = setTimeout(() => zeigeKarte(id, anker), VERZOEGERUNG); }
    },
    onpointerleave: ev => { if (ev.pointerType === 'mouse') versteckeKarte(); },
    onfocus: ev => { if (ev.currentTarget.matches(':focus-visible')) zeigeKarte(id, ev.currentTarget, false, true); },   // Tastatur: ohne Animation
    onblur: () => { if (!pop.fest) versteckeKarte(); },
    onclick: ev => {
      const touch = pop.zeiger === 'touch' || pop.zeiger === 'pen';
      onwahl();
      // Auf Touch-Geräten bleibt die Karte des getippten Icons stehen, bis woanders getippt wird
      if (touch) zeigeKarte(id, ev.currentTarget, true);
    }
  }, icon(id, { loading: 'lazy', draggable: 'false' }));
}

function wahlText(key) {
  if (key === 'gegner') return zustand.gegner ? rpg.gegner(zustand.gegner).name : 'ohne Gegner';
  return zustand[key] ? rpg.item(zustand[key]).name : 'nichts gewählt';
}
function abschnitt(key, titel, inhalt, klasse = '') {
  return el('details', { class: 'slot ' + klasse, open: !zu.has(key), ontoggle: ev => { if (ev.target.open) zu.delete(key); else zu.add(key); } },
    el('summary', {}, el('span', { class: 'slot-titel' }, titel), el('span', { class: 'slot-wahl', 'data-slot': key }, wahlText(key))),
    inhalt);
}

/* Das Raster wird nur neu gebaut, wenn sich die Stufe ändert. Sonst werden nur Auswahl und Beschriftung angepasst –
 * so bleiben die Icons dieselben Elemente, und Übergänge (goldener Rand) können laufen. */
let rasterStufe;                 // undefined = noch nie gebaut
function zeichneAuswahl() {
  const ziel = $('#auswahl');
  if (rasterStufe === zustand.stufe && ziel.childElementCount) {
    ziel.querySelectorAll('.kachel').forEach(k => k.setAttribute('aria-pressed', String(zustand[k.dataset.slot] === k.dataset.id)));
    ziel.querySelectorAll('.slot-wahl').forEach(sp => { sp.textContent = wahlText(sp.dataset.slot); });
    return;
  }
  rasterStufe = zustand.stufe;
  ziel.replaceChildren();
  SLOTS.forEach(s => {
    const items = daten.gegenstaende.filter(i => i.slot === s.key && sichtbar(i));
    if (!items.length) return;              // in den gewählten Stufen keine Gegenstände dieser Art: Abschnitt weglassen
    ziel.append(abschnitt(s.key, s.titel,
      el('div', { class: 'raster', role: 'group', 'aria-label': s.titel }, items.map(i => kachel(i, s.key, () => {
          zustand[s.key] = zustand[s.key] === i.id ? null : i.id;      // nochmal tippen = abwählen
          if (s.key === 'ruestung') zustand.nachtraeglichAuf = '';
          aktualisieren();
        })))));
  });
  const gegner = daten.gegner.filter(sichtbar);
  if (gegner.length) ziel.append(abschnitt('gegner', 'Gegner',
    el('div', { class: 'raster', role: 'group', 'aria-label': 'Gegner' }, gegner.map(x => kachel(x, 'gegner', () => {
        zustand.gegner = zustand.gegner === x.id ? null : x.id;
        aktualisieren();
      }))), 'slot-gegner'));
}

/* ---------- Ausrüstung: kompakte Liste (breit) bzw. Raster 2 × 2 (schmal) ----------
 * Keine verschachtelten Karten: Icon, Name, die Werte als schlanke Tabelle und Modifikatoren als Marken.
 * Die vollständige Karte erscheint beim Zeigen auf das Icon (wie in der Auswahl) oder beim Antippen. */
function ablegen(titel, onclick) {
  return el('button', { type: 'button', class: 'ablegen', 'aria-label': titel + ' ablegen', title: 'ablegen', 'data-fokus': 'ab-' + titel, onclick }, zeichen(strich('M3 3l10 10M13 3L3 13')));
}
/** Icon, das wie in der Auswahl die ganze Karte zeigt (Maus: Zeigen, Touch/Tastatur: Antippen). */
function kartenIcon(id, name) {
  return el('button', {
    type: 'button', class: 'mini-icon', 'aria-label': `Karte ${name} zeigen`, 'data-fokus': 'mi-' + id,
    onpointerdown: ev => { pop.zeiger = ev.pointerType; },
    onpointerenter: ev => {
      if (ev.pointerType !== 'mouse') return;
      const anker = ev.currentTarget;
      if (pop.offen || performance.now() < pop.warmBis) zeigeKarte(id, anker, false, true);
      else { clearTimeout(pop.timer); pop.timer = setTimeout(() => zeigeKarte(id, anker), VERZOEGERUNG); }
    },
    onpointerleave: ev => { if (ev.pointerType === 'mouse') versteckeKarte(); },
    onclick: ev => { if (pop.fest && pop.id === id) versteckeKarte(true); else zeigeKarte(id, ev.currentTarget, true); }
  }, icon(id, { draggable: 'false' }));
}
const ART_KLASSE = q => 'art art-' + q.toLowerCase();
/** Schadenstabelle der Waffe: Schadensart | Min | Ø | Max (feste Werte über alle drei Spalten). */
function werteTabelle(it) {
  const tb = kt.tabelle(it);
  if (!tb.length) return null;
  return el('table', { class: 'mini-werte' },
    // nur feste Werte: Min/Ø/Max wäre leer
    kt.alleFest(tb) ? null : el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, el('span', { class: 'sr' }, 'Schadensart')),
      ['Min', 'Ø', 'Max'].map(k => el('th', { scope: 'col' }, k)))),
    el('tbody', {}, tb.map(z => el('tr', {}, el('th', { scope: 'row' }, el('span', { class: ART_KLASSE(z.quelle) }, z.quelle)),
      z.fest ? el('td', { colspan: 3, class: 'fest' }, `${zahl(z.mittel)} (fest)`)
        : [z.min, z.mittel, z.max].map(v => el('td', {}, zahl(v)))))));
}
/* Kurzschreibweise für die Marken (nur Anzeige; die Karte beim Icon zeigt den vollen Kartentext).
 * Einheitlich: Zahl + Schadensart ohne „schaden“, z. B. „+50 % BLITZ“, „+50 PHYSISCH“, „kein ELEMENTAR“. */
const KURZ = [
  [/^Verursacht keinen ELEMENTAR- oder PHYSISCHschaden$/, ['kein ELEMENTAR', 'kein PHYSISCH']],
  [/^Verursacht keinen (\S+?)schaden$/, ['kein $1']],
  [/^(\d+) % jedes Grundschadens werden zu (\S+?)schaden$/, ['$1 % jedes Grundschadens → $2']],
  [/^Alle Modifikatoren wirken verdoppelt auf (\S+?)schaden$/, ['alle Modifikatoren × 2 auf $1']],
  [/^Schaden AUF (\S+ %) \((\S+)\)$/, ['AUF $1 $2']],
  [/^Jeder Angriff: \+(\S+ %) Schaden \(Zinsen.*\)$/, ['+$1 pro Angriff (Zins)']],
  [/^Jeder Angriff: (\S+) SP mehr \(fest\)$/, ['+$1 SP pro Angriff']],
  [/^Nachträglich: .*um (\S+ %)$/, ['nachträglich +$1 auf eine Schadensart']],
  [/^Immun gegen (\S+?)schaden$/, ['immun gegen $1']],
  [/^Keine Widerstände$/, ['keine Widerstände']],
  [/^Erleidet (\S+ %) weniger (\S+?)schaden$/, ['−$1 $2']],
  [/^Erleidet nur noch (\S+ %) des (\S+?)schadens$/, ['AUF $1 $2']],
  [/^([+−-]\S+ %) erlittener (\S+?)schaden$/, ['$1 $2']],
];
function kurzform(text) {
  const x = text.replace(/\s+/g, ' ').trim();
  for (const [muster, ersatz] of KURZ) if (muster.test(x)) return ersatz.map(e => x.replace(muster, e));
  return [x.replace(/\b([A-ZÄÖÜ]{3,})schaden\b/g, '$1')];     // „+50 PHYSISCHschaden“ → „+50 PHYSISCH“
}
/** Modifikatoren/Effekte einheitlich als Marken; Erläuterungen in Klammern (Min · Mittel · Max) klein darunter. */
function effektZeilen(texte, klasse = () => '') {
  const marken = [], rest = [];
  for (const t of texte) {
    const x = t.replace(/\s+/g, ' ').trim();
    if (/^\(.*\)$/.test(x)) rest.push(el('p', { class: 'mini-klein' }, x.slice(1, -1).replace('Mittel', 'Ø')));
    else for (const k of kurzform(x)) marken.push(el('span', { class: 'marke' + klasse(k) }, k));
  }
  return [marken.length ? el('div', { class: 'marken' }, marken) : null, ...rest];
}
/** Beschriftung des Platzes; schmal steht „Zauber“ statt „Zaubergegenstand“. */
const platzTitel = titel => el('p', { class: 'platz-titel' }, titel === 'Zaubergegenstand' ? [el('span', { class: 'lang' }, titel), el('span', { class: 'kurz' }, 'Zauber')] : titel);
function platzZeile({ titel, it, id, name, extra, onweg, lp, klasse = '' }) {
  return el('div', { class: 'platz ' + klasse },
    kartenIcon(id, name),
    el('div', { class: 'platz-kopf' },
      el('div', {}, platzTitel(titel), el('h3', { class: 'platz-name' }, name)),
      lp ? el('span', { class: 'platz-lp' }, lp) : null),
    ablegen(titel, onweg),
    el('div', { class: 'platz-info' }, it, extra));
}
function zeichneAusruestung() {
  const teile = SLOTS.map(s => {
    const it = zustand[s.key] ? rpg.item(zustand[s.key]) : null;
    if (!it && !daten.gegenstaende.some(i => i.slot === s.key && sichtbar(i))) return null;   // Art kommt nicht vor
    if (!it) return el('div', { class: 'platz leer platz-' + s.key }, platzTitel(s.titel), el('p', { class: 'leer-text' }, 'nichts gewählt'));
    let extra = null;
    if ((it.effekte || []).some(e => e.typ === 'nachtraeglich')) {
      const sel = el('select', { 'data-fokus': 'nachhall', onchange: ev => { zustand.nachtraeglichAuf = ev.target.value; aktualisieren(); } },
        el('option', { value: '' }, 'automatisch (höchster Ø)'),
        daten.quellen.map(q => el('option', { value: q, selected: zustand.nachtraeglichAuf === q }, q)));
      extra = el('label', { class: 'karte-wahl' }, 'Nachhall wirkt auf ', sel);
    }
    const mods = kt.modZeilen(it);
    const text = !mods.length && it.beschreibung ? [el('p', { class: 'mini-text' }, it.beschreibung)] : [];
    return platzZeile({
      titel: s.titel, id: it.id, name: it.name, extra, klasse: 'platz-' + s.key,
      it: [werteTabelle(it), ...effektZeilen(mods), ...text],
      onweg: () => { zustand[s.key] = null; if (s.key === 'ruestung') zustand.nachtraeglichAuf = ''; aktualisieren(); }
    });
  });
  const g = zustand.gegner ? rpg.gegner(zustand.gegner) : null;
  if (g) {
    const zeilen = kt.gegnerZeilen(g);
    const widerstaende = !(zeilen.length === 1 && /^Keine/.test(zeilen[0]));
    teile.push(platzZeile({
      titel: 'Gegner', id: g.id, name: g.name, lp: `${zahl(g.lp)} LP`, klasse: 'platz-gegner',
      it: [widerstaende ? el('p', { class: 'mini-klein' }, 'Erlittener Schaden') : null,
        ...effektZeilen(zeilen, k => /^\+/.test(k) ? ' marke-mehr' : /^(−|-|immun|AUF)/.test(k) ? ' marke-weniger' : '')],
      onweg: () => { zustand.gegner = null; aktualisieren(); }
    }));
  }
  // Schmal (2 Spalten): die Waffe bekommt die ganze Zeile (Platz für ihre Wertetabelle), die übrigen teilen sich die Zeilen;
  // bleibt eines übrig, läuft es ebenfalls über die ganze Breite.
  const rest = teile.filter(t => t && !t.classList.contains('platz-gegner') && !t.classList.contains('platz-waffe'));
  if (rest.length % 2) rest.at(-1).classList.add('platz-breit');
  fuellen($('#ausruestung-karten'), teile);
  const etwas = SLOTS.some(s => zustand[s.key]) || zustand.gegner;
  $('#alles-ablegen').hidden = !etwas;
}

/* ---------- Einstellungen ---------- */
/* Umschalter mit gleitendem Hintergrund (Würfel, Rechenweg): Die Knöpfe werden nur einmal gebaut, danach nur
 * aria-pressed gesetzt; eine dunkle Marke hinter den Knöpfen gleitet per transform zum gewählten Knopf.
 * Beim ersten Zeichnen und bei Größenänderungen springt sie ohne Übergang an ihren Platz. */
function umschalter(ziel, optionen, key) {
  if (ziel.dataset.gebaut !== key) {
    ziel.dataset.gebaut = key;
    ziel.classList.add('mit-marke');
    fuellen(ziel, el('span', { class: 'marke-hinten', 'aria-hidden': 'true' }), ...optionen.map(o => el('button', {
      type: 'button', 'data-wert': o.key, 'data-fokus': key + '-' + o.key,
      onclick: () => { zustand[key] = o.key; aktualisieren(); }
    }, o.titel, o.klein ? el('small', {}, o.klein) : null)));
    new ResizeObserver(() => setzeMarke(ziel, true)).observe(ziel);
  }
  ziel.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(zustand[key] === b.dataset.wert)));
  setzeMarke(ziel);
}
function setzeMarke(ziel, sofort = false) {
  const marke = ziel.querySelector('.marke-hinten');
  const knopf = ziel.querySelector('button[aria-pressed="true"]');
  if (!marke || !knopf || !knopf.offsetWidth) return;
  if (!marke.dataset.platziert) sofort = true;            // erstes Mal: nicht von links hereinrutschen
  marke.classList.toggle('sofort', sofort);
  // Breite über scaleX einer 100 px breiten Marke – so wird nur transform animiert.
  // offsetLeft/-Width sind auf ganze Pixel gerundet; auf Handys mit hoher Pixeldichte blieb dadurch ein heller Rand.
  // Darum 1 px Überstand je Seite – der Umschalter (overflow: hidden) schneidet ihn ab, zum Nachbarn hin liegt er
  // unter dessen Trennlinie. (getBoundingClientRect ginge genauer, misst aber den beim Drücken verkleinerten Knopf.)
  const x = knopf.offsetLeft - 1, b = knopf.offsetWidth + 2;
  marke.style.transform = `translateX(${x}px) scaleX(${b / 100})`;
  marke.dataset.platziert = '1';
  if (sofort) { void marke.offsetWidth; marke.classList.remove('sofort'); }
}
function zeichneEinstellungen() {
  const st = gewaehlteStufen();
  fuellen($('#stufe'),
    el('button', { type: 'button', 'aria-pressed': String(!st.length), 'data-fokus': 'stufe-alle', onclick: () => stufeWaehlen(null) }, 'Alle'),
    einheiten.map(e => el('button', {
      type: 'button', 'aria-pressed': String(st.includes(e.nr)), 'data-fokus': 'stufe-' + e.nr,
      title: `Stufe ${e.nr}: ${e.titel}`, 'aria-label': `Stufe ${e.nr}: ${e.titel}`, onclick: () => stufeWaehlen(e.nr)
    }, String(e.nr))));
  umschalter($('#modus'), [...MODI.map(m => ({ key: m.key, titel: m.titel, klein: [wuerfel(), ' ' + m.wuerfel] })), { key: 'alle', titel: 'Alle' }], 'modus');
  umschalter($('#rechenweg'), [{ key: 'bonus', titel: 'Bonus', klein: 'Einheit 1–3' }, { key: 'faktor', titel: 'Faktor', klein: 'ab Einheit 4' }], 'rechenweg');
}

/* ---------- Ergebnis-Tabelle ---------- */
function modZelle(q) {
  const liste = q.modifikatoren;
  const teile = liste.map(m => el('div', {}, `${prozent(m.prozent)} `, el('span', { class: 'von' }, m.von)));
  if (liste.length > 1) teile.push(el('div', { class: 'summe' }, `= ${prozent(q.modifikatorSumme)}`));
  if (q.nachtraeglichFaktor) teile.push(el('div', { class: 'nachhall' }, `danach × ${faktorText(q.nachtraeglichFaktor)}`));
  return el('td', { class: 'mods' }, teile.length ? el('div', { class: 'mods-liste' }, teile) : '–');
}

function zeichneErgebnis() {
  const b = build();
  if (!Object.keys(b).some(k => SLOTS.some(s => s.key === k))) {
    fuellen($('#ergebnis'), el('p', { class: 'hinweis' }, 'Wähle oben mindestens einen Gegenstand.'));
    return;
  }
  const profil = rpg.profil(b);
  const g = zustand.gegner ? rpg.gegner(zustand.gegner) : null;
  const treffer = g ? rpg.treffer(b, g) : null;
  const modi = aktiveModi();
  const mehrere = modi.length > 1;
  const zeilen = daten.quellen.filter(q => profil[q].basis.max > 0 || profil[q].modifikatoren.length > 0);
  const bonusSpalte = zustand.rechenweg === 'bonus';

  // Kopf: bei „Alle“ zweizeilig (Min / Mittel / Max unter jeder Wertespalte)
  const wert = (titel, klasse = null) => el('th', { scope: 'colgroup', colspan: modi.length, class: klasse }, titel);
  // Die Spalten mit der Antwort (Angriff gegen den Gegner, sonst neuer Schaden) werden hervorgehoben
  const ziel = g ? 'treffer' : 'schaden';
  const kopf1 = el('tr', {},
    el('th', { scope: 'col', rowspan: mehrere ? 2 : 1 }, 'Schadensart'),
    wert(mehrere ? 'Grundschaden' : `Grundschaden (${modi[0].titel})`),
    el('th', { scope: 'col', rowspan: mehrere ? 2 : 1 }, 'Modifikatoren'),
    bonusSpalte ? wert('Bonus') : el('th', { scope: 'col', rowspan: mehrere ? 2 : 1 }, 'Faktor'),
    wert('neuer Schaden', ziel === 'schaden' ? 'ziel' : null),
    g ? el('th', { scope: 'col', rowspan: mehrere ? 2 : 1, class: 'gegner-spalte' }, `Faktor ${g.name}`) : null,
    g ? wert('Angriff', 'ziel') : null);
  const kopf2 = mehrere ? el('tr', { class: 'unterkopf' },
    [0, 1, 2, 3].filter(i => (bonusSpalte || i !== 1) && (g || i !== 3)).flatMap(() => modi.map(m => el('th', { scope: 'col' }, m.titel)))) : null;

  const summe = { basis: {}, bonus: {}, schaden: {}, treffer: {} };
  modi.forEach(m => { summe.basis[m.key] = 0; summe.bonus[m.key] = 0; summe.schaden[m.key] = 0; summe.treffer[m.key] = 0; });

  const koerper = zeilen.map(q => {
    const p = profil[q];
    const leer = p.basis.max === 0;
    const zellen = [el('th', { scope: 'row', class: 'art art-' + q.toLowerCase() }, q)];
    modi.forEach(m => { summe.basis[m.key] += p.basis[m.key]; zellen.push(el('td', { class: 'num' }, zahl(p.basis[m.key]))); });
    zellen.push(modZelle(p));
    if (bonusSpalte) modi.forEach(m => { const bo = p[m.key] - p.basis[m.key]; summe.bonus[m.key] += bo; zellen.push(el('td', { class: 'num' }, (bo >= 0 ? '+' : '−') + zahl(Math.abs(bo)))); });
    else zellen.push(el('td', { class: 'num' }, '× ' + faktorText(p.faktor) + (p.nachtraeglichFaktor ? ` × ${faktorText(p.nachtraeglichFaktor)}` : '')));
    modi.forEach(m => { summe.schaden[m.key] += p[m.key]; zellen.push(el('td', { class: 'num schaden' }, zahl(p[m.key]))); });
    if (g) {
      const t = treffer.proQuelle[q];
      const f = t.widerstandsFaktor;
      zellen.push(el('td', { class: 'num gegner-spalte' + (f === 0 ? ' immun' : f < 1 ? ' widerstand' : f > 1 ? ' anfaellig' : '') },
        f === 0 ? 'immun' : f === 1 ? '–' : '× ' + faktorText(f)));
      modi.forEach(m => { summe.treffer[m.key] += t[m.treffer]; zellen.push(el('td', { class: 'num treffer' }, zahl(t[m.treffer]))); });
    }
    return el('tr', { class: leer ? 'leer' : null, title: leer ? 'kein Grundschaden – die Modifikatoren wirken auf 0' : null }, zellen);
  });

  const fuss = el('tr', {},
    el('th', { scope: 'row' }, 'Gesamt'),
    modi.map(m => el('td', { class: 'num' }, zahl(summe.basis[m.key]))),
    el('td', {}),
    bonusSpalte ? modi.map(m => el('td', { class: 'num' }, (summe.bonus[m.key] >= 0 ? '+' : '−') + zahl(Math.abs(summe.bonus[m.key])))) : el('td', {}),
    modi.map(m => el('td', { class: 'num schaden' }, zahl(summe.schaden[m.key]) + ' SP')),
    g ? el('td', { class: 'gegner-spalte' }) : null,
    g ? modi.map(m => el('td', { class: 'num treffer' }, zahl(treffer[m.treffer]) + ' SP')) : null);

  const tabelle = el('table', { class: 'werte' },   // immer als Tabelle; auf dem Handy wird gewischt, die erste Spalte bleibt stehen
    el('thead', {}, kopf1, kopf2),
    el('tbody', {}, koerper.length ? koerper : el('tr', {}, el('td', { colspan: 99, class: 'hinweis' }, 'Diese Ausrüstung macht keinen Schaden.'))),
    el('tfoot', {}, fuss));
  tabelle.querySelectorAll('td.' + ziel).forEach(td => td.classList.add('ziel'));
  if (mehrere) {               // Unterkopf (Min/Mittel/Max) der Antwort-Spalten ebenfalls markieren
    const unter = [...tabelle.querySelectorAll('tr.unterkopf th')];
    unter.slice(-modi.length).forEach(th => th.classList.add('ziel'));
  }
  fuellen($('#ergebnis'), 
    rahmen(tabelle, 'Schaden pro Angriff'),
    el('p', { class: 'erklaerung' }, bonusSpalte
      ? 'Bonus = Grundschaden · Modifikator; neuer Schaden = Grundschaden + Bonus. Modifikatoren auf dieselbe Schadensart werden addiert.'
      : 'neuer Schaden = Grundschaden · (1 + Summe der Modifikatoren). Modifikatoren auf dieselbe Schadensart werden addiert.'),
    g ? el('p', { class: 'erklaerung' }, `Schaden pro Angriff = neuer Schaden · Faktor des Gegners (Widerstand verringert, Anfälligkeit erhöht, immun = 0).`) : null,
    g ? kampfBlock(b, g, modi) : null);
}

/* ---------- Kampf gegen den gewählten Gegner ---------- */
function kampfBlock(b, g, modi) {
  const titel = el('h3', {}, `Kampf gegen ${g.name} (${zahl(g.lp)} LP)`);
  if (!b.waffe) return el('div', { class: 'kampf' }, titel, el('p', { class: 'hinweis' }, 'Für einen Kampf brauchst du eine Waffe.'));
  const waffe = rpg.item(b.waffe);
  const apr = waffe.angriffeProRunde || 1;
  const zeilen = modi.map(m => {
    const k = rpg.kampf(b, g, { modus: m.treffer });
    const drei = rpg.schadenNachRunden(b, g, 3, m.treffer);
    return el('tr', {},
      el('th', { scope: 'row' }, `${m.titel} `, el('small', {}, wuerfel(), ' ' + m.wuerfel)),
      el('td', { class: 'num' }, zahl(rpg.treffer(b, g)[m.treffer]) + ' SP'),
      el('td', { class: 'num' }, zahl(drei) + ' SP', drei + 1e-9 >= g.lp ? haken() : null),
      k.besiegt
        ? el('td', { class: 'num stark' }, `${k.angriffe} ${k.angriffe === 1 ? 'Angriff' : 'Angriffe'}` + (apr > 1 ? ` (${k.runden} ${k.runden === 1 ? 'Runde' : 'Runden'})` : ''))
        : el('td', { class: 'num nicht' }, 'nicht zu besiegen'));
  });
  return el('div', { class: 'kampf' }, titel,
    rahmen(el('table', { class: 'werte' },
      el('thead', {}, el('tr', {}, el('th', { scope: 'col' }, 'Wurf'), el('th', { scope: 'col' }, waffe.aufbau ? '1. Angriff' : 'pro Angriff'),
        el('th', { scope: 'col' }, 'nach 3 Runden'), el('th', { scope: 'col' }, 'bis zum Sieg'))),
      el('tbody', {}, zeilen)), `Kampf gegen ${g.name}`),
    el('p', { class: 'erklaerung' }, `Jeder Angriff mit demselben Wurf. ${apr > 1 ? `${waffe.name}: ${apr} Angriffe pro Runde. ` : ''}${waffe.aufbau ? aufbauText(waffe.aufbau) : ''}`));
}

/* ---------- Verlauf (Zins-Waffen) ---------- */
/** „Schöne“ Achsenschritte: 1, 2, 5 · 10^k */
function achse(max, teile = 5) {
  const roh = max / teile, p = Math.pow(10, Math.floor(Math.log10(roh || 1)));
  const schritt = [1, 2, 5, 10].map(f => f * p).find(x => x >= roh) || p * 10;
  const oben = Math.ceil(max / schritt) * schritt || schritt;
  return { oben, ticks: Array.from({ length: Math.round(oben / schritt) + 1 }, (_, i) => i * schritt) };
}

/** Säulendiagramm über die Angriffe. werte = Zahlen je Angriff; opt.linie = waagerechte Linie { wert, text, klasse };
 *  opt.markiere = Index der hervorgehobenen Säule (Sieg). */
function diagramm(zeilen, werte, opt = {}) {
  const schmal = innerWidth < 600;                       // auf dem Handy schmaleres Koordinatensystem = größere Schrift
  const L = 46, R = 10, O = opt.linie ? 34 : 16, U = 38;         // über dem Feld: Beschriftung der Linie, damit sie keine Säule verdeckt
  const B = schmal ? 380 : 640, H = (schmal ? 176 : 196) + O + U;
  const w = B - L - R, h = H - O - U, n = zeilen.length;
  const a = achse(Math.max(...werte, opt.linie ? opt.linie.wert : 0) * 1.05);
  const y = v => O + h - v / a.oben * h;
  const breite = w / n;
  const teile = [];
  a.ticks.forEach(t => teile.push(
    svg('line', { x1: L, x2: L + w, y1: y(t), y2: y(t), class: 'gitter' }),
    svg('text', { x: L - 6, y: y(t) + 4, 'text-anchor': 'end', class: 'achse' }, zahl(t))));
  werte.forEach((v, i) => teile.push(svg('rect', {
    x: L + i * breite + breite * 0.15, y: y(v), width: breite * 0.7, height: Math.max(0, O + h - y(v)),
    class: 'saeule' + (i === opt.markiere ? ' sieg' : '') + (opt.klasse ? ' ' + opt.klasse : '')
  }, svg('title', {}, `${zeilen[i].angriff}. Angriff: ${zahl(v)} SP`))));
  const jede = Math.ceil(n / (schmal ? 10 : 15));
  zeilen.forEach((z, i) => { if (i % jede === 0 || i === n - 1) teile.push(svg('text', { x: L + (i + 0.5) * breite, y: O + h + 16, 'text-anchor': 'middle', class: 'achse' }, String(z.angriff))); });
  teile.push(svg('text', { x: L + w / 2, y: H - 3, 'text-anchor': 'middle', class: 'achse titel' }, 'Angriff'));
  if (opt.linie) {
    teile.push(svg('line', { x1: L, x2: L + w, y1: y(opt.linie.wert), y2: y(opt.linie.wert), class: opt.linie.klasse }));
    teile.push(svg('line', { x1: L, x2: L + 22, y1: 11, y2: 11, class: opt.linie.klasse }), svg('text', { x: L + 29, y: 15, class: 'achse linien-text' }, opt.linie.text));
  }
  return svg('svg', { viewBox: `0 0 ${B} ${H}`, class: 'diagramm', role: 'img', 'aria-label': opt.beschreibung }, teile);
}

function zeichneVerlauf() {
  const bereich = $('#verlauf-bereich');
  const b = build();
  const waffe = b.waffe ? rpg.item(b.waffe) : null;
  if (!waffe || !waffe.aufbau) { bereich.hidden = true; return; }
  bereich.hidden = false;
  const g = zustand.gegner ? rpg.gegner(zustand.gegner) : null;
  const modus = zustand.modus === 'alle' ? MODI[1] : MODI.find(m => m.key === zustand.modus);
  const apr = waffe.angriffeProRunde || 1;
  let n = zustand.n;
  if (!n) {                     // automatisch: bis zum Sieg (mit Gegner), sonst 10 Angriffe
    const k = g ? rpg.kampf(b, g, { modus: modus.treffer }) : null;
    n = k && k.besiegt ? Math.min(MAX_N, k.angriffe) : 10;
  }
  const zeilen = rpg.verlauf(b, g, n, modus.treffer);
  const sieg = g ? zeilen.find(z => z.restLP === 0) : null;

  const eingabe = el('input', { type: 'number', min: 1, max: MAX_N, value: n, inputmode: 'numeric', id: 'anzahl', 'data-fokus': 'anzahl',
    onchange: ev => { const v = Math.round(Number(ev.target.value)); zustand.n = v >= 1 ? Math.min(MAX_N, v) : null; aktualisieren(); } });
  const tabelle = el('table', { class: 'werte verlauf-tabelle' },
    el('thead', {}, el('tr', {},
      el('th', { scope: 'col' }, 'Angriff'),
      apr > 1 ? el('th', { scope: 'col' }, 'Runde') : null,
      el('th', { scope: 'col' }, 'Schaden'),
      el('th', { scope: 'col' }, 'Zuwachs'),
      el('th', { scope: 'col' }, 'Summe'),
      g ? el('th', { scope: 'col', title: `verbleibende LP ${g.name}` }, 'Rest-LP') : null)),
    el('tbody', {}, zeilen.map((z, i) => el('tr', { class: z === sieg ? 'sieg' : null },
      el('th', { scope: 'row', class: 'num' }, String(z.angriff)),
      apr > 1 ? el('td', { class: 'num' }, String(z.runde)) : null,
      el('td', { class: 'num schaden' }, zahl(z.schaden)),
      el('td', { class: 'num' }, i === 0 ? '–' : '+' + zahl(z.schaden - zeilen[i - 1].schaden)),
      el('td', { class: 'num' }, zahl(z.summe)),
      g ? el('td', { class: 'num' }, z.restLP === 0 ? ['0', haken()] : zahl(z.restLP)) : null))));

  fuellen($('#verlauf'), 
    el('p', {}, el('strong', {}, waffe.name), ': ', aufbauText(waffe.aufbau), apr > 1 ? ` ${apr} Angriffe pro Runde.` : '',
      ` Wurf: ${modus.titel}${zustand.modus === 'alle' ? ' (oben Min oder Max wählen)' : ''}.`),
    el('label', { class: 'anzahl' }, 'Angriffe: ', eingabe,
      el('button', { type: 'button', class: 'klein', 'data-fokus': 'n-auto', onclick: () => { zustand.n = null; aktualisieren(); } }, g ? 'bis zum Sieg' : 'zurücksetzen')),
    el('h3', {}, 'Schaden pro Angriff'),
    diagramm(zeilen, zeilen.map(z => z.schaden), {
      linie: { wert: zeilen[0].schaden, text: `1. Angriff: ${zahl(zeilen[0].schaden)} SP (ohne Zuwachs)`, klasse: 'basis' },
      markiere: sieg ? sieg.angriff - 1 : null,
      beschreibung: `Schaden pro Angriff von ${zahl(zeilen[0].schaden)} bis ${zahl(zeilen[n - 1].schaden)} SP` }),
    g ? el('h3', {}, `Gesamtschaden gegen ${g.name}`) : null,
    g ? diagramm(zeilen, zeilen.map(z => z.summe), {
      linie: { wert: g.lp, text: `${g.name}: ${zahl(g.lp)} LP`, klasse: 'lp-linie' },
      markiere: sieg ? sieg.angriff - 1 : null, klasse: 'summe',
      beschreibung: `Gesamtschaden nach ${n} Angriffen: ${zahl(zeilen[n - 1].summe)} SP, Gegner hat ${zahl(g.lp)} LP` }) : null,
    sieg ? el('p', { class: 'stark' }, `${g.name} ist nach ${sieg.angriff} Angriffen besiegt${apr > 1 ? ` (Runde ${sieg.runde})` : ''}.`) : null,
    rahmen(tabelle, 'Verlauf über mehrere Angriffe'),
    el('p', { class: 'erklaerung' }, waffe.aufbau.art === 'zins'
      ? [`Schaden des n-ten Angriffs = Schaden des 1. Angriffs · ${zahl(1 + waffe.aufbau.prozent / 100)}`, el('sup', {}, 'n\u00a0−\u00a01'), '. Der Zähler beginnt in jedem Kampf neu.']
      : 'Der Zuwachs ist bei jedem Angriff gleich groß (linear). Der Zähler beginnt in jedem Kampf neu.'));
}

/* ---------- Ergebnisleiste unten (bleibt beim Auswählen sichtbar) ---------- */
function zeichneLeiste() {
  const leiste = $('#leiste');
  const b = build();
  if (!SLOTS.some(s => b[s.key])) { leiste.classList.remove('offen'); leiste.setAttribute('aria-hidden', 'true'); return; }
  const g = zustand.gegner ? rpg.gegner(zustand.gegner) : null;
  const t = rpg.treffer(b, g);
  const modi = aktiveModi();
  const werte = modi.map(m => zahl(t[m.treffer])).join(' / ');
  const teile = [el('span', {}, g ? `Angriff gegen ${g.name}` : 'Schaden', modi.length === 1 ? ` (${modi[0].titel})` : '', ': ', el('strong', {}, werte + ' SP'))];
  if (g && b.waffe) {
    const k = rpg.kampf(b, g, { modus: modi.length === 1 ? modi[0].treffer : 'avg' });
    const vorsatz = modi.length === 1 ? '' : 'Mittel: ';
    teile.push(el('span', {}, k.besiegt ? `${vorsatz}${k.angriffe} ${k.angriffe === 1 ? 'Angriff' : 'Angriffe'} bis zum Sieg` : 'nicht zu besiegen'));
  }
  teile.push(el('a', { href: '#ergebnis-titel', onclick: ev => {
    ev.preventDefault();
    const h = $('#ergebnis-titel');
    h.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    h.focus({ preventScroll: true });
  } }, 'Tabelle ', zeichen(strich('M8 2.5v10.5M3.6 8.8L8 13l4.4-4.2'), 'pfeil')));
  fuellen(leiste, ...teile);
  leiste.classList.add('offen');            // gleitet beim ersten Mal von unten herein
  pruefeLeiste();
}
/** Die Leiste ist eine Abkürzung zur Antwort: Solange die Gesamt-Zeile der Ergebnistabelle zu sehen ist, tritt sie zurück. */
function pruefeLeiste() {
  const leiste = $('#leiste');
  const fuss = document.querySelector('#ergebnis table.werte tfoot');
  const r = fuss?.getBoundingClientRect();
  const sichtbar = !!r && r.top < innerHeight && r.bottom > 0;
  leiste.classList.toggle('weg', sichtbar);
  leiste.classList.toggle('darunter', !!r && r.bottom <= 0);      // Tabelle liegt weiter oben: Pfeil zeigt nach oben
  leiste.setAttribute('aria-hidden', String(!leiste.classList.contains('offen') || sichtbar));
}
let leisteRahmen = 0;
const leisteBeimScrollen = () => { cancelAnimationFrame(leisteRahmen); leisteRahmen = requestAnimationFrame(pruefeLeiste); };

/* ---------- Tabellen: Hinweis, dass es nach rechts weitergeht ---------- */
/** Scrollbereich in einer Hülle; die Hülle trägt den Verlauf am rechten Rand (.mehr-rechts). */
function rahmen(tabelle, titel) {
  return el('div', { class: 'tabelle-huelle' }, el('div', { class: 'tabelle-rahmen', 'data-titel': titel, 'data-fokus': 't-' + titel }, tabelle));
}
function pruefeScroll(r) {
  r.parentElement?.classList.toggle('mehr-rechts', r.scrollLeft + r.clientWidth < r.scrollWidth - 2);
  r.classList.toggle('gescrollt', r.scrollLeft > 0);
  // Nur wenn es etwas zu wischen gibt: mit der Tastatur erreichbar (Pfeiltasten) und benannt
  const breiter = r.scrollWidth > r.clientWidth + 2;
  for (const [k, v] of [['tabindex', '0'], ['role', 'region'], ['aria-label', r.dataset.titel + ', seitlich scrollbar']])
    if (breiter) r.setAttribute(k, v); else r.removeAttribute(k);
}
/** Nach dem Neuzeichnen: Zustand sofort setzen (ohne Übergang), animiert wird nur beim Scrollen. */
function pruefeAlleTabellen() {
  const huellen = [...document.querySelectorAll('.tabelle-huelle')];
  huellen.forEach(h => { h.classList.add('sofort'); pruefeScroll(h.firstElementChild); });
  requestAnimationFrame(() => requestAnimationFrame(() => huellen.forEach(h => h.classList.remove('sofort'))));
}

/* ---------- Ablauf ---------- */
function aktualisieren() {
  const fokus = document.activeElement?.dataset?.fokus;      // Fokus nach dem Neuzeichnen wiederherstellen (Tastatur)
  inAdresse();
  zeichneEinstellungen();
  zeichneAuswahl();
  zeichneAusruestung();
  zeichneErgebnis();
  zeichneVerlauf();
  zeichneLeiste();
  pruefeAlleTabellen();
  if (fokus) {                  // Knopf ist weg (abgelegt): Fokus auf die Überschrift statt an den Seitenanfang
    const ziel = document.querySelector(`[data-fokus="${CSS.escape(fokus)}"]`);
    (ziel && !ziel.hidden ? ziel : $('#ausruestung-titel')).focus({ preventScroll: true });
  }
  if (pop.id) {                 // offene Karte an das neu gezeichnete Icon hängen
    const anker = document.querySelector(`.kachel[data-id="${pop.id}"]`);
    if (anker) zeigeKarte(pop.id, anker, pop.fest, true); else versteckeKarte(true);
  }
}

/* Welche Gegenstände und Gegner braucht eine Stufe?
 * - Stufe 1–3: alles bis zu dieser Stufe (Stufe 3 allein = Stufe 1 + 2 + 3, also auch alle Rüstungen aus Stufe 2).
 * - ab Stufe 4: der Inhalt der Übersicht (layout/uebersichten.js) und alles, was im Arbeitsblatt
 *   (einheit-N.json, mit Lösungen) mit Namen vorkommt.
 * Stufen ohne Gegenstände (z. B. 5) erscheinen nicht. */
const BIS_STUFE = 3;
async function ladeEinheiten() {
  const alle = [...daten.gegenstaende, ...daten.gegner];
  const letzte = Math.max(...daten.stufen.map(s => s.nr), ...alle.map(x => x.stufe));   // höchste Einheit (derzeit 9)
  const liste = await Promise.all(Array.from({ length: letzte }, (_, i) => i + 1).map(async nr => {
    try {
      const a = await fetch(`../einheit-${nr}.json`);
      if (!a.ok) return null;
      const text = await a.text();
      const uebersicht = uebersichtIds(daten, nr);
      const passt = nr <= BIS_STUFE
        ? x => x.stufe <= nr || text.includes(x.name)
        : x => uebersicht.includes(x.id) || text.includes(x.name);
      const ids = new Set(alle.filter(passt).map(x => x.id));
      return ids.size ? { nr, titel: JSON.parse(text).titel, ids } : null;
    } catch { return null; }
  }));
  return liste.filter(Boolean);
}
/** Stufe an- oder abwählen (Mehrfachauswahl); null = alle. Was danach nicht mehr sichtbar ist, wird abgelegt. */
function stufeWaehlen(nr) {
  let st = gewaehlteStufen();
  st = nr === null ? [] : st.includes(nr) ? st.filter(x => x !== nr) : [...st, nr];
  zustand.stufe = st.length ? st.sort((a, b) => a - b).join(',') : null;
  SLOTS.forEach(s => { if (zustand[s.key] && !sichtbar(rpg.item(zustand[s.key]))) zustand[s.key] = null; });
  if (zustand.gegner && !sichtbar(rpg.gegner(zustand.gegner))) zustand.gegner = null;
  aktualisieren();
}

async function start() {
  try {
    const antwort = await fetch('../gegenstaende.json');
    if (!antwort.ok) throw new Error(`gegenstaende.json: ${antwort.status}`);
    daten = await antwort.json();
    rpg = erzeuge(daten);
  } catch (err) {
    document.querySelector('main').replaceChildren(el('p', { class: 'hinweis fehler' },
      'Die Gegenstände konnten nicht geladen werden. Prüfe deine Internetverbindung und lade die Seite neu. ',
      el('button', { type: 'button', class: 'klein', onclick: () => location.reload() }, 'Neu laden')));
    console.error(err);          // lokal: Die Seite braucht einen Webserver (nicht per Doppelklick öffnen)
    return;
  }
  einheiten = await ladeEinheiten();
  pop.el = $('#karte-pop');
  $('#alles-ablegen').addEventListener('click', () => {
    SLOTS.forEach(s => { zustand[s.key] = null; });
    zustand.nachtraeglichAuf = ''; zustand.gegner = null;
    aktualisieren();
  });
  document.addEventListener('pointerdown', ev => { if (!ev.target.closest('.kachel, .mini-icon, #karte-pop')) versteckeKarte(true); });
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape') versteckeKarte(true); });
  addEventListener('scroll', () => {
    // Mit der Tastatur scrollt die Seite beim Weiterspringen mit: Karte am Icon halten statt schließen
    const r = pop.offen && pop.anker?.matches(':focus-visible') ? pop.anker.getBoundingClientRect() : null;
    if (r && r.bottom > 0 && r.top < innerHeight) zeigeKarte(pop.id, pop.anker, pop.fest, true); else versteckeKarte(true);
    leisteBeimScrollen();
  }, { passive: true });
  addEventListener('resize', () => { versteckeKarte(true); pruefeAlleTabellen(); leisteBeimScrollen(); });
  document.addEventListener('scroll', ev => { if (ev.target.classList?.contains('tabelle-rahmen')) pruefeScroll(ev.target); }, { capture: true, passive: true });
  // Neuer Link im schon offenen Tab (geteilte Ausrüstung): Zustand ganz aus der Adresse übernehmen
  addEventListener('hashchange', () => {
    if (!location.hash.includes('=')) return;
    Object.assign(zustand, STANDARD); ausAdresse(); versteckeKarte(true); aktualisieren();
  });
  matchMedia('(max-width: 599px)').addEventListener('change', zeichneVerlauf);   // Handy gedreht: Diagramm neu zeichnen
  ausAdresse();
  aktualisieren();
}
start();
