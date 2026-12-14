const CACHE_NAME = 'lf-erp-v3';

const SHELL = [
  '/index.html',
  '/admin.html',
  '/css/style.css',
  '/css/operacao.css',
  '/manifest.json', '/icons/icon.svg', '/assets/lf-erp-wordmark-960.png',
  '/js/app.js', '/js/api.js', '/js/auth.js', '/js/dashboard.js', '/js/feedback.js', '/js/utils.js',
  '/js/pdv.js', '/js/pdvOffline.js', '/js/theme-init.js', '/js/sentry-init.js',
  '/js/adminGuard.js', '/js/admin.js',
  '/etiquetas.html', '/js/etiquetas.js', '/orcamento-pdf.html', '/js/orcamento-pdf.js',
  '/pdv-cliente.html', '/js/pdv-cliente.js', '/checkout.html', '/js/checkout.js', '/portal.html', '/js/portal.js',
];

// Instala e pré-cacheia o shell mínimo
self.addEventListener('install', (e) => {
  e.waitUntil(
    caches.open(CACHE_NAME)
      .then((c) => c.addAll(SHELL))
      .then(() => self.skipWaiting())
  );
});

// Remove caches de versões antigas
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((k) => k.startsWith('lf-erp-') && k !== CACHE_NAME)
          .map((k) => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

// Somente arquivos da interface entram no cache. Respostas da API ficam na rede.
self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;
  const pagina = url.pathname === '/' ? '/index.html' : url.pathname;
  if (!SHELL.includes(pagina) && !/^\/(js|css|icons|assets)\//.test(pagina)) return;
  const resposta = fetch(req);
  event.waitUntil(resposta.then(res => {
    if (res.ok && !res.redirected) {
      const copia = res.clone();
      return caches.open(CACHE_NAME).then(cache => cache.put(pagina, copia));
    }
  }).catch(() => {}));
  event.respondWith(resposta.catch(async () => {
    const cache = await caches.open(CACHE_NAME);
    return (await cache.match(pagina)) || Response.error();
  }));
});
