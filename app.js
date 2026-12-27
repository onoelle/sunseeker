/* global L */
import {
  CONFIG, DIRECTIONS, arrowColor, formatDiff, formatHours, nearbySummary, nearestPlace, pickInDirection,
  pickNearby, pickPlaces, pointAt, summary, sunHours,
} from './logic.js';
import { startServiceWorker } from './pwa.js';

const $ = (id) => document.getElementById(id);
const REFRESH_AFTER_MS = 60 * 60 * 1000;

const map = L.map('map', { zoomControl: false, zoomSnap: 0, doubleClickZoom: false, minZoom: 3, maxZoom: 13 })
  .setView([51.2, 10.3], 6);
map.attributionControl.setPrefix(false);
const tiles = L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
    + ' · Wetter: <a href="https://open-meteo.com/">Open-Meteo</a>'
    + ' · Orte: <a href="https://www.geonames.org/">GeoNames</a>',
}).addTo(map);
const layer = L.layerGroup().addTo(map);

// Leaflet lädt fehlgeschlagene Kacheln nicht erneut; nach einem Verbindungsabbruch bliebe die Karte leer.
let tilesMissing = false; // dann beim nächsten „online“ neu laden
tiles.on('tileerror', ({ tile }) => {
  const tries = Number(tile.dataset.tries || 0);
  if (tries >= 3) { tilesMissing = true; return; }
  tile.dataset.tries = tries + 1;
  setTimeout(() => { if (tile.isConnected) tile.src = tile.src; }, 1000 * 2 ** tries);
});

async function loadRows(file) {
  const response = await fetch(`data/${file}`);
  if (!response.ok) throw new Error('Die Ortsliste konnte nicht geladen werden.');
  return response.json();
}
const rowCache = {};
/** Ortslisten nur einmal laden, nach einem Fehlschlag aber erneut versuchen. */
function rowsOf(file) {
  rowCache[file] ??= loadRows(file).catch((error) => { delete rowCache[file]; throw error; });
  return rowCache[file];
}
const placeRows = () => rowsOf('places.json');
placeRows().catch(() => {}); // wird beim Verwenden gemeldet
// Die kleineren Orte sind erst für Zoom-Modus und Richtungsansicht nötig.
const allRows = async () => (await Promise.all([placeRows(), rowsOf('places-small.json')])).flat();

// Einstellungen bleiben auf dem Gerät gespeichert, noch unter dem früheren App-Namen, damit sie nicht verloren gehen.
const settings = { distanceKm: CONFIG.distanceKm, mode: 'day' };
try {
  const saved = JSON.parse(localStorage.getItem('sonnenradar')) || {};
  if (saved.distanceKm >= 20 && saved.distanceKm <= 500) settings.distanceKm = saved.distanceKm;
  if (saved.mode === 'rest') settings.mode = 'rest';
} catch { /* ohne Speicher gelten die Voreinstellungen */ }
function saveSettings() {
  // „Morgen“ nicht merken: Wer die App neu öffnet, erwartet die Werte von heute.
  const saved = { ...settings, mode: settings.mode === 'tomorrow' ? 'day' : settings.mode };
  try { localStorage.setItem('sonnenradar', JSON.stringify(saved)); } catch { /* nicht schlimm */ }
}
const config = () => ({ ...CONFIG, distanceKm: settings.distanceKm });

let target = null; // zuletzt angefragter Standort, null während der Ortung
let current = null; // { origin, data, places: [{ …, data }], distanceKm, loadedAt } mit Rohdaten je Ort
let focus = null; // Richtungsansicht: wie current, dazu direction (Index in DIRECTIONS); sonst null
let near = null; // Zoom-Modus: wie current, aber mit den Orten im Umkreis; sonst null
let labels = []; // { place, node, polygon } der gezeichneten Orte, ohne Pfeil im Zoom-Modus
let busy = false; // Ortung oder Abruf läuft
let request = 0; // verwirft Antworten, die von einer neueren Anfrage überholt wurden

let whenOnline = null; // was nach einem Verbindungsabbruch nachzuholen ist

function setStatus(text, retry = null, loading = false) {
  busy = loading;
  whenOnline = null;
  $('status').textContent = text;
  $('retry').hidden = !retry;
  $('retry').onclick = retry;
}

