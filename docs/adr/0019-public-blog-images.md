# Public blog posts' images and files

- **Status:** Accepted
- **Decided by:** tech lead
- **Date:** 2026-12-21

## In plain English

A public blog post's cover and images have to load on the chapter's website and in RSS readers, for people who aren't signed in. HQ's file storage stays private. When a post is published as public, HQ makes a public copy of each of its images, and HQ itself serves those copies at its own address (`/blog-public/`), from Vercel's cache. Members-only posts and everything else in HQ stay private, as they are today. Unpublishing a post, making it members only, or deleting it removes its public copies. No visit to a public image, the RSS feed or the list of posts ever touches the database, and nothing needs a new account, domain or setting.

## Context

- Files live in one private Cloudflare R2 bucket. Members open them through signed links that last one hour (`docs/adr/0002-stack.md`). A one-hour link can't go in an RSS feed or on the chapter's website.
- Every R2 object is added and deleted through the `stored_files` table, never by hand (`docs/adr/0002-stack.md`).
- Public pages never wake the database (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`, rule 5). The RSS feed and the JSON list of public posts are static files that HQ rebuilds when a post changes, while the member doing it already has the database awake.
- Images are made small in the browser before upload: at most 2,048 pixels and 2 MB, usually under 1 MB.
- The client moved the blog to milestone 4 on 2026-12-21, so this has to work before launch without waiting on anyone.

## Decision

1. **Public copies, made at publish.** When a post becomes public (published as public, or a published post switched to public), HQ copies its cover and every image in its body to `blog-public/media/<name>` in the same private bucket. `<name>` is 22 or more random URL-safe characters and the image's extension (`jpg`, `png`, `webp`, `gif` or `avif`). Each copy is a `stored_files` row of kind `blog-public` that belongs to the post. The post's public fields in the post list and the RSS feed point at the copies. The originals stay where they are, private.
2. **The feed and the post list are stored files too.** An outbox job rebuilds `blog-public/feed.xml` and `blog-public/posts.json` whenever a public post changes, while the member doing it already has the database awake. Both files always exist, even with nothing public (an empty feed, and `[]`), so their keys never change. Each has one `stored_files` row of kind `blog-public` that belongs to the blog itself (`belongs_to_type` `blog`, `belongs_to_id` `feed` or `post-list`), written the first time the job runs and never deleted: each rebuild overwrites the object in place and updates the row's `size`. So every object HQ writes to R2 still goes through `stored_files`, as `docs/adr/0002-stack.md` requires.
3. **HQ serves them at `/blog-public/`, outside the proxy.** Three route handlers: `/blog-public/media/[name]`, `/blog-public/feed.xml` and `/blog-public/posts.json`. The address is not under `/blog`, the members' Blog page, so it isn't a signed-in page, and the proxy's matcher leaves `/blog-public/` out, so the proxy never runs for it: no sign-in redirect and no read of the `blog` switch. Each handler reads the object from R2 with HQ's own credentials and never queries the database. The `blog` switch hides HQ's own blog pages only. Public copies exist only while their post is published and public, so taking a post down is how it leaves the website.
4. **Only names HQ made can be served.** The media handler accepts a `name` only if it matches the pattern in rule 1 in full, so `..`, slashes, encoded slashes and any other character are a 404 before R2 is called. The handler builds the R2 key itself as `blog-public/media/` plus that name. A name that matches but has no object is a 404 too. Nothing outside `blog-public/` can be reached through these routes.
5. **Caching.** Images get `Cache-Control: public, max-age=86400, s-maxage=86400`. The feed and the post list get `public, s-maxage=300, stale-while-revalidate=86400`, so a change shows within about five minutes, and `Access-Control-Allow-Origin: *` so the chapter's website can fetch the post list from the browser. They hold only what is already public, so any origin may read them. Because these routes skip the proxy, which adds HQ's security headers, each handler sets its own: `Content-Type` from the file's extension (never from what R2 stored) and `X-Content-Type-Options: nosniff`. Vercel's cache answers repeat visits in each region, so R2 sees about one read per image per region per day.
6. **Taking a post down removes its copies.** Unpublishing a post, making it members only, deleting it, or deleting an image from it deletes the matching `blog-public` rows and objects in the same action that rebuilds the feed and the list. A copy already in Vercel's cache can still load for up to a day. It was public until then, so that's accepted.
7. **A changed image is a new copy.** Replacing a post's cover or an image makes a new name, so nobody is shown an old copy from the cache under a new post.

## Options considered

- **A second, public R2 bucket on a custom domain.** Cloudflare serves it free with no bandwidth charge, but a custom domain needs the chapter's DNS on Cloudflare, and the free `r2.dev` address is rate-limited and meant for development. It needs the client's DNS work before launch. HQ can move the copies there later without changing what posts store, because only the route's address would change.
- **Making the existing bucket public.** It would expose every member's files. Rejected.
- **Long-lived signed links.** R2 signed links last at most 7 days, and a feed needs addresses that keep working. Rejected.
- **Serving originals through the route with a database check.** Each image view would wake the database, against rule 5. Rejected.

## Consequences

- Each public view not answered by Vercel's cache is one function call, and every view is one CDN request. Vercel Hobby allows 1M of each a month, and 100 GB of data transfer. A chapter blog's images, made small before upload, use a small part of each.
- Each public post stores its images twice. Images are small, and the free R2 tier allows 10 GB.
- The blog ticket adds the `blog-public` storage kind, the three routes, the proxy matcher's exception, the copy and delete steps, and tests that:
  - a signed-out request to each route gets the file, with no redirect, no database query and no read of the `blog` switch;
  - a name with `..`, `/`, `%2F`, `%2E` or any other character outside the pattern is a 404, and no members-only file can be reached;
  - unpublishing a post, making it members only or deleting it removes its copies and their rows.
