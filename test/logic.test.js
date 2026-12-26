import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { arrowColor, bearing, distanceKm, formatDiff, pickPlaces, summary } from '../logic.js';

const rows = JSON.parse(readFileSync(new URL('../data/places.json', import.meta.url)));
const berlin = { lat: 52.52, lon: 13.405 };
const hamburg = { lat: 53.551, lon: 9.994 };

test('Entfernung und Kurs Berlin–Hamburg', () => {
  assert.ok(Math.abs(distanceKm(berlin, hamburg) - 255) < 3);
  assert.ok(Math.abs(bearing(berlin, hamburg) - 298) < 2);
  assert.ok(Math.abs(bearing(berlin, { lat: 53, lon: 13.405 })) < 0.01);
});

test('acht Orte rund um Kassel, alle im Ring', () => {
  const places = pickPlaces({ lat: 51.316, lon: 9.497 }, rows);
  assert.equal(places.length, 8);
  for (const p of places) assert.ok(p.km >= 80 && p.km <= 120, p.name);
});

test('größter Ort gewinnt, Richtung ohne Ort entfällt, Norden geht über 0 Grad', () => {
  const o = { lat: 50, lon: 10 };
  const places = pickPlaces(o, [
    ['ZuNah', 50.2, 10, 99], ['Groß', 50.9, 10.05, 20], ['Klein', 50.9, 9.95, 10],
  ]);
  assert.deepEqual(places.map((p) => p.name), ['Groß']);
});

test('Orte halten Abstand zueinander', () => {
  for (const o of [{ lat: 48.137, lon: 11.575 }, { lat: 50.776, lon: 6.084 }, { lat: 50.088, lon: 14.42 }]) {
    const angles = pickPlaces(o, rows).map((p) => p.bearing).sort((a, b) => a - b);
    angles.forEach((a, i) => assert.ok(((angles[(i + 1) % angles.length] - a + 360) % 360) >= 18));
  }
});

test('Farben: grau, blass, kräftig, gekappt', () => {
  assert.equal(arrowColor(0.3), arrowColor(-0.3));
  assert.equal(arrowColor(0.5), 'rgb(255, 236, 158)');
  assert.equal(arrowColor(2), 'rgb(255, 179, 0)');
  assert.equal(arrowColor(7), arrowColor(2));
  assert.equal(arrowColor(-0.5), 'rgb(190, 216, 248)');
  assert.equal(arrowColor(-3), 'rgb(17, 88, 204)');
});

test('Texte', () => {
  assert.equal(formatDiff(1.52), '+1,5 h');
  assert.equal(formatDiff(-0.04), '±0 h');
  assert.equal(formatDiff(-2), '−2,0 h');
  assert.match(summary([{ name: 'A', diff: 0.2, hours: 1 }]), /lohnt sich heute nicht/);
  assert.match(summary([{ name: 'A', diff: 0.2, hours: 1 }, { name: 'B', diff: 2, hours: 3 }]), /B mit 3,0 h \(\+2,0 h\)/);
});
