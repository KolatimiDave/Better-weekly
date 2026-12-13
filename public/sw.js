const shellPrefix = 'better-weekly-shell-';
const shellName = shellPrefix + '__BUILD_VERSION__';
const documents = ['/', '/manifest.webmanifest', '/app-icon-192.png', '/app-icon-512.png'];

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(shellName);
    const page = await fetch('/', {cache:'reload'});
    if (!page.ok) throw new Error('Could not cache the app shell');
    const source = await page.clone().text();
    const assets = [...source.matchAll(/["'](\/assets\/[^"']+)["']/g)].map(match => match[1]);
    await cache.addAll([...new Set([...documents.slice(1), ...assets])]);
    await cache.put('/',page);
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await Promise.all((await caches.keys()).filter(name =>
      name.startsWith(shellPrefix) && name !== shellName).map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;
  if (request.mode === 'navigate' && url.pathname === '/') {
    event.respondWith((async () => {
      const cache = await caches.open(shellName);
      try {
        const response = await fetch(request,{cache:'no-store'});
        if (response.ok) {
          const html = await response.clone().text();
          const assets = [...html.matchAll(/["'](\/assets\/[^"']+)["']/g)].map(match => match[1]);
          try {
            const missing = (await Promise.all([...new Set(assets)].map(async name =>
              await cache.match(name,{ignoreVary:true}) ? null : name))).filter(Boolean);
            await cache.addAll(missing);
            await cache.put('/',response.clone());
          } catch {}
        }
        return response;
      } catch {
        return (await cache.match('/',{ignoreVary:true})) || Response.error();
      }
    })());
    return;
  }
  if (!url.pathname.startsWith('/assets/') && !documents.includes(url.pathname)) return;
  event.respondWith((async () => {
    const cache = await caches.open(shellName);
    if (url.pathname.startsWith('/assets/')) {
      const cached = await cache.match(url.pathname,{ignoreVary:true});
      if (cached) return cached;
    }
    try {
      const response = await fetch(request);
      if (response.ok) await cache.put(request,response.clone());
      return response;
    } catch {
      return (await cache.match(url.pathname,{ignoreVary:true})) || Response.error();
    }
  })());
});

self.addEventListener('push',event => {
  let data = {};
  try { data = event.data?.json() ?? {}; } catch {}
  event.waitUntil(self.registration.showNotification(data.title || 'Better Weekly',{
    body:data.body || 'Open Better Weekly to see what’s new.',
    tag:data.tag || 'better-weekly',
    icon:'/app-icon-192.png',
    data:{destination:data.destination || '#inbox'},
  }));
});

self.addEventListener('notificationclick',event => {
  event.notification.close();
  const hash = event.notification.data?.destination;
  const destination = new URL('/' + (/^#[a-z0-9/:-]+$/.test(hash) ? hash : '#inbox'),self.location.origin);
  event.waitUntil((async () => {
    const clients = await self.clients.matchAll({type:'window',includeUncontrolled:true});
    const existing = clients.find(client => new URL(client.url).origin === destination.origin);
    if (existing) {
      await existing.navigate(destination.href);
      await existing.focus();
    } else {
      await self.clients.openWindow(destination.href);
    }
  })());
});
