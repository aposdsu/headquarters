// HQ's service worker (#52). It does one thing: when a page can't load for
// lack of a connection, it shows HQ's offline page instead of the browser's
// error. It never calls HQ on its own (docs/adr/0004): it fetches only when
// installed and when the browser asks it for a page.

// Each deploy registers sw.js?v=<deploy>, which installs a fresh copy of the
// offline page under its own cache.
const CACHE = `offline-${new URL(location.href).searchParams.get("v")}`;
const OFFLINE = "/offline";

self.addEventListener("install", (event) => {
  // Saves skip this worker where the browser allows it: one sent as its page
  // closes is lost when it has to pass through here first.
  event.addRoutes?.({
    condition: { requestMethod: "POST", requestMode: "cors" },
    source: "network",
  });
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      const page = await fetch(OFFLINE, { cache: "reload" });
      if (!page.ok) throw new Error(`${OFFLINE} answered ${page.status}`);
      // The page's own styles and scripts, so it looks right offline.
      const html = await page.clone().text();
      const files = new Set(html.match(/\/_next\/static\/[^"'\s\\)]+/g));
      await cache.put(OFFLINE, page);
      // One missing file shouldn't stop the offline page from working.
      await Promise.allSettled([...files].map((file) => cache.add(file)));
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name !== CACHE) await caches.delete(name);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const { pathname } = new URL(request.url);
  // The design file asks for its password in the browser's own prompt,
  // which a page answered through a service worker may not show.
  if (pathname === "/design" || pathname.startsWith("/design/")) return;
  if (request.mode === "navigate") {
    // Only a failed connection shows the offline page; HQ's own answers,
    // errors included, pass through as they are.
    event.respondWith(
      fetch(request).catch(async () => {
        const page = await caches.match(OFFLINE, { cacheName: CACHE });
        if (page) return page;
        throw new TypeError("Offline, and the offline page isn't saved.");
      }),
    );
  } else if (pathname.startsWith("/_next/static/")) {
    // Built files never change at the same address, so a saved one is safe.
    event.respondWith(
      caches.match(request).then((saved) => saved ?? fetch(request)),
    );
  }
});