// Die letzte Übersicht bleibt auf dem Gerät, damit die App sofort und auch ohne Internet etwas zeigt.
const LAST_VIEW = 'sunseeker-last';
function saveView() {
  try { localStorage.setItem(LAST_VIEW, JSON.stringify(current)); } catch { /* nicht schlimm */ }
}
function restoreView() {
  try {
    const saved = JSON.parse(localStorage.getItem(LAST_VIEW));
    // Nach zwei Tagen enthält die gespeicherte Vorhersage den heutigen Tag nicht mehr vollständig.
    if (saved && sunHours(saved.data)) { current = saved; render(); }
  } catch { current = null; }
}

/** „Stand: 08:12 Uhr.“, bei älteren Werten mit Tag. Ohne angezeigte Werte leer. */
function asOf() {
  const view = near ?? focus ?? current;
  if (!view) return '';
  const date = new Date(view.loadedAt);
  const time = date.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  const day = date.toDateString() === new Date().toDateString()
    ? '' : `${date.toLocaleDateString('de-DE', { weekday: 'long' })}, `;
  return `Stand für ${view.origin.name}: ${day}${time} Uhr.`;
}

/** Wetterdaten für heute und die nächsten zwei Tage, je Punkt in dessen Ortszeit. */
async function fetchWeather(points) {
  const params = new URLSearchParams({
    // Zwei Nachkommastellen (rund 1 km) reichen fürs Wetter und schonen die Privatsphäre.
    latitude: points.map((p) => p.lat.toFixed(2)).join(','),
    longitude: points.map((p) => p.lon.toFixed(2)).join(','),
    daily: 'sunshine_duration',
    hourly: 'sunshine_duration',
    timezone: 'auto',
    forecast_days: '3', // der dritte Tag, damit gespeicherte Werte auch am Folgetag ein „Morgen“ haben
  });
  const response = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
  if (response.status === 429) throw new Error('Das Abruflimit von Open-Meteo ist erreicht. Bitte später erneut versuchen.');
  if (!response.ok) throw new Error('Die Wetterdaten konnten nicht geladen werden.');
  return [].concat(await response.json());
}

async function show(origin) {
  const id = ++request;
  const chosen = config();
  target = origin;
  setStatus('Sonnenstunden werden geladen …', null, true);
  try {
    const rows = await placeRows();
    const places = pickPlaces(origin, rows, chosen);
    const [data, ...others] = await fetchWeather([origin, ...places]);
    if (id !== request) return;
    if (!sunHours(data)) throw new Error('Für diesen Ort gibt es keine Sonnenstunden-Daten.');
    const name = origin.name || nearestPlace(origin, rows)?.name || 'Standort';
    current = {
      origin: { ...origin, name },
      data,
      distanceKm: chosen.distanceKm,
      loadedAt: Date.now(),
      places: places.map((p, i) => ({ ...p, data: others[i] })).filter((p) => sunHours(p.data)),
    };
    near = null;
    focus = null;
    saveView();
    render();
  } catch (error) {
    if (id === request) showError(error, () => show(origin));
  }
}

/** Meldet einen Fehler. Die bisherigen Werte bleiben stehen, dann mit Zeitpunkt. */
function showError(error, retry) {
  const offline = error instanceof TypeError;
  setStatus(`${offline ? 'Keine Verbindung.' : error.message} ${asOf() || (offline ? 'Bitte Internet prüfen.' : '')}`.trim(), retry);
  if (offline) whenOnline = retry;
  if (current) render(true); // seit dem Laden kann ein neuer Tag begonnen haben
}

