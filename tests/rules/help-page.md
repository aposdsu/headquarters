# Help page

- Help page: `/help` is a reading page like `/about`, checked static the same way (the build's prerender manifest and the cache headers), and opens inside the app shell when signed in, so its tests (`acceptance/help-page.spec.ts`) check its headings, anchors and links but never a sentence of its text, which the chapter approves.
