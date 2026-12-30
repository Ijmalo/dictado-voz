// Solo en la versión publicada: guarda la página para que se abra sin conexión. El modelo lo guarda la propia página
// (recurso(), en app.js). No envía nada: solo contesta a lo que la página pide.
const VERSION = "dictado-/*{version}*/";
const RECURSOS = /*{recursos}*/;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(["./", "manifest.webmanifest", "icono-180.png", "icono-512.png"])).then(() => self.skipWaiting()));
});

self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    for (const n of await caches.keys()) if (n.startsWith("dictado-") && n !== VERSION && n !== "dictado-recursos") await caches.delete(n);
    // Los modelos de versiones anteriores ya no sirven.
    const guardados = await caches.open("dictado-recursos"), vigentes = RECURSOS.map(r => new URL(r, self.registration.scope).href);
    for (const p of await guardados.keys()) if (!vigentes.includes(p.url)) await guardados.delete(p);
    await self.clients.claim();
  })());
});

// La página, de la red si se puede, para tener siempre la última versión; lo demás, de lo guardado.
self.addEventListener("fetch", e => {
  if (e.request.method !== "GET" || !e.request.url.startsWith(self.registration.scope)) return;
  if (e.request.mode === "navigate") e.respondWith(fetch(e.request).catch(() => caches.match("./")));
  else e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});
