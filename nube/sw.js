// Guarda la app en el teléfono para que abra sin internet (y sin la laptop encendida).
// Solo guarda los archivos de la app; los datos viven en IndexedDB y nunca pasan por aquí.
// Caché con nombre propio de esta carpeta: no choca con otra app publicada en el mismo sitio.
const BASE = 'app:' + new URL(self.registration.scope).pathname + ':';
const CACHE = BASE + 'v16';
const ARCHIVOS = ['index.html', 'config.js', 'local.js', 'taller.js', 'ajustes.js', 'pdf.js', 'compras.js', 'excel.js', 'piezas.js', 'notificaciones.js', 'nube.js', 'nube.css', 'diseno.css', 'manifest.webmanifest',
  '../estilos.css', '../icono.svg', '../jost.woff2', '../icono-180.png', '../icono-192.png', '../icono-512.png'];
const esDeLaApp = (url) => ARCHIVOS.some((a) => url.pathname.endsWith(a.replace('../', '/'))) || url.pathname.endsWith('/nube/');

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith(BASE) && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});
// Abre al instante con la copia guardada y, por detrás, baja la versión nueva (se ve la próxima vez que se abra).
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || !esDeLaApp(url)) return; // Supabase, Google y fotos: nunca se guardan aquí
  e.respondWith(caches.open(CACHE).then(async (c) => {
    const guardada = await c.match(e.request, { ignoreSearch: true });
    const red = fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; });
    if (guardada) { e.waitUntil(red.catch(() => {})); return guardada; }
    return red.catch(async () => (await c.match('index.html')) || Response.error());
  }));
});

// Avisos al teléfono: llegan cifrados del servidor (función "notificar") y aquí se muestran, aunque la app esté cerrada.
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { cuerpo: e.data?.text() || '' }; }
  const icono = new URL('../icono-192.png', self.registration.scope).href;
  e.waitUntil((async () => {
    await self.registration.showNotification(d.titulo || 'Aviso', {
      body: d.cuerpo || '', icon: icono, tag: d.etiqueta || undefined, renotify: !!d.etiqueta, data: { ruta: d.ruta || '#/' },
    });
    // Si la app está abierta, que baje ya la pieza nueva y lo diga en pantalla (también si esa ventana se abrió antes de esta versión).
    for (const c of await self.clients.matchAll({ type: 'window', includeUncontrolled: true })) c.postMessage({ sincronizar: true, aviso: d.titulo || '' });
  })());
});
// Tocar el aviso abre la app en esa pieza (o la trae al frente si ya estaba abierta).
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const ruta = e.notification.data?.ruta || '#/';
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    const abierta = ventanas.find((c) => c.url.startsWith(self.registration.scope));
    if (abierta) { abierta.postMessage({ ruta, sincronizar: true }); return abierta.focus(); }
    return self.clients.openWindow(new URL('index.html' + ruta, self.registration.scope).href);
  })());
});