/** Zoom-Modus: Sonnenstunden der Orte rund um einen Punkt. */
async function showNear(point) {
  const id = ++request;
  map.closePopup();
  setStatus('Orte im Umkreis werden geladen …', null, true);
  try {
    const rows = await allRows();
    const { zoom } = viewport(point, circlePoints(point));
    const at = map.project([point.lat, point.lon], zoom);
    const pixel = (p) => map.project([p.lat, p.lon], zoom).subtract(at);
    const circle = document.querySelector('.center').offsetWidth / 2 + 3;
    const fits = (place, chosen) => {
      const a = pixel(place);
      if (Math.abs(a.x) < halfWidth(place) + circle && Math.abs(a.y) < 20 + circle) return false;
      return chosen.every((p) => {
        const b = pixel(p);
        return Math.abs(a.x - b.x) > halfWidth(place) + halfWidth(p) + 3 || Math.abs(a.y - b.y) > 38;
      });
    };
    const places = pickNearby(point, rows, fits);
    const [data, ...others] = await fetchWeather([point, ...places]);
    if (id !== request) return;
    if (!sunHours(data)) throw new Error('Für diesen Ort gibt es keine Sonnenstunden-Daten.');
    near = {
      origin: { ...point, name: point.name || nearestPlace(point, rows)?.name || 'diesen Punkt' },
      data,
      loadedAt: Date.now(),
      places: places.map((p, i) => ({ ...p, data: others[i] })).filter((p) => sunHours(p.data)),
    };
    render();
  } catch (error) {
    if (id === request) showError(error, () => showNear(point));
  }
}

/** Geschätzte halbe Schildbreite vor dem Zeichnen; kleine Überlappungen löst spreadLabels. */
const halfWidth = (p) => Math.min(42, 8 + Math.max(20, p.name.length * 3.1));

/** Richtungsansicht: nur Orte in der gewählten Himmelsrichtung und ihren beiden Nachbarn. */
async function showFocus(direction) {
  const id = ++request;
  const chosen = config();
  const { origin } = current;
  const deg = direction * (360 / DIRECTIONS.length);
  map.closePopup();
  const area = freeArea();
  if (!focus) area.bottom -= 40; // die Zeile mit „Zurück“ kommt noch dazu
  const view = focusViewport(origin, deg, chosen.distanceKm, area);
  setStatus(`Orte Richtung ${DIRECTIONS[direction]} werden geladen …`, null, true);
  try {
    const rows = await allRows();
    const places = pickInDirection(origin, rows, deg, focusFits(origin, view, area), chosen);
    const [data, ...others] = await fetchWeather([origin, ...places]);
    if (id !== request) return;
    if (!sunHours(data)) throw new Error('Für diesen Ort gibt es keine Sonnenstunden-Daten.');
    near = null;
    focus = {
      origin,
      direction,
      data,
      distanceKm: chosen.distanceKm,
      loadedAt: Date.now(),
      zoom: view.zoom,
      size: String(map.getSize()),
      places: places.map((p, i) => ({ ...p, data: others[i] })).filter((p) => sunHours(p.data)),
    };
    render();
  } catch (error) {
    if (id === request) showError(error, () => showFocus(direction));
  }
}

/** Platzprüfung für die Richtungsansicht: Schilder im Bild, kein Schild auf einem anderen oder auf dessen Pfeil. */
function focusFits(origin, { zoom, at }, area) {
  const from = map.project([origin.lat, origin.lon], zoom);
  const box = (p) => {
    const { x, y } = map.project([p.lat, p.lon], zoom).subtract(from);
    return { x, y, w: halfWidth(p) + 2, h: 22 };
  };
  const ring = compassRadius();
  // Liegt die Strecke vom Standort zu b auf dem Schild a? Abtasten genügt bei diesen Größen.
  const covers = (a, b) => {
    for (let t = 0.1; t < 1; t += 0.05) {
      if (Math.abs(b.x * t - a.x) < a.w + 4 && Math.abs(b.y * t - a.y) < a.h + 4) return true;
    }
    return false;
  };
  return (place, chosen) => {
    const a = box(place);
    if (at.x + a.x - a.w < area.left || at.x + a.x + a.w > area.right
      || at.y + a.y - a.h < area.top || at.y + a.y + a.h > area.bottom) return false;
    // Zwischen Kompass und Schild muss ein Pfeil passen.
    const gap = Math.hypot(Math.max(0, Math.abs(a.x) - a.w), Math.max(0, Math.abs(a.y) - a.h));
    if (gap < ring + 24) return false;
    return chosen.every((p) => {
      const b = box(p);
      const apart = Math.abs(a.x - b.x) > a.w + b.w || Math.abs(a.y - b.y) > a.h + b.h;
      return apart && !covers(a, b) && !covers(b, a);
    });
  };
}

