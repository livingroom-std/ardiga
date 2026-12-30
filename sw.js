const CACHE_NAME = 'ardiga-shell-v7';
const CORE_ASSETS = ['./', './index.html', './manifest.json', './icon.svg'];
const OPTIONAL_ASSETS = ['./icon-192.png', './icon-512.png'];

const SHARE_DB_NAME = 'ardiga_share_db';
const SHARE_STORE = 'pending_files';

function openShareDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(SHARE_DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(SHARE_STORE)) {
        db.createObjectStore(SHARE_STORE, { autoIncrement: true });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function saveSharedFiles(items) {
  const db = await openShareDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(SHARE_STORE, 'readwrite');
    const store = tx.objectStore(SHARE_STORE);
    store.clear();
    items.forEach(item => store.add(item));
    tx.oncomplete = () => {
      db.close();
      resolve();
    };
    tx.onerror = () => {
      db.close();
      reject(tx.error);
    };
    tx.onabort = () => {
      db.close();
      reject(tx.error || new Error('Transaksi IndexedDB dibatalkan'));
    };
  });
}

async function handleShareTarget(req) {
  try {
    const formData = await req.formData();
    const rawFiles = formData
      .getAll('files')
      .filter(item => item && typeof item !== 'string' && item.size > 0);

    if (rawFiles.length > 0) {
      const serialized = await Promise.all(
        rawFiles.map(async f => ({
          name: f.name || ('arsip-' + Date.now()),
          type: f.type || 'application/octet-stream',
          size: f.size,
          buffer: await f.arrayBuffer()
        }))
      );
      await saveSharedFiles(serialized);
    }
  } catch (e) {
    // Tetap lanjut redirect agar aplikasi tidak macet
  }

  const redirectUrl = new URL('./?shared=1', self.registration.scope).href;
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
      Promise.all(keys.filter(k => k !== CACHE_NAME).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const req = event.request;
  const url = new URL(req.url);

  // Tangkap file kiriman dari menu Share Android (Web Share Target)
  if (
    req.method === 'POST' &&
    url.origin === self.location.origin &&
    url.pathname.endsWith('/share-target')
  ) {
    event.respondWith(handleShareTarget(req));
    return;
  }

  if (req.method !== 'GET') return;

  // Jangan intercept request API Google Apps Script / domain lain
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, clone));
        }
        return res;
      })
      .catch(() => caches.match(req).then(cached => cached || caches.match('./index.html')))
  );
});
