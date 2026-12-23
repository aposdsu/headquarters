# HQ's data model: Blog

Part of [HQ's data model](../data-model.md).

## 9. Blog

The chapter blog: members' posts, how they're approved and sorted, and what members say about them. Behind the switch `blog`.

```mermaid
erDiagram
    members ||--o{ blog_posts : writes
    stored_files |o--o{ blog_posts : "cover, sharing image"
    blog_posts ||--o{ blog_post_versions : ""
    members ||--o{ blog_post_versions : saved
    blog_posts ||--o{ blog_post_categories : ""
    blog_categories ||--o{ blog_post_categories : ""
    blog_posts ||--o{ blog_likes : ""
    members ||--o{ blog_likes : ""
    blog_posts ||--o{ blog_comments : ""
    blog_comments |o--o{ blog_comments : "replies"
    members ||--o{ blog_comments : writes
    blog_comments ||--o{ blog_comment_likes : ""
    members ||--o{ blog_comment_likes : ""
    blog_posts ||--o{ blog_post_views : ""
    members ||--o{ blog_post_views : ""
```

### Tables

**`blog_posts`**: one row per post, from its first autosave. `author_member_id` (not null), `title`, `slug` (unique among published posts; null follows the title), `cover_file_id` and `cover_description`, `excerpt` (empty uses the first 30 words), `body` (checked rich text), `tags` (text array, up to 8, GIN index), `readers` (members, public), `state` (draft, submitted, scheduled, published), `meta_description` and `sharing_image_file_id` (null follows the excerpt and the cover), `publish_at`, `submitted_at`, `published_at` (set exactly when published), `edited_at`, `featured_at` (one post at a time), `comments_off`, `sent_back_at`/`sent_back_by_member_id`/`sent_back_note` (all or none), `pending_edit` (jsonb: changes to a scheduled or published post that aren't live; asking for another time puts the whole post back to submitted instead) and `pending_submitted_at`, `public_images` (jsonb: each image's id and the name of its public copy), `saved_at`. Delete: hard, with everything below.

**`blog_post_versions`**: the post's fields at each save, and who saved them. Delete: the daily sweep deletes a published post's versions after 90 days.

**`blog_categories`**: `name` (unique in any letter case, up to 24 characters), `sort_order`. The migration adds Recap, Service, Fellowship and Spotlight. Delete: hard; posts lose the category.

**`blog_post_categories`**: a post's one or two categories. Primary key (`post_id`, `category_id`).

**`blog_likes`**, **`blog_comment_likes`**: who likes a post or a comment. Primary key with `member_id`. Unliking deletes the row.

**`blog_comments`**: `text` (up to 2,000 characters), `parent_id` for a reply (one level). Delete: hard, with its replies and likes.

**`blog_post_views`**: which members opened a post, once each. Primary key (`post_id`, `member_id`). Only the author and publishers see the count.

Deleting a member's account deletes their posts that aren't published, and clears changes to a published one that aren't live (its saved versions stay until the daily sweep deletes them). Their published posts and comments stay as "Former member", with the likes and views other people left on them. The member's own likes and views are deleted. The audit log keeps its entries for them.

### Public files

Public posts reach the chapter website as files, never from the database: `docs/adr/0019-public-blog-images.md`. Their `stored_files` kinds are `blog-image` (an upload) and `blog-public` (a public copy, the RSS feed or the post list). Deleting an upload from Stored files takes it out of its post and deletes its public copy.

### Actions

- **posts** (`blog.ts`, feature `blog`): `blog.save-draft`, `blog.submit`, `blog.restore-version`, `blog.delete`, `blog.set-comments` · any-member (their own; publishers too, except submitting); `blog.publish`, `blog.approve`, `blog.send-back`, `blog.unpublish`, `blog.feature` · publish-blog-posts.
- **reading**: `blog.view`, `blog.like`, `blog.like-comment`, `blog.add-comment` · any-member; `blog.delete-comment` · any-member (its writer, the post's author or a publisher).
- **categories**: `blog.add-category`, `blog.rename-category`, `blog.move-category`, `blog.delete-category` · publish-blog-posts.
- Queries are in `server/blog/read.ts` and `feed.ts`. Every one leaves out posts the member can't see.
- Jobs: publishing a scheduled post, and rebuilding the feed and post list after a public post changes. Daily: deleting old versions, and rebuilding both files.
