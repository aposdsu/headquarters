# Public blog posts' images and files

- **Status:** Accepted
- **Decided by:** tech lead
- **Date:** 2026-12-21

## In plain English

A public blog post's cover and images have to load on the chapter's website and in RSS readers, for people who aren't signed in. HQ's file storage stays private. When a post is published as public, HQ makes a public copy of each of its images, and HQ itself serves those copies at its own address, from Vercel's cache. Members-only posts and everything else in HQ stay private, as they are today. Unpublishing a post, making it members only, or deleting it removes its public copies. No visit to a public image, the RSS feed or the list of posts ever touches the database, and nothing needs a new account, domain or setting.

## Context

- Files live in one private Cloudflare R2 bucket. Members open them through signed links that last one hour (`docs/adr/0002-stack.md`). A one-hour link can't go in an RSS feed or on the chapter's website.
- Every R2 object is added and deleted through the `stored_files` table, never by hand (`docs/adr/0002-stack.md`).
- Public pages never wake the database (`docs/adr/0004-keeping-the-database-inside-its-free-hours.md`, rule 5). The RSS feed and the JSON list of public posts are static files that HQ rebuilds when a post changes, while the member doing it already has the database awake.
- Images are made small in the browser before upload: at most 2,048 pixels and 2 MB, usually under 1 MB.
- The client moved the blog to milestone 4 on 2026-12-21, so this has to work before launch without waiting on anyone.

## Decision

1. **Public copies, made at publish.** When a post becomes public (published as public, or a published post switched to public), HQ copies its cover and every image in its body to a new R2 key under `blog-public/`, with a random part nobody can guess. Each copy is a `stored_files` row of kind `blog-public` that belongs to the post. The post's public fields in the JSON list and the RSS feed point at the copies. The originals stay where they are, private.
2. **HQ serves them.** A route serves only keys under `blog-public/`: `/blog/media/<key>`. It reads the object from R2 with HQ's own credentials and returns it with a long public cache lifetime (`Cache-Control: public, max-age=86400, s-maxage=86400`). Vercel's cache answers repeat visits, so R2 sees about one read per image per day. The route never queries the database: the key alone says what to serve, and an unknown or deleted key is a 404. A key outside `blog-public/` is a 404 too, so no members-only file can be reached through it.
3. **The feed and the list live there too.** `blog-public/feed.xml` and `blog-public/posts.json` are written to R2 on every rebuild. HQ serves them at `/blog/feed.xml` and `/blog/posts.json` the same way, with a short cache (`s-maxage=300, stale-while-revalidate=86400`), so a change shows within about five minutes.
4. **Taking a post down removes its copies.** Unpublishing a post, making it members only, deleting it, or deleting an image from it deletes the matching `blog-public` rows and objects in the same action that rebuilds the feed and the list. A copy already in Vercel's cache can still load for up to a day. It was public until then, so that's accepted.
5. **A changed image is a new copy.** Replacing a post's cover or an image makes a new key, so nobody is shown an old copy from the cache under a new post.

## Options considered

- **A second, public R2 bucket on a custom domain.** Cloudflare serves it free with no bandwidth charge, but a custom domain needs the chapter's DNS on Cloudflare, and the free `r2.dev` address is rate-limited and meant for development. It needs the client's DNS work before launch. HQ can move the copies there later without changing what posts store, because only the route's address would change.
- **Making the existing bucket public.** It would expose every member's files. Rejected.
- **Long-lived signed links.** R2 signed links last at most 7 days, and a feed needs addresses that keep working. Rejected.
- **Serving originals through the route with a database check.** Each image view would wake the database, against rule 5. Rejected.

## Consequences

- Public images count against Vercel Hobby's data transfer allowance (100 GB a month). A chapter blog's images, made small before upload, use a small part of it.
- Each public post stores its images twice. Images are small, and the free R2 tier allows 10 GB.
- The blog ticket adds the `blog-public` storage kind, the route, the copy and delete steps, and tests that a members-only image can't be reached and that the route never queries the database.
