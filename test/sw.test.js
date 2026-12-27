import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { buildServiceWorker } from '../tools/build-sw.js';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');

test('sw.js passt zu den App-Dateien (sonst: npm run build)', () => {
  assert.ok(read('sw.js') === buildServiceWorker(), 'sw.js ist veraltet, bitte npm run build ausführen');
});

test('Alles, was die Startseite und das Manifest laden, ist offline verfügbar', () => {
  const sw = read('sw.js');
  const linked = [...read('index.html').matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
  const icons = JSON.parse(read('manifest.webmanifest')).icons.map((icon) => icon.src);
  for (const path of ['index.html', 'logic.js', 'pwa.js', 'data/places.json', 'data/places-small.json', ...linked, ...icons]) {
    assert.ok(sw.includes(`"${path}": "sha256-`), path);
  }
});
