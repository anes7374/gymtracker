// Service Worker: hält alle App-Dateien offline vor.
//
// VERSION wird beim Deploy (GitHub Actions) automatisch durch Datum + Commit
// ersetzt. Dadurch ändert sich diese Datei bei jedem Deploy, der Browser
// erkennt die neue Version und die App zeigt "Update verfügbar".

const VERSION = '__BUILD__';
// Lokal (nicht ersetzter Platzhalter): immer frisch aus dem Netz laden.
// Bewusst ohne den Platzhalter-Text, weil der Build ihn überall ersetzt.
const DEV = VERSION.startsWith('__');
const CACHE = 'gymtracker-' + VERSION;

// Jede Datei der App muss hier stehen (wird per Test geprüft: npm test).
const ASSETS = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/app.css',
  './js/main.js',
  './js/pi.js',
  './js/coach.js',
  './js/micros-data.js',
  './js/push.js',
  './js/ui/coach-card.js',
  './js/router.js',
  './js/db.js',
  './js/repo.js',
  './js/active.js',
  './js/timer.js',
  './js/theme.js',
  './js/pwa.js',
  './js/version.js',
  './js/wakelock.js',
  './js/lib/format.js',
  './js/lib/calc.js',
  './js/lib/strong-csv.js',
  './js/lib/backup.js',
  './js/lib/exercises-data.js',
  './js/lib/uid.js',
  './js/lib/stats.js',
  './js/lib/split.js',
  './js/lib/templates.js',
  './js/lib/body.js',
  './js/lib/summary.js',
  './js/lib/analysis.js',
  './js/lib/bulk.js',
  './js/lib/nutrition.js',
  './js/lib/micros.js',
  './js/lib/daily-report.js',
  './js/lib/coach-data.js',
  './js/lib/food-search.js',
  './js/lib/plan-import.js',
  './js/lib/recipe-entry.js',
  './js/lib/pi-sync.js',
  './js/lib/recovery.js',
  './js/ui/recovery-card.js',
  './js/ui/dom.js',
  './js/ui/icons.js',
  './js/ui/sheets.js',
  './js/ui/picker.js',
  './js/ui/chart.js',
  './js/ui/exercise-settings.js',
  './js/ui/sortable.js',
  './js/ui/insights.js',
  './js/ui/share.js',
  './js/ui/bulk-card.js',
  './js/ui/food-ui.js',
  './js/ui/food-search-ui.js',
  './js/ui/scanner.js',
  './js/ui/plan-ui.js',
  './js/ui/recipe-sheet.js',
  './js/views/home.js',
  './js/views/workout.js',
  './js/views/template.js',
  './js/views/history.js',
  './js/views/exercises.js',
  './js/views/settings.js',
  './js/views/progress.js',
  './js/views/split.js',
  './js/views/summary.js',
  './js/views/body.js',
  './js/views/year.js',
  './js/views/analyze.js',
  './js/views/report.js',
  './js/views/food.js',
  './js/views/food-add.js',
  './js/views/foods.js',
  './js/views/food-stats.js',
  './js/views/micros.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/favicon-32.png',
  './data/bls.json',
  './data/bls-micro.json',
  './vendor/zxing/zxing-reader.js',
  './vendor/zxing/zxing_reader.wasm',
  './vendor/zxing/LICENSE.txt',
];

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // cache: 'reload' umgeht den HTTP-Cache, damit wirklich die neuen Dateien kommen.
    await cache.addAll(ASSETS.map((url) => new Request(url, { cache: 'reload' })));
    // Erstinstallation sofort aktivieren; Updates warten auf "Neu laden".
    if (!self.registration.active) await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => k.startsWith('gymtracker-') && k !== CACHE).map((k) => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data?.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;

  if (DEV) {
    event.respondWith(fetch(req).catch(() => fromCache(req)));
    return;
  }
  event.respondWith(fromCache(req).then((res) => res || fetch(req)));
});

async function fromCache(req) {
  // Nur aus dem eigenen Cache lesen – sonst könnte ein alter Service Worker
  // schon Dateien einer gerade installierten neuen Version ausliefern.
  const cache = await caches.open(CACHE);
  // Navigationen (Start der App, Neuladen) bekommen immer die index.html.
  if (req.mode === 'navigate') return cache.match('./index.html', { ignoreSearch: true });
  return cache.match(req, { ignoreSearch: true });
}

// --- Push vom Raspberry Pi (z. B. „Dein Coach-Bericht ist da“) -------------------
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data?.text() || '' }; }
  event.waitUntil(self.registration.showNotification(data.title || 'GymTracker', {
    body: data.body || '',
    tag: data.tag || 'gymtracker',
    icon: './icons/icon-192.png',
    badge: './icons/icon-192.png',
    data: { url: data.url || './#/food' },
  }));
});

// Antippen: offene App nach vorne holen (und hinnavigieren) oder neu öffnen
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || './', self.registration.scope).href;
  event.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of wins) {
      if (w.url.startsWith(self.registration.scope)) {
        await w.focus();
        if ('navigate' in w) await w.navigate(target).catch(() => {});
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