/** Eine Ebene zurück: vom Umkreis zur vorherigen Ansicht, von der Richtung zur Übersicht. */
function back() {
  request++;
  map.closePopup();
  if (near) near = null; else focus = null;
  render();
  const view = focus ?? current;
  if (isStale(view) || view.distanceKm !== settings.distanceKm) refresh();
}
$('back').addEventListener('click', back);
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && (near || focus)) back(); });

/** Himmelsrichtungen auf dem Rand des Umkreises, damit er ganz ins Bild passt. */
const circlePoints = (point) => [0, 90, 180, 270].map((deg) => pointAt(point, deg, CONFIG.nearbyKm));

function element(tag, className, ...children) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  node.append(...children);
  return node;
}

function label(point, node, options) {
  return L.marker([point.lat, point.lon], {
    icon: L.divIcon({ className: 'anchor', html: node, iconSize: [0, 0] }), ...options,
  }).addTo(layer);
}

/**
 * Einfaches und doppeltes Tippen über Klickpaare unterscheiden. Das eingebaute dblclick
 * kommt auf Touchgeräten je nach Browser gar nicht oder nur bei sehr schnellem Tippen.
 */
function onTap(layerOrMap, single, double) {
  let last = null;
  let timer;
  layerOrMap.on('click', (event) => {
    // Zeitpunkt des Tippens selbst, damit ein ausgelastetes Gerät ihn nicht verfälscht
    const now = event.originalEvent.timeStamp;
    const p = event.containerPoint;
    if (last && now - last.time < 400 && p.distanceTo(last.point) < 30) {
      clearTimeout(timer);
      last = null;
      double(event);
      return;
    }
    last = { time: now, point: p };
    clearTimeout(timer);
    if (single) timer = setTimeout(() => single(event), 400);
  });
}

function placePopup(p, still, day) {
  const button = element('button', '', `Orte im Umkreis von ${CONFIG.nearbyKm} km`);
  button.type = 'button';
  button.addEventListener('click', () => showNear(p));
  return element('div', '', element('b', '', p.name), element('br'),
    `${still}${formatHours(p.hours)} Sonne ${day} (${formatDiff(p.diff)})`, element('br'),
    `${Math.round(p.km)} km Luftlinie`, element('br'), button);
}

/** Acht Knöpfe rund um den Standort, die in ihre Himmelsrichtung zeigen. */
function compass() {
  const buttons = DIRECTIONS.map((name, i) => {
    const button = element('button');
    const active = focus?.direction === i;
    button.type = 'button';
    button.title = active ? 'Zurück zur Übersicht' : `Richtung ${name} zeigen`;
    button.setAttribute('aria-label', `Richtung ${name}`);
    button.setAttribute('aria-pressed', active);
    button.style.setProperty('--deg', `${i * (360 / DIRECTIONS.length)}deg`);
    button.innerHTML = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3.5 10.5 8 6l4.5 4.5"/></svg>';
    button.addEventListener('click', () => { if (active) back(); else showFocus(i); });
    L.DomEvent.disableClickPropagation(button);
    return button;
  });
  return element('div', 'compass', ...buttons);
}

/** Radius der Mitte samt Kompass; gilt auch, wenn der Kompass im Umkreis-Zoom gerade fehlt. */
function compassRadius() {
  const button = document.querySelector('.compass button');
  return document.querySelector('.center').offsetWidth / 2 + (button ? button.offsetWidth + 5 : 0);
}

/** Die Vorhersage reicht nicht mehr bis heute: Anzeige leeren und neu laden. */
function discard(origin) {
  layer.clearLayers();
  labels = [];
  current = focus = near = null;
  $('back').hidden = true;
  if (origin.gps) locate(); else show(origin);
}

