// The blog's public files: what the chapter's website and RSS readers load
// without signing in. Nothing here reads the database, so the routes that
// serve them never wake it.

export const PUBLIC_FOLDER = "blog-public";
export const FEED_KEY = `${PUBLIC_FOLDER}/feed.xml`;
export const POST_LIST_KEY = `${PUBLIC_FOLDER}/posts.json`;

/** Each image type HQ copies, with its public name's extension. */
const EXTENSIONS: Readonly<Record<string, string>> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/avif": "avif",
};

// Only names HQ made: random characters and an image's extension, nothing
// that could reach another folder.
const NAME = /^[A-Za-z0-9_-]{22,64}\.(jpg|png|webp|gif|avif)$/;

export const publicImageKey = (name: string) =>
  `${PUBLIC_FOLDER}/media/${name}`;

export const publicImagePath = (name: string) => `/${publicImageKey(name)}`;

export const extensionFor = (contentType: string): string | undefined =>
  EXTENSIONS[contentType];

/** A public image's content type, or null when HQ never made that name. */
export function publicImageType(name: string): string | null {
  const extension = NAME.exec(name)?.[1];
  if (!extension) return null;
  return Object.keys(EXTENSIONS).find((t) => EXTENSIONS[t] === extension)!;
}

const escapeXml = (s: string) =>
  s
    // Characters XML 1.0 can't hold, even escaped.
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** A public post as the post list holds it. */
export type PublicPost = {
  id: string;
  title: string;
  slug: string;
  link: string;
  excerpt: string;
  body: string;
  coverImage: string | null;
  coverAlt: string;
  categories: string[];
  tags: string[];
  author: string;
  date: string;
  editedDate: string | null;
  /** In minutes. */
  readTime: number;
  metaDescription: string;
  socialImage: string | null;
};

export type FeedChannel = { title: string; link: string; self: string };

/** The RSS 2.0 feed, valid with no posts too. */
export function buildFeed(
  channel: FeedChannel,
  posts: readonly PublicPost[],
): string {
  const items = posts.map((p) =>
    [
      "<item>",
      `<title>${escapeXml(p.title)}</title>`,
      `<link>${escapeXml(p.link)}</link>`,
      `<guid isPermaLink="false">${p.id}</guid>`,
      `<pubDate>${new Date(p.date).toUTCString()}</pubDate>`,
      `<dc:creator>${escapeXml(p.author)}</dc:creator>`,
      ...[...p.categories, ...p.tags].map(
        (c) => `<category>${escapeXml(c)}</category>`,
      ),
      `<description>${escapeXml(p.excerpt)}</description>`,
      `<content:encoded>${escapeXml(coverHtml(p) + p.body)}</content:encoded>`,
      "</item>",
    ].join("\n"),
  );
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<rss version="2.0" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:atom="http://www.w3.org/2005/Atom">',
    "<channel>",
    `<title>${escapeXml(channel.title)}</title>`,
    `<link>${escapeXml(channel.link)}</link>`,
    `<description>${escapeXml(channel.title)}</description>`,
    `<atom:link href="${escapeXml(channel.self)}" rel="self" type="application/rss+xml"/>`,
    ...items,
    "</channel>",
    "</rss>",
    "",
  ].join("\n");
}

const coverHtml = ({ coverImage, coverAlt }: PublicPost) =>
  coverImage
    ? `<p><img src="${escapeXml(coverImage)}" alt="${escapeXml(coverAlt)}"></p>`
    : "";
