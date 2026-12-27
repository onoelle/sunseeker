const CHECK_EVERY_MS = 60 * 60 * 1000;

/**
 * Meldet den Service Worker an und hält die App aktuell.
 * @param onUpdate wird mit einer Funktion aufgerufen, die eine fertig geladene neue Version startet
 */
export async function startServiceWorker(onUpdate) {
  if (!('serviceWorker' in navigator)) return;
  const { serviceWorker } = navigator;
  let reloading = false;
  const reload = () => {
    if (reloading) return;
    reloading = true;
    location.reload();
  };
  // Hat eine neue Version übernommen, passt die geöffnete Seite nicht mehr zu den gespeicherten Dateien.
  if (serviceWorker.controller) serviceWorker.addEventListener('controllerchange', reload);

  const activate = (worker) => {
    worker.addEventListener('statechange', () => { if (worker.state === 'activated') reload(); });
    worker.postMessage('activate');
  };

  let registration;
  try {
    registration = await serviceWorker.register('sw.js', { updateViaCache: 'none' });
  } catch (error) {
    console.warn('Die App ist nicht offline verfügbar:', error);
    return;
  }

  // Beim letzten Mal schon geladen: gleich beim Start wechseln, da ist noch nichts eingegeben.
  if (registration.waiting && registration.active) { activate(registration.waiting); return; }

  const watch = (worker) => worker?.addEventListener('statechange', () => {
    // Ohne aktive Version ist es die erste Installation, da gibt es nichts zu melden.
    if (worker.state === 'installed' && registration.active) onUpdate(() => activate(worker));
  });
  watch(registration.installing);
  registration.addEventListener('updatefound', () => watch(registration.installing));

  // Installierte Apps bleiben oft tagelang geöffnet und würden sonst nie nach einer neuen Version fragen.
  let checkedAt = Date.now();
  document.addEventListener('visibilitychange', () => {
    if (document.hidden || Date.now() - checkedAt < CHECK_EVERY_MS) return;
    checkedAt = Date.now();
    registration.update().catch(() => {}); // offline: beim nächsten Mal
  });
}
