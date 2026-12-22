# HQ's data model: Data and API: #194 Chapter blog (switch `blog`)

Part of [HQ's data model](../../../data-model.md).

#### #194 Chapter blog (switch `blog`)

Moved from Spring to milestone 4 on 2026-12-21 (client decision). The launch schema doesn't have these tables yet, so this ticket adds them in its own migration. The tables, actions and jobs are in [Blog](../../blog.md). Tags are a text array on the post, not a table. Permission publish-blog-posts (exists); the migration also gives it to an existing chapter's "Executive board" role.

Pages: `/blog` (its tabs are `?tab=drafts` and `?tab=waiting`), `/blog/new`, `/blog/[id]`, `/blog/[id]/edit`, `/blog/authors/[id]` and `/settings/chapter/blog`. Routes: `GET /api/blog/posts` (the feed's next posts), `POST /api/blog/draft` (autosave, which still arrives while the page closes) and the public `/blog-public/feed.xml`, `/blog-public/posts.json` and `/blog-public/media/[name]`.

Public posts, as `docs/adr/0019-public-blog-images.md` decides: publishing a public post copies its cover and images to `blog-public/media/<random name>` in the same private bucket, each a `stored_files` row of kind `blog-public` belonging to the post. An outbox job rebuilds `blog-public/feed.xml` and `blog-public/posts.json`, which always exist (empty when nothing is public), each with one `stored_files` row of kind `blog-public` belonging to `blog` (`feed`, `post-list`), never deleted: a rebuild overwrites the object and updates `size`. HQ serves all three at `/blog-public/...`, outside the proxy and the sign-in redirect, and never reads the database or the `blog` switch there; each response sets its own `Content-Type` from the extension and `X-Content-Type-Options: nosniff`. Unpublishing, making a post members only, deleting it or deleting one of its images deletes the matching copies in the same action.
