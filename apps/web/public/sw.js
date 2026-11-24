// Service worker : garde la coquille de l'application pour l'ouvrir sans réseau. Les appels à l'API ne sont jamais mis en cache ici
// (les données lues hors-ligne viennent du cache applicatif, voir src/api/client.ts).
const CACHE = 'carnet-shell-__BUILD__';
const AUDIO = 'carnet-audio-v1'; // les voix enregistrées : cache à part, conservé d'une version à l'autre
const SHELL = ['/', '/app.js', '/app.css', '/manifest.webmanifest', '/icon.svg'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE && k !== AUDIO).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname.startsWith('/audio/')) { e.respondWith(audio(e.request)); return; }
  // réseau d'abord (version à jour), cache en secours
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res.ok) caches.open(CACHE).then((c) => c.put(e.request, res.clone()));
        return res;
      })
      .catch(() => caches.match(e.request).then((r) => r ?? caches.match('/'))),
  );
});

// Voix enregistrées (.mp3) : d'abord la copie du téléphone (elle marche sans réseau), mise à jour en arrière-plan quand le réseau est là.
// Le lecteur audio demande souvent seulement un morceau (en-tête Range) : on garde le fichier entier et on répond en « 206 » comme un vrai serveur,
// sinon l'audio ne se lit pas (et un morceau seul ne peut pas être gardé en cache).
async function audio(req) {
  const cache = await caches.open(AUDIO);
  const key = new Request(req.url);
  let res = await cache.match(key);
  const refresh = fetch(key).then((net) => { if (net.ok) { cache.put(key, net.clone()); } return net; });
  if (!res) {
    try { res = await refresh; } catch { return new Response('', { status: 503 }); }
    if (!res.ok) return res;
    res = res.clone();
  } else { refresh.catch(() => undefined); }
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.get('range') ?? '');
  if (!range) return res;
  const blob = await res.blob();
  const size = blob.size;
  let start = range[1] === '' ? Math.max(size - Number(range[2]), 0) : Number(range[1]);
  let end = range[1] === '' || range[2] === '' ? size - 1 : Math.min(Number(range[2]), size - 1);
  if (start > end || start >= size) return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(blob.slice(start, end + 1), { status: 206, headers: { 'Content-Type': 'audio/mpeg', 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' } });
}
