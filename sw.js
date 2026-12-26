const CACHE_NAME = 'one-ball-shell-v44';
const SHELL_FILES = [
  '/offline.html',
  '/style.css',
  '/studio-theme.css',
  '/reward-goals.css',
  '/reward-goals-logic.js',
  '/reward-goals-art.js',
  '/reward-goals.js',
  '/assets/rewards/lava-cake-v1.png',
  '/assets/rewards/digital-clock-v1.png',
  '/assets/rewards/pink-racerback-v1.png',
  '/assets/rewards/pink-pearl-nails-v1.png',
  '/cp-discovery.css',
  '/studio-charts.js',
  '/winter-arc-logic.js',
  '/board-slots.js',
  '/goal-calendar-logic.js',
  '/day-plan-logic.js',
  '/day-plan.js',
  '/notes-logic.js',
  '/cp-notebook.js',
  '/cp-learning.js',
  '/cp-sync-logic.js',
  '/cp-progress-sync.js',
  '/progress-logic.js',
  '/progress-rewards.js',
  '/progress-floating.js',
  '/progress.js',
  '/laptop-logic.js',
  '/laptop.js',
  '/focus-sound.js',
  '/daily-growth-logic.js',
  '/daily-growth.js',
  '/habits-logic.js',
  '/habits.js',
  '/widget-collections.js',
  '/app.js',
  '/assets/app-icon-192.png',
  '/assets/app-icon-512.png'
];

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(SHELL_FILES)));
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith('/api/')) return;
  if (url.pathname === '/sw.js' || url.pathname === '/cp-notes.json' || url.pathname.endsWith('.webmanifest')) return;

  if (request.mode === 'navigate') {
    event.respondWith(
      fetch(request).catch(() => caches.match('/offline.html'))
    );
    return;
  }

  event.respondWith(
    fetch(request).then(response => {
      if (!response || !response.ok || response.type !== 'basic') return response;
      const copy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(request, copy));
      return response;
    }).catch(() => caches.match(request))
  );
});