/** @param keepStatus lässt die Meldung über eine laufende oder gescheiterte Anfrage stehen */
function render(keepStatus = false) {
  const view = near ?? focus ?? current;
  const { origin } = view;
  const { mode } = settings;
  const now = Date.now();
  const own = sunHours(view.data, now);
  if (!own) return discard(origin);
  const hours = own[mode];
  const places = view.places.filter((p) => sunHours(p.data, now)).map((p) => {
    const h = sunHours(p.data, now)[mode];
    return { ...p, hours: h, diff: h - hours };
  });
  const still = mode === 'rest' ? 'noch ' : '';
  const day = mode === 'tomorrow' ? 'morgen' : 'heute';
  layer.clearLayers();

  if (near) {
    L.circle([origin.lat, origin.lon], {
      radius: CONFIG.nearbyKm * 1000, color: '#1158cc', weight: 1.5, dashArray: '5 6', fillOpacity: 0.04, interactive: false,
    }).addTo(layer);
  }
  // Übersicht: Differenz mit Pfeil. Zoom-Modus: Sonnenstunden, die Differenz zeigt nur der farbige Rand.
  labels = places.map((p) => ({
    place: p,
    node: element('div', near ? 'place near' : 'place',
      element('b', '', near ? formatHours(p.hours) : formatDiff(p.diff)), element('span', '', p.name)),
    polygon: near ? null : L.polygon([], {
      color: '#39424e', weight: 1, opacity: 0.55, fillColor: arrowColor(p.diff), fillOpacity: 0.95, interactive: false,
    }).addTo(layer),
  }));

  for (const { place: p, node } of labels) {
    if (near) node.style.borderColor = arrowColor(p.diff);
    const marker = label(p, node, { alt: `${p.name}: ${node.firstChild.textContent}`, title: p.name });
    const open = () => map.openPopup(placePopup(p, still, day), [p.lat, p.lon], {
      offset: [0, -8],
      // Nicht unter Suchfeld oder Infokarte öffnen.
      autoPanPaddingTopLeft: [12, $('search').getBoundingClientRect().bottom + 10],
      autoPanPaddingBottomRight: [12, 12],
    });
    onTap(marker, open, () => showNear(p));
    marker.on('keypress', (event) => { if (event.originalEvent.key === 'Enter') open(); });
  }
  const middle = element('div', 'center', element('b', '', formatHours(hours)), element('span', '', mode === 'rest' ? 'Sonne übrig' : `Sonne ${day}`));
  if (!near) middle.append(compass());
  const center = label(origin, middle, {
    keyboard: false, zIndexOffset: 1000,
  });
  onTap(center, null, () => { if (!near) showNear(origin); });

  for (const id of ['distance', 'distance-value']) $(id).hidden = Boolean(near);
  document.querySelector('label[for=distance]').hidden = Boolean(near);
  $('back').hidden = !near && !focus;
  $('back').textContent = near && focus ? `‹ Zurück zu Richtung ${DIRECTIONS[focus.direction]}` : '‹ Zurück zur Übersicht';
  const age = isStale(view) || !navigator.onLine ? `${asOf()} ` : '';
  const intro = `${age}${near ? 'Rund um ' : ''}${origin.name}: ${still}${formatHours(hours)} Sonne ${day}.`;
  if (!keepStatus) {
    if (near) setStatus(`${intro} ${nearbySummary(hours, places, mode)}`);
    else if (focus) setStatus(`${intro} ${nearbySummary(hours, places, mode, `Richtung ${DIRECTIONS[focus.direction]}`)}`);
    else setStatus(`${intro} ${summary(hours, places, mode, { ...CONFIG, distanceKm: view.distanceKm })}`);
  }
  fit();
  drawArrows();
}

function fit() {
  const { origin, places, direction, distanceKm } = near ?? focus ?? current;
  let view;
  if (focus && !near) {
    // Bei unveränderter Fenstergröße nicht näher heran als bei der Auswahl, sonst ragen Schilder hinaus.
    const maxZoom = focus.size === String(map.getSize()) ? focus.zoom : undefined;
    view = focusViewport(origin, direction * (360 / DIRECTIONS.length), distanceKm, freeArea(), maxZoom);
  } else {
    view = viewport(origin, near ? circlePoints(origin) : places);
  }
  const { center, zoom } = view;
  map.setView(center, zoom, { animate: false });
}

