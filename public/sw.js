// Runs in the background so notifications arrive when the game is closed.
self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()))

self.addEventListener('push', (e) => {
  let message = {}
  try { message = e.data.json() } catch { /* show the default below */ }
  e.waitUntil(self.registration.showNotification(message.title || 'Rival Suns', {
    body: message.body || '',
    icon: '/icons/192.png',
    badge: '/icons/badge.png',
  }))
})

self.addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil(self.clients.matchAll({ type: 'window' }).then((open) => open[0] ? open[0].focus() : self.clients.openWindow('/')))
})
