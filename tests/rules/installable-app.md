# Installable app

- Installable app: the tests (`acceptance/installable-app.spec.ts`) find icons through the manifest and the page's `<link>` tags, never by file name. The service worker must be a plain script with no `setInterval`, `setTimeout` or periodic sync, because a browser calling HQ on a timer keeps the database awake, so don't generate it with a library that adds timers. The signed-in manifest test skips without `DATABASE_URL`.