/** Von Suchfeld und Infokarte unverdeckter Teil der Karte in Pixeln. */
function freeArea() {
  const size = map.getSize();
  const panel = $('panel').getBoundingClientRect();
  // Im Querformat auf dem Handy stehen Suche und Infokarte links neben der Karte (siehe style.css).
  const docked = matchMedia('(max-height: 520px) and (min-width: 640px)').matches;
  return docked
    ? { left: panel.right + 6, right: size.x - 6, top: 6, bottom: size.y - 22 }
    : { left: 6, right: size.x - 6, top: $('search').getBoundingClientRect().bottom + 10, bottom: panel.top - 10 };
}

/**
 * Ausschnitt für die Richtungsansicht: Der Standort rückt an den Rand, der gewählten Richtung gegenüber.
 * Sichtbar bleiben müssen die eingestellte Entfernung in beiden Nachbarrichtungen und etwas mehr geradeaus.
 * @returns zoom, center und at (Lage des Standorts im Fenster in Pixeln)
 */
function focusViewport(origin, deg, distanceKm, area, maxZoom = map.getMaxZoom()) {
  const points = [pointAt(origin, deg, distanceKm * 1.2), pointAt(origin, deg - 45, distanceKm), pointAt(origin, deg + 45, distanceKm)];
  const ring = compassRadius();
  const width = area.right - area.left;
  const height = area.bottom - area.top;
  const extent = (zoom) => {
    const from = map.project([origin.lat, origin.lon], zoom);
    const box = { left: -ring, right: ring, top: -ring, bottom: ring };
    for (const p of points) {
      const { x, y } = map.project([p.lat, p.lon], zoom).subtract(from);
      box.left = Math.min(box.left, x - 44);
      box.right = Math.max(box.right, x + 44);
      box.top = Math.min(box.top, y - 24);
      box.bottom = Math.max(box.bottom, y + 24);
    }
    return box;
  };
  let low = map.getMinZoom();
  let high = maxZoom;
  for (let i = 0; i < 20; i++) {
    const zoom = (low + high) / 2;
    const box = extent(zoom);
    if (box.right - box.left <= width && box.bottom - box.top <= height) low = zoom; else high = zoom;
  }
  const box = extent(low);
  // Übriger Platz liegt vor dem Standort in Blickrichtung, quer dazu wird er gleich verteilt.
  const rad = (deg * Math.PI) / 180;
  const share = { x: 0.5 - 0.5 * Math.sign(Math.round(Math.sin(rad) * 10)), y: 0.5 + 0.5 * Math.sign(Math.round(Math.cos(rad) * 10)) };
  const at = L.point(
    area.left + (width - (box.right - box.left)) * share.x - box.left,
    area.top + (height - (box.bottom - box.top)) * share.y - box.top,
  );
  const center = map.project([origin.lat, origin.lon], low).add(map.getSize().divideBy(2)).subtract(at);
  return { zoom: low, center: map.unproject(center, low), at };
}

/** Ausschnitt, in dem der Punkt genau in der Mitte liegt und alle Orte sichtbar sind. */
function viewport(origin, places) {
  const size = map.getSize();
  const area = freeArea();
  const top = area.top + 24;
  const bottom = size.y - area.bottom + 24;
  const left = area.left - 6;
  const halfX = (size.x - left) / 2 - 52;
  const halfY = (size.y - top - bottom) / 2;
  const at = map.project([origin.lat, origin.lon], 0);
  let scale = Infinity;
  for (const p of places) {
    const d = map.project([p.lat, p.lon], 0).subtract(at);
    scale = Math.min(scale, halfX / Math.abs(d.x), halfY / Math.abs(d.y));
  }
  const zoom = Number.isFinite(scale) && scale > 0 ? Math.log2(scale) : 8;
  // Mitte des freien Bereichs zwischen Suchfeld und Infokarte statt Mitte des Fensters.
  const center = map.project([origin.lat, origin.lon], zoom).add([-left / 2, (bottom - top) / 2]);
  return { center: map.unproject(center, zoom), zoom };
}

/** Abstand vom Schildmittelpunkt zum Schildrand in Richtung u. */
const edgeDistance = (node, u) => Math.min(
  node.offsetWidth / 2 / Math.abs(u.x || 1e-9),
  node.offsetHeight / 2 / Math.abs(u.y || 1e-9),
);

