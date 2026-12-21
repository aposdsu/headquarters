// The chapter blog's rules that the editor and the server share. Nothing here
// reads the database, so the browser can import it.

export const TITLE_MAX = 200;
export const COVER_DESCRIPTION_MAX = 200;
export const BODY_MAX = 200_000;
export const EXCERPT_MAX = 500;
const EXCERPT_WORDS = 30;
export const META_DESCRIPTION_MAX = 160;
export const CATEGORIES_MAX = 2;
export const CATEGORY_NAME_MAX = 24;
export const TAGS_MAX = 8;
export const TAG_MAX = 24;
export const SLUG_MAX = 100;
export const COMMENT_MAX = 2000;
export const NOTE_MAX = 1000;
const WORDS_A_MINUTE = 230;
/** The feed's batch, and an author page's. */
export const POSTS_PER_BATCH = 20;
/** The cover is saved at this size. */
export const COVER = { width: 1600, height: 900 } as const;

export const READERS = ["members", "public"] as const;
export type Readers = (typeof READERS)[number];

const POST_STATES = [
  "draft",
  "submitted",
  "scheduled",
  "published",
] as const;
export type PostState = (typeof POST_STATES)[number];

export const SORTS = ["newest", "oldest", "most-read"] as const;
export type Sort = (typeof SORTS)[number];

/** Everything the editor edits: a draft, a version or a pending edit. */
export type BlogFields = {
  title: string;
  coverFileId: string | null;
  coverDescription: string;
  categoryIds: string[];
  tags: string[];
  body: string;
  /** Empty uses the post's first words. */
  excerpt: string;
  readers: Readers;
  /** Null follows the title. */
  slug: string | null;
  /** Null follows the excerpt. */
  metaDescription: string | null;
  /** Null follows the cover. */
  sharingImageFileId: string | null;
};

const ENTITIES: Record<string, string> = {
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
  "&nbsp;": " ",
  "&amp;": "&",
};

/** A sanitised post's words as plain text, without its tags. */
export function plainText(html: string): string {
  return html
    .replace(/<\/?(strong|em|u|a)\b[^>]*>/g, "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(lt|gt|quot|#39|nbsp|amp);/g, (e) => ENTITIES[e]!)
    .replace(/\s+/g, " ")
    .trim();
}

const wordsOf = (text: string) => text.split(/\s+/).filter(Boolean);

/** Whole minutes to read it, at least 1. */
export function readMinutes(html: string): number {
  return Math.max(
    1,
    Math.ceil(wordsOf(plainText(html)).length / WORDS_A_MINUTE),
  );
}

/** The excerpt as written, or the post's first 30 words. */
export function excerptOf(post: { excerpt: string; body: string }): string {
  const own = post.excerpt.trim();
  if (own) return own;
  const words = wordsOf(plainText(post.body));
  const first = words.slice(0, EXCERPT_WORDS).join(" ");
  return words.length > EXCERPT_WORDS ? `${first.replace(/[.,;:]+$/, "")}…` : first;
}

/** The description for search and sharing: its own, or the excerpt cut to fit. */
export function metaDescriptionOf(post: {
  metaDescription: string | null;
  excerpt: string;
  body: string;
}): string {
  return (
    post.metaDescription?.trim() ||
    excerptOf(post).slice(0, META_DESCRIPTION_MAX).trim()
  );
}

/** A post's address from its title: lower case letters, numbers and dashes. */
export function slugFrom(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, SLUG_MAX)
    .replace(/^-+|-+$/g, "");
}

export const SLUG = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** A tag as it's kept: lower case, single spaces, no leading "#". */
export const cleanTag = (tag: string) =>
  tag.trim().replace(/^#+/, "").replace(/\s+/g, " ").trim().toLowerCase();
