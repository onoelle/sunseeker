// Reine Rechenlogik ohne DOM und Netzwerk, siehe test/logic.test.js.

export const CONFIG = {
  distanceKm: 100, // Zielentfernung (Luftlinie)
  toleranceKm: 20, // erlaubte Abweichung davon
  directions: 8, // Anzahl der Himmelsrichtungen
  weakHours: 0.5, // ab hier farbig (blass)
  strongHours: 2, // ab hier kräftig
};

const RAD = Math.PI / 180;

export function distanceKm(a, b) {
  const dLat = (b.lat - a.lat) * RAD;
  const dLon = (b.lon - a.lon) * RAD;
  const h = Math.sin(dLat / 2) ** 2
    + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

/** Kompasskurs von a nach b in Grad (0 = Norden, 90 = Osten). */
export function bearing(a, b) {
  const dLon = (b.lon - a.lon) * RAD;
  const y = Math.sin(dLon) * Math.cos(b.lat * RAD);
  const x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD)
    - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos(dLon);
  return (Math.atan2(y, x) / RAD + 360) % 360;
}

const angleBetween = (a, b) => Math.abs(((a - b + 540) % 360) - 180);

/**
 * Größter Ort je Himmelsrichtung im Entfernungsring, mit Mindestabstand zu den Nachbarn,
 * damit sich Pfeile und Schilder nicht überdecken.
 * Richtungen ohne Ort (z. B. offenes Meer) entfallen.
 * @param rows Zeilen [Name, Breite, Länge, Einwohner], absteigend nach Einwohnern
 */
export function pickPlaces(origin, rows, config = CONFIG) {
  const sector = 360 / config.directions;
  const maxLat = (config.distanceKm + config.toleranceKm) / 111;
  const candidates = [];
  for (const [name, lat, lon, population] of rows) {
    if (Math.abs(lat - origin.lat) > maxLat) continue;
    const km = distanceKm(origin, { lat, lon });
    if (Math.abs(km - config.distanceKm) > config.toleranceKm) continue;
    const deg = bearing(origin, { lat, lon });
    candidates.push({ name, lat, lon, population, km, bearing: deg, sector: Math.round(deg / sector) % config.directions });
  }
  const chosen = new Array(config.directions).fill(null);
  // Bleibt eine Richtung wegen des Abstands leer, zählt im zweiten Durchgang ein kleinerer Abstand.
  for (const minAngle of [sector * 0.6, sector * 0.4]) {
    for (const c of candidates) {
      if (!chosen[c.sector] && chosen.every((p) => !p || angleBetween(p.bearing, c.bearing) >= minAngle)) {
        chosen[c.sector] = c;
      }
    }
  }
  return chosen.filter(Boolean);
}

export function nearestPlace(origin, rows) {
  let best = null;
  for (const [name, lat, lon] of rows) {
    if (Math.abs(lat - origin.lat) > 0.5) continue;
    const km = distanceKm(origin, { lat, lon });
    if (!best || km < best.km) best = { name, km };
  }
  return best;
}

const PALE_YELLOW = [255, 236, 158];
const STRONG_YELLOW = [255, 179, 0];
const PALE_BLUE = [190, 216, 248];
const STRONG_BLUE = [17, 88, 204];
const GREY = 'rgb(184, 189, 196)';

const roundTenth = (hours) => Math.round(hours * 10) / 10;

/** Pfeilfarbe: gelb = mehr Sonne, blau = weniger, grau = kaum Unterschied. */
export function arrowColor(diffHours, config = CONFIG) {
  // Gerundet wie angezeigt, damit Zahl und Farbe zusammenpassen.
  const size = Math.abs(roundTenth(diffHours));
  if (size < config.weakHours) return GREY;
  const t = Math.min(1, (size - config.weakHours) / (config.strongHours - config.weakHours));
  const [from, to] = diffHours > 0 ? [PALE_YELLOW, STRONG_YELLOW] : [PALE_BLUE, STRONG_BLUE];
  return `rgb(${from.map((c, i) => Math.round(c + (to[i] - c) * t)).join(', ')})`;
}

const format = (n) => n.toFixed(1).replace('.', ',');

export const formatHours = (hours) => `${format(roundTenth(hours))} h`;

export function formatDiff(diffHours) {
  const r = roundTenth(diffHours);
  if (r === 0) return '±0 h';
  return `${r > 0 ? '+' : '−'}${format(Math.abs(r))} h`;
}

export function summary(places, config = CONFIG) {
  if (!places.length) return 'Im Umkreis wurden keine Orte gefunden.';
  const best = places.reduce((a, b) => (b.diff > a.diff ? b : a));
  if (roundTenth(best.diff) < config.weakHours) {
    return `Losfahren lohnt sich heute nicht: Rund ${config.distanceKm} km entfernt ist es nirgends deutlich sonniger.`;
  }
  return `Am sonnigsten: ${best.name} mit ${formatHours(best.hours)} (${formatDiff(best.diff)}).`;
}