/**
 * Rückt Schilder so weit vom Standort ab, dass ein Pfeil dazwischen passt, und schiebt
 * überlappende senkrecht auseinander, denn auf dem Handy ist die Breite knapp.
 * @returns Verschiebung je Schild in Pixeln
 */
function spreadLabels(from, start) {
  const boxes = labels.map(({ place, node, polygon }) => {
    const p = map.latLngToLayerPoint([place.lat, place.lon]);
    let { x, y } = p;
    if (polygon) {
      const length = p.distanceTo(from) || 1;
      const u = p.subtract(from).divideBy(length);
      const push = Math.max(0, start + 20 + edgeDistance(node, u) - length);
      x += u.x * push;
      y += u.y * push;
    }
    return { node, x, y, x0: p.x, y0: p.y, w: node.offsetWidth, h: node.offsetHeight };
  });
  for (let round = 0; round < 30; round++) {
    let moved = false;
    for (const a of boxes) {
      for (const b of boxes) {
        if (a === b || a.y > b.y) continue;
        const overlap = (a.h + b.h) / 2 + 3 - (b.y - a.y);
        if (overlap <= 0.5 || Math.abs(a.x - b.x) >= (a.w + b.w) / 2 + 3) continue;
        a.y -= overlap / 2;
        b.y += overlap / 2;
        moved = true;
      }
    }
    if (!moved) break;
  }
  return boxes.map((b) => {
    b.node.style.left = `${b.x - b.x0}px`;
    b.node.style.top = `${b.y - b.y0}px`;
    return L.point(b.x - b.x0, b.y - b.y0);
  });
}

/** Pfeile haben feste Pixelbreite und werden deshalb je Zoomstufe neu berechnet. */
function drawArrows() {
  if (!current) return;
  const { origin } = near ?? focus ?? current;
  const start = compassRadius() + 3;
  const from = map.latLngToLayerPoint([origin.lat, origin.lon]);
  const shifts = spreadLabels(from, start);
  if (near) return;
  for (const [i, { place, node, polygon }] of labels.entries()) {
    const to = map.latLngToLayerPoint([place.lat, place.lon]);
    const delta = to.subtract(from);
    const length = Math.hypot(delta.x, delta.y);
    const u = delta.divideBy(length || 1);
    // Vor dem Schild enden: dessen Rand liegt je nach Richtung verschieden weit außen.
    const shift = shifts[i].x * u.x + shifts[i].y * u.y;
    const tip = length + shift - edgeDistance(node, u) - 3;
    if (tip - start < 14) { polygon.setLatLngs([]); continue; }
    const neck = tip - Math.min(20, (tip - start) * 0.6);
    const outline = [[start, 5], [neck, 5], [neck, 13], [tip, 0], [neck, -13], [neck, -5], [start, -5]];
    polygon.setLatLngs(outline.map(([along, side]) => map.layerPointToLatLng([
      from.x + u.x * along - u.y * side,
      from.y + u.y * along + u.x * side,
    ])));
  }
}
map.on('zoomend', drawArrows);
map.on('resize', () => { if (current) { fit(); drawArrows(); } });

function locate() {
  const id = ++request;
  target = null;
  const failed = (text) => {
    if (id !== request) return;
    target = current?.origin ?? null;
    setStatus(`${text} ${asOf()}`.trim(), locate);
    if (current) render(true);
  };
  if (!navigator.onLine && current) return showError(new TypeError('offline'), locate);
  if (!navigator.geolocation) return failed('Dein Browser kennt keinen Standort. Suche oben einen Ort.');
  setStatus(`${asOf()} Standort wird ermittelt …`.trim(), null, true);
  navigator.geolocation.getCurrentPosition(
    ({ coords }) => { if (id === request) show({ lat: coords.latitude, lon: coords.longitude, gps: true }); },
    (error) => failed(error.code === error.PERMISSION_DENIED
      ? 'Der Standort ist nicht freigegeben. Suche oben einen Ort oder erlaube den Zugriff.'
      : 'Der Standort wurde nicht gefunden. Suche oben einen Ort.'),
    { timeout: 15000, maximumAge: 5 * 60 * 1000 },
  );
}
$('locate').addEventListener('click', () => { $('query').value = ''; $('results').hidden = true; locate(); });

