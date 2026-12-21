# HQ's data model: Data and API: #194 Chapter blog (Spring, no milestone)

Part of [HQ's data model](../../../data-model.md).

#### #194 Chapter blog (Spring, no milestone)

Designed now so the launch schema leaves room for it, built in Spring and not in this build plan's schema pull requests. Tables, when it's built: `blog_posts` (author, title, slug unique, cover file and description, excerpt, body, who can read, state draft/submitted/scheduled/published, `publish_at`, `published_at`, `edited_at`, `featured_at`, meta description, sharing image, comments off, a pending edit's fields), `blog_post_versions` (kept 90 days after publishing), `blog_categories` (name unique, order), `blog_post_categories`, `blog_tags` on the post as a text array with a GIN index, `blog_likes` and `blog_comment_likes`, `blog_comments` (one level of replies), `blog_post_views`. Actions under `blog.*`; permission publish-blog-posts (exists); the RSS and JSON files rebuilt to public R2 by an outbox job.
