const CACHE_NAME = "100tcompras-shell-pendientes-offline";
const APP_FILES = [
  "/app/tabla_ordenable.js",
  "/app/tabla_ordenable.css",
  "/app/tabla_ordenable.js?v=editar-filas",
  "/app/tabla_ordenable.css?v=editar-filas",
  "/app/tabla_ordenable.js?v=tablas2",
  "/app/tabla_ordenable.css?v=tablas2",
  "/app/compras.js?v=editar-filas",
  "/app/planillas.js?v=carga-tabla",
  "/app/presupuesto_planilla.js?v=presupuesto-1",
  "/app/tabla_ordenable.js?v=carga-tabla",
  "/app/tabla_ordenable.css?v=carga-tabla",
  "/app/entregas.js?v=tablas2",
  "/app/importar_compras.html",
  "/app/importar_compras.js",
  "/app/compra_parcial.js",
  "/app/precios_compra.js",
  "/app/",
  "/app/index.html",
  "/app/bloc_notas.html",
  "/app/bloc_notas.js",
  "/app/comunicaciones-eventos.js",
  "/app/manifest.webmanifest",
  "/app/icon.svg",
  "/app/offline.js",
  "/app/offline-db.js",
  "/app/offline-session.js",
  "/app/offline-extra.js",
  "/app/sin-conexion.html",
  "/app/sin-conexion.js",
  "/app/planillas.html",
  "/app/planillas.js",
  "/app/tareas.html",
  "/app/tareas.js",
  "/app/compras.html",
  "/app/recorrido.html",
  "/app/recorrido.js",
  "/app/compras.js",
  "/app/entregas.html",
  "/app/entregas.js",
  "/app/fotos_entregas.js?v=zoom-fotos",
  "/app/fotos_planilla.html",
  "/app/fotos_solicitud.html",
  "/app/fotos_solicitud_pagina.js",
  "/app/fotos_planilla_pagina.js",
  "/app/entregas_fotos_dia.js",
  "/app/cambiar_contrasena.html",
  "/app/cambiar_contrasena.js",
];

self.addEventListener("install", (evento) => {
  evento.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_FILES))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (evento) => {
  evento.waitUntil(
    caches.keys()
      .then((nombres) => Promise.all(
        nombres.filter((nombre) => nombre.startsWith("100tcompras-shell-") && nombre !== CACHE_NAME)
          .map((nombre) => caches.delete(nombre))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (evento) => {
  const solicitud = evento.request;
  const url = new URL(solicitud.url);
  if (solicitud.method !== "GET" || url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith("/app/")) return;

  if (solicitud.mode === "navigate") {
    evento.respondWith(
      fetch(solicitud, { cache: "reload" }).then(async (respuesta) => {
        if (!respuesta.ok) throw Error("Servidor no disponible");
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(solicitud, respuesta.clone());
        } catch {
          // El sitio en línea sigue disponible si el navegador no puede guardar la página.
        }
        return respuesta;
      }).catch(async () => {
        const guardada = await caches.match(solicitud) || await caches.match(url.pathname);
        return guardada || caches.match("/app/index.html");
      })
    );
    return;
  }

  evento.respondWith(
    fetch(solicitud).then(async (respuesta) => {
      if (respuesta.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(solicitud, respuesta.clone());
      }
      return respuesta;
    }).catch(() => caches.match(solicitud))
  );
});

self.addEventListener("sync", (evento) => {
  if (evento.tag === "100t-sincronizar-pendientes") {
    evento.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true })
      .then((clientes) => clientes.forEach((cliente) => cliente.postMessage({ tipo: "SINCRONIZAR_PENDIENTES" }))));
  }
});
