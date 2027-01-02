const CACHE_NAME = 'ardiga-shell-v10';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './icon.svg'];
const OPTIONAL_ASSETS = ['./icon-192.png', './icon-512.png'];

const SHARE_CACHE = 'ardiga-share-tmp-v1';
const MAX_SHARE_FILE_BYTES = 5 * 1024 * 1024;

function shareMetaUrl() {
  return new URL('./__ardiga_share__/meta', self.registration.scope).href;
}

function shareFileUrl(index) {
  return new URL('./__ardiga_share__/file-' + index, self.registration.scope).href;
}

async function clearShareCache() {
  try {
    await caches.delete(SHARE_CACHE);
  } catch (e) {}
}

async function writeShareMeta(meta) {
  const cache = await caches.open(SHARE_CACHE);
  await cache.put(
    shareMetaUrl(),
    new Response(JSON.stringify(meta), {
      headers: { 'Content-Type': 'application/json' }
    })
  );
}

async function handleShareTarget(req) {
  await clearShareCache();

  try {
    const formData = await req.formData();
    const fieldSummary = [];
    const collected = [];

    for (const [key, val] of formData.entries()) {
      const isFile = Boolean(val && typeof val !== 'string' && typeof val.size === 'number');
      fieldSummary.push(`${key}:${isFile ? 'file(' + val.size + ')' : 'text'}`);
      if (isFile) collected.push(val);
    }

    if (!collected.length) {
      await writeShareMeta({
        ts: Date.now(),
        status: 'empty',
        message: 'Tidak ada data file yang diterima. Field: ' + (fieldSummary.join(', ') || 'kosong'),
        files: []
      });
    } else {
      const cache = await caches.open(SHARE_CACHE);
      const filesMeta = [];

      for (let i = 0; i < collected.length; i++) {
        const f = collected[i];
        const name = f.name || ('arsip-' + Date.now() + '-' + i);
        const type = f.type || 'application/octet-stream';
        const size = Number(f.size || 0);
        const tooLarge = size > MAX_SHARE_FILE_BYTES;
        const isEmpty = size <= 0;

        if (!tooLarge && !isEmpty) {
          const bytes = f.arrayBuffer
            ? await f.arrayBuffer()
            : await new Response(f).arrayBuffer();
          await cache.put(
            shareFileUrl(i),
            new Response(bytes, {
              headers: { 'Content-Type': type }
            })
          );
        }

        filesMeta.push({
          key: shareFileUrl(i),
          name,
          type,
          size,
          tooLarge,
          isEmpty
        });
      }

      await writeShareMeta({
        ts: Date.now(),
        status: 'ok',
        message: '',
        files: filesMeta
      });
    }
  } catch (err) {
    try {
      await writeShareMeta({
        ts: Date.now(),
        status: 'error',
        message: (err && err.message) ? err.message : String(err),
        files: []
      });
    } catch (e2) {}
  }

  const redirectUrl = new URL('./?shared=1&st=' + Date.now(), self.registration.scope).href;
  return Response.redirect(redirectUrl, 303);
}

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async cache => {
      await cache.addAll(CORE_ASSETS);
      await Promise.all(
        OPTIONAL_ASSETS.map(url => cache.add(url).catch(() => {}))
      );
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== CACHE_NAME && k !== SHARE_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);

  if (
    req.method === 'POST' &&
    url.origin === self.location.origin &&
    /\/share-target\/?$/.test(url.pathname)
  ) {
    event.respondWith(handleShareTarget(req));
    return;
  }

  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;

  // Jangan simpan ?shared=1 ke cache shell agar tidak menampilkan respons lama
  if (url.searchParams.get('shared') === '1') {
    event.respondWith(
      fetch(req).catch(() => caches.match('./index.html'))
    );
    return;
  }

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(cached => cached || caches.match('./index.html')))
  );
});
