import { readUrl, readableUrl } from "./reader.ts";

// A pasted link's preview, as a chat app shows it: the page's own share
// preview (its Open Graph or Twitter tags, else its title), or for an X post
// the post itself, from X's public oEmbed. HQ keeps only these few fields,
// never the page.

export type LinkPreview = {
  /** The link as pasted (without any #fragment). */
  url: string;
  kind: "page" | "x-post";
  /** The site's name: the one the page gives, else its address without "www.". */
  site: string;
  /** The page's title; for an X post, its author's name. */
  title: string;
  /** Up to a few sentences; for an X post, the post's text. */
  description: string | null;
  imageUrl: string | null;
  iconUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  /** The page is a video, so its image gets a play mark. */
  video: boolean;
  author?: { name: string; handle: string };
};

type Env = Record<string, string | undefined>;

const MAX = { title: 300, description: 500, site: 100, url: 2048 };

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  lsquo: "‘",
  rsquo: "’",
  ldquo: "“",
  rdquo: "”",
  middot: "·",
  bull: "•",
  copy: "©",
  reg: "®",
  trade: "™",
};

function decode(s: string): string {
  return s.replace(
    /&(?:#x([0-9a-f]+)|#(\d+)|([a-z]+));?/gi,
    (whole, hex: string, dec: string, name: string) => {
      const code = hex
        ? Number.parseInt(hex, 16)
        : dec
          ? Number(dec)
          : undefined;
      if (code !== undefined) {
        return code > 0 && code < 0x110000 ? String.fromCodePoint(code) : "";
      }
      return NAMED[name.toLowerCase()] ?? whole;
    },
  );
}

/** Text fit to show: entities decoded, no tags or control characters, one line. */
function clean(raw: string | undefined, max: number): string | null {
  if (!raw) return null;
  // Only the start can be shown, so only the start is worked on.
  const text = decode(raw.slice(0, max * 4))
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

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

/** An http or https address on the usual ports, resolved against the page. */
function address(raw: string | undefined, base: URL): string | null {
  if (!raw) return null;
  try {
    const url = readableUrl(new URL(decode(raw).trim(), base));
    return url && url.href.length <= MAX.url ? url.href : null;
  } catch {
    return null;
  }
}

function size(raw: string | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 100_000 ? n : null;
}

function siteName(url: URL): string {
  return url.hostname.replace(/^www\./, "");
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
  const base = new URL(pageUrl);
  const end = html.search(/<\/head\s*>|<body\b/i);
  const head = end > 0 ? html.slice(0, end) : html;

  const meta: Record<string, string> = {};
  let icon: string | undefined;
  let touchIcon: string | undefined;
  let titleTag: string | undefined;
  for (const tag of tags(head)) {
    if (tag.name === "meta") {
      const a = attributes(tag.attributes);
      const key = (a.property ?? a.name ?? "").toLowerCase();
      // The first of each counts, as the share-preview conventions say.
      if (key && a.content !== undefined && !(key in meta)) {
        meta[key] = a.content;
      }
    } else if (tag.name === "link") {
      const a = attributes(tag.attributes);
      const rel = ` ${(a.rel ?? "").toLowerCase()} `;
      if (/ icon /.test(rel) && !icon) icon = a.href;
      else if (/ apple-touch-icon /.test(rel) && !touchIcon) touchIcon = a.href;
    } else if (tag.name === "title" && titleTag === undefined) {
      // A title is text up to its closing tag; one search, from here on.
      const close = /<\/title\s*>/gi;
      close.lastIndex = tag.end;
      const found = close.exec(head);
      titleTag = found ? head.slice(tag.end, found.index) : "";
    }
  }

  const title = clean(
    meta["og:title"] ?? meta["twitter:title"] ?? titleTag,
    MAX.title,
  );
  if (!title) return null;
  const imageUrl = address(
    meta["og:image:secure_url"] ??
      meta["og:image"] ??
      meta["og:image:url"] ??
      meta["twitter:image"] ??
      meta["twitter:image:src"],
    base,
  );
  return {
    url: linkUrl,
    kind: "page",
    site: clean(meta["og:site_name"], MAX.site) ?? siteName(base),
    title,
    description: clean(
      meta["og:description"] ??
        meta["twitter:description"] ??
        meta["description"],
      MAX.description,
    ),
    imageUrl,
    iconUrl: address(icon ?? touchIcon, base) ?? address("/favicon.ico", base),
    imageWidth: imageUrl ? size(meta["og:image:width"]) : null,
    imageHeight: imageUrl ? size(meta["og:image:height"]) : null,
    video:
      (meta["og:type"] ?? "").toLowerCase().startsWith("video") ||
      "og:video" in meta ||
      "og:video:url" in meta,
  };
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
  const name = clean(author_name, MAX.site);
  const handle =
    typeof author_url === "string"
      ? /\/([A-Za-z0-9_]{1,15})\/?$/.exec(author_url)?.[1]
      : undefined;
  const paragraph = /<p\b[^>]*>([\s\S]*?)<\/p\s*>/i.exec(html)?.[1];
  const post = clean(paragraph?.replace(/<br\s*\/?>/gi, " "), MAX.description);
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
