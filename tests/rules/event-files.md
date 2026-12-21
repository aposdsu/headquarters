# Event files

- Event files: the tests (`acceptance/event-files.*`) add links by reading the fake web (`link-test-pages.ts`, as link reading does) and uploads by the browser sending to the fake R2, each test with its own organiser and event; a test that needs a link to fail uses `/status/401`, `/status/404`, `/status/500` or `/to-google` on `news.test`, never a real site, and never seeds an upload without confirming it, so the fake R2 and `stored_files` agree.
