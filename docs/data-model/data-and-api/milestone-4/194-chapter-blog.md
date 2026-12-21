# HQ's data model: Data and API: #194 Chapter blog (switch `blog`)

Part of [HQ's data model](../../../data-model.md).

#### #194 Chapter blog (switch `blog`)

Moved from Spring to milestone 4 on 2026-12-21 (client decision). The launch schema doesn't have these tables yet, so this ticket adds them in its own migration. Tables: `blog_posts` (author, title, slug unique, cover file and description, excerpt, body, who can read, state draft/submitted/scheduled/published, `publish_at`, `published_at`, `edited_at`, `featured_at`, meta description, sharing image, comments off, a pending edit's fields), `blog_post_versions` (kept 90 days after publishing), `blog_categories` (name unique, order), `blog_post_categories`, `blog_tags` on the post as a text array with a GIN index, `blog_likes` and `blog_comment_likes`, `blog_comments` (one level of replies), `blog_post_views`. Actions under `blog.*`; permission publish-blog-posts (exists).

Public posts, as `docs/adr/0019-public-blog-images.md` decides: publishing a public post copies its cover and images to `blog-public/media/<random name>` in the same private bucket, each a `stored_files` row of kind `blog-public` belonging to the post. An outbox job rebuilds `blog-public/feed.xml` and `blog-public/posts.json`, each with its own `stored_files` row of kind `blog-public` belonging to no post. HQ serves all three at `/blog-public/...`, outside the proxy and the sign-in redirect, and never reads the database or the `blog` switch there. Unpublishing, making a post members only, deleting it or deleting one of its images deletes the matching copies in the same action.
