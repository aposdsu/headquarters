# Link cards

- Pages are never read from a real site: the service's tests fake the web at `fetch`, the test-only page's stand-in knows its own made-up pages, and live tests use hosts ending in `.test`, because a test that depends on someone else's page fails when they change it.
- A test that needs a card's picture goes with the service's picture tests, because only it needs the service's file storage.
- Each kind of address that's never read is tried as the link, as where a page sends the reader on to and as a page's picture, because each is a separate way in.
- On the test-only page, a `receive` whose words hold a page the stand-in knows arrives with its card, so a test can see someone else's.
- A card is one link holding its picture, title and site, and the x above the box is "Remove preview, keep the link", so a test and a screen reader can find both.
