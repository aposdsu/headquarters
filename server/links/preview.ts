import { readableUrl } from "../../lib/links/address.ts";
import {
  TEXT_MAX,
  choosePreview,
  cleanText,
  noteLink,
  noteMeta,
  type PagePreview,
  type PageTags,
} from "../../lib/links/page.ts";
import { readUrl } from "./reader.ts";

// A pasted link's preview, as a chat app shows it: the page's own share
// preview (its Open Graph or Twitter tags, else its title), or for an X post
// the post itself, from X's public oEmbed. HQ keeps only these few fields,
// never the page.

/** For an X post, the title is its author's name and the description its text. */
export type LinkPreview = PagePreview & {
  /** The link as pasted (without any #fragment). */
  url: string;
  kind: "page" | "x-post";
  author?: { name: string; handle: string };
};

type Env = Record<string, string | undefined>;

type Tag = { name: string; attributes: string; end: number };

/**
 * The page's tags, in order, found in one pass: every character is looked at
 * once, so a page built to make a pattern backtrack can't hold the server.
 * A tag that never closes runs to the end of the page, as in a browser.
 */
function* tags(html: string): Generator<Tag> {
  let at = html.indexOf("<");
  while (at >= 0) {
    const name = /^[a-zA-Z][a-zA-Z0-9]*/.exec(html.slice(at + 1, at + 33))?.[0];
    if (!name) {
      at = html.indexOf("<", at + 1);
      continue;
    }
    let i = at + 1 + name.length;
    let quote = "";
    for (; i < html.length; i++) {
      const c = html[i];
      if (quote) {
        if (c === quote) quote = "";
      } else if (c === '"' || c === "'") quote = c;
      else if (c === ">") break;
    }
    if (i >= html.length) return;
    yield {
      name: name.toLowerCase(),
      attributes: html.slice(at + 1 + name.length, i),
      end: i + 1,
    };
    at = html.indexOf("<", i + 1);
  }
}

const ATTRIBUTE =
  /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;

function attributes(raw: string): Record<string, string> {
  const found: Record<string, string> = {};
  for (const m of raw.matchAll(ATTRIBUTE)) {
    found[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  return found;
}

/** The charset a page declares in its first bytes, for pages that don't say in the header. */
function declaredCharset(bytes: Buffer): string | undefined {
  for (const tag of tags(bytes.subarray(0, 4096).toString("latin1"))) {
    if (tag.name !== "meta") continue;
    const a = attributes(tag.attributes);
    const named = a.charset ?? /charset=([\w-]+)/i.exec(a.content ?? "")?.[1];
    if (named) return named.trim();
  }
  return undefined;
}

function text(bytes: Buffer, charset: string | undefined): string {
  for (const label of [charset, declaredCharset(bytes), "utf-8"]) {
    if (!label) continue;
    try {
      return new TextDecoder(label).decode(bytes);
    } catch {
      // An unknown label: try the next one.
    }
  }
  return bytes.toString("utf8");
}

/** The preview a page's HTML gives, or null when it has no title. */
export function previewFromHtml(
  html: string,
  pageUrl: string,
  linkUrl: string = pageUrl,
): LinkPreview | null {
  const end = html.search(/<\/head\s*>|<body\b/i);
  const head = end > 0 ? html.slice(0, end) : html;

  const found: PageTags = { meta: {} };
  for (const tag of tags(head)) {
    if (tag.name === "meta") {
      const a = attributes(tag.attributes);
      noteMeta(found, (name) => a[name]);
    } else if (tag.name === "link") {
      const a = attributes(tag.attributes);
      noteLink(found, (name) => a[name]);
    } else if (tag.name === "title" && found.title === undefined) {
      // A title is text up to its closing tag; one search, from here on.
      const close = /<\/title\s*>/gi;
      close.lastIndex = tag.end;
      const end = close.exec(head);
      found.title = end ? head.slice(tag.end, end.index) : "";
    }
  }

  const chosen = choosePreview(found, pageUrl);
  return chosen && { url: linkUrl, kind: "page", ...chosen };
}

const X_HOSTS = new Set([
  "x.com",
  "www.x.com",
  "mobile.x.com",
  "twitter.com",
  "www.twitter.com",
  "mobile.twitter.com",
]);

/** Whether the link is an X (Twitter) post. */
export function isXPost(url: URL): boolean {
  return (
    X_HOSTS.has(url.hostname.toLowerCase()) &&
    /^\/[A-Za-z0-9_]{1,15}\/status(?:es)?\/\d+\/?$/.test(url.pathname)
  );
}

/** X's public oEmbed, or the fake one end-to-end tests answer from. */
function oEmbedUrl(link: string, env: Env): string {
  const base =
    env.APP_TEST_PAGES === "1" && env.LINK_TEST_ADDRESS
      ? "http://publish.x.test/oembed"
      : "https://publish.twitter.com/oembed";
  const query = new URLSearchParams({
    url: link,
    omit_script: "1",
    dnt: "true",
  });
  return `${base}?${query}`;
}

async function readXPost(link: string, env: Env): Promise<LinkPreview | null> {
  const read = await readUrl(oEmbedUrl(link, env), {
    want: "json",
    maxBytes: 64 * 1024,
    env,
  });
  if (!read.ok) return null;
  let answer: unknown;
  try {
    answer = JSON.parse(read.body.toString("utf8"));
  } catch {
    return null;
  }
  const { author_name, author_url, html } = (answer ?? {}) as Record<
    string,
    unknown
  >;
  if (typeof author_name !== "string" || typeof html !== "string") return null;
  const name = cleanText(author_name, TEXT_MAX.site);
  const handle =
    typeof author_url === "string"
      ? /\/([A-Za-z0-9_]{1,15})\/?$/.exec(author_url)?.[1]
      : undefined;
  const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(html)?.[1];
  const post = cleanText(
    paragraph?.replace(/<br\s*\/?>/gi, " "),
    TEXT_MAX.description,
  );
  if (!name || !handle || !post) return null;
  return {
    url: link,
    kind: "x-post",
    site: "X",
    title: name,
    description: post,
    imageUrl: null,
    iconUrl: null,
    imageWidth: null,
    imageHeight: null,
    video: false,
    author: { name, handle },
  };
}

/**
 * Reads a link's preview through the safe reader. Null when it can't be read
 * or has nothing to show; never throws.
 */
export async function readLinkPreview(
  raw: string,
  env: Env = process.env,
): Promise<LinkPreview | null> {
  const url = readableUrl(raw);
  if (!url) return null;
  const link = url.href;
  if (isXPost(url)) {
    const post = await readXPost(link, env);
    if (post) return post;
  }
  const read = await readUrl(link, { want: "html", env });
  if (!read.ok) return null;
  return previewFromHtml(text(read.body, read.charset), read.url, link);
}