let searchTimer;
let searchId = 0;
async function search() {
  const id = ++searchId;
  const text = $('query').value.trim();
  if (text.length < 2) { $('results').hidden = true; return; }
  let items;
  try {
    const params = new URLSearchParams({ name: text, count: '5', language: 'de' });
    const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`);
    if (!response.ok) throw new Error();
    const found = (await response.json()).results || [];
    items = found.map((r) => {
      const button = element('button', '', r.name, ' ', element('small', '', [r.admin1, r.country].filter(Boolean).join(', ')));
      button.type = 'button';
      button.addEventListener('click', () => {
        $('query').value = r.name;
        $('results').hidden = true;
        $('query').blur();
        show({ lat: r.latitude, lon: r.longitude, name: r.name });
      });
      return element('li', '', button);
    });
    if (!items.length) items = [element('li', 'note', 'Kein Ort gefunden.')];
  } catch {
    items = [element('li', 'note', 'Die Ortssuche ist gerade nicht erreichbar.')];
  }
  if (id !== searchId) return;
  $('results').replaceChildren(...items);
  $('results').hidden = false;
}
$('query').addEventListener('input', () => {
  searchId++;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(search, 300);
});
$('search').addEventListener('submit', (event) => {
  event.preventDefault();
  clearTimeout(searchTimer);
  const first = $('results').querySelector('button');
  if (first && !$('results').hidden) first.click(); else search();
});
map.on('click', () => { $('results').hidden = true; });
// Doppeltippen auf die Karte: gemeint ist der Ort, dessen Name dort steht, sonst genau dieser Punkt.
onTap(map, null, async ({ latlng, containerPoint }) => {
  if (!current) return;
  const rows = await placeRows().catch(() => []);
  const hit = rows.find(([, lat, lon]) => Math.abs(lat - latlng.lat) < 1
    && map.latLngToContainerPoint([lat, lon]).distanceTo(containerPoint) < 30);
  showNear(hit ? { name: hit[0], lat: hit[1], lon: hit[2] } : { lat: latlng.lat, lon: latlng.lng });
});

$('distance').value = settings.distanceKm;
const showDistance = () => { $('distance-value').textContent = `${$('distance').value} km`; };
showDistance();
$('distance').addEventListener('input', showDistance);
let distanceTimer;
$('distance').addEventListener('change', () => {
  settings.distanceKm = Number($('distance').value);
  saveSettings();
  // Mit den Pfeiltasten kommen viele Änderungen kurz nacheinander.
  clearTimeout(distanceTimer);
  distanceTimer = setTimeout(() => {
    if (focus) showFocus(focus.direction); else if (target) show(target);
  }, 300);
});

for (const radio of document.querySelectorAll('input[name=mode]')) {
  radio.checked = radio.value === settings.mode;
  radio.addEventListener('change', () => {
    settings.mode = radio.value;
    saveSettings();
    // Alle Werte sind schon geladen. Meldungen über eine laufende oder gescheiterte Anfrage bleiben stehen.
    if (current) render(busy || !$('retry').hidden);
  });
}

function isStale({ loadedAt }) {
  return Date.now() - loadedAt > REFRESH_AFTER_MS || new Date(loadedAt).toDateString() !== new Date().toDateString();
}
function refresh() {
  if (near) showNear(near.origin);
  else if (focus) showFocus(focus.direction);
  else if (current.origin.gps) locate();
  else show(current.origin);
}
// Beim Zurückkehren in die App veraltete Werte (oder die von gestern) erneuern.
document.addEventListener('visibilitychange', () => {
  if (document.hidden || !current) return;
  if (isStale(near ?? focus ?? current)) refresh(); else if (settings.mode === 'rest' && !busy) render();
});

window.addEventListener('online', () => {
  if (tilesMissing) { tilesMissing = false; tiles.redraw(); }
  whenOnline?.();
});

startServiceWorker((activate) => {
  $('update').hidden = false;
  $('update').onclick = activate;
  if (current) { fit(); drawArrows(); }
});

restoreView();
locate();
