// Trägt alle App-Dateien mit Prüfsumme in sw.js ein. Aufruf: npm run build
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = new URL('../', import.meta.url);
const SW = new URL('sw.js', root);
const APP_FILE = /^(?!sw\.js$)[^/]+\.(html|css|js|png|svg|webmanifest)$|^(vendor|data)\/[^/]+\.(css|js|json)$/;

/** Inhalt, den sw.js zu den aktuellen Dateien haben muss. */
export function buildServiceWorker() {
  const list = ['', 'vendor/', 'data/'].flatMap((dir) => readdirSync(new URL(`./${dir}`, root)).map((name) => dir + name))
    .filter((path) => APP_FILE.test(path)).sort();
  const sha = (content) => createHash('sha256').update(content);
  const files = Object.fromEntries(list.map((path) => [path, `sha256-${sha(readFileSync(new URL(path, root))).digest('base64')}`]));
  const version = sha(JSON.stringify(files)).digest('hex').slice(0, 12);
  const block = `// <Dateien>\nconst VERSION = '${version}';\nconst FILES = ${JSON.stringify(files, null, 2)};\n// </Dateien>`;
  return readFileSync(SW, 'utf8').replace(/\/\/ <Dateien>[^]*\/\/ <\/Dateien>/, () => block);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) writeFileSync(SW, buildServiceWorker());
