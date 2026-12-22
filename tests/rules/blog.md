# Blog

- Blog: every test makes its own writer and publisher and puts a tag of its own in every title (`acceptance/blog-helpers.ts`), then searches that tag before reading the feed, because the feed is one for the whole chapter. Featuring, categories and the chapter website's files are chapter-wide, so they're in `blog.alone.spec.ts`.
- Blog's public files: the feed and the post list are written by queued work, so a test runs the queue before reading them; copies of a public post's images are made by the publishing action itself. Signed-out routes are tested with `getDb` made to throw (`acceptance/blog-public.test.ts`), so a database query there can't come back unnoticed.
