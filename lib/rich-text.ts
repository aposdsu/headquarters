import { UUID_SOURCE } from "@/lib/uuid";

// Rich text (an event's description) is kept as HTML with only the editor's
// elements. Sanitising rebuilds the HTML from scratch: every tag written out is
// one of the allowed ones with only its allowed attributes, and all other text
// is escaped, so nothing from the input reaches the page unchecked. Used on the
// server before saving, and in the browser for pasted text.

// The editor's elements, and what older browsers' editors write for them.
const TAGS: Record<string, string> = {
  p: "p",
  div: "p",
  br: "br",
  strong: "strong",
  b: "strong",
  em: "em",
  i: "em",
  u: "u",
  h1: "h3",
  h2: "h3",
  h3: "h3",
  h4: "h3",
  ul: "ul",
  ol: "ol",
  li: "li",
  a: "a",
  img: "img",
  table: "table",
  thead: "thead",
  tbody: "tbody",
  tr: "tr",
  th: "th",
  td: "td",
};
const EMPTY = new Set(["br", "img"]);
// Their content is never text a reader should see.
const DROPPED =
  /<(script|style|template|iframe|object|embed|noscript|textarea|title|svg|math|select|xmp|noembed|noframes)\b[\s\S]*?(<\/\1\s*>|$)/gi;
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/g;
const ATTRIBUTE =
  /([^\s"'>/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** An image's caption, at its longest. */
export const CAPTION_MAX = 200;

const escapeText = (s: string) => s.replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escapeAttribute = (s: string) =>
  s
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

function decode(s: string): string {
  return s
    .replace(/&#x([0-9a-f]+);?/gi, (_, h) =>
      String.fromCodePoint(Number.parseInt(h, 16) % 0x110000),
    )
    .replace(/&#(\d+);?/g, (_, d) => String.fromCodePoint(Number(d) % 0x110000))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

/** An absolute http, https or mailto address as written, or null. */
function safeUrl(raw: string, schemes: readonly string[]): string | null {
  try {
    const url = new URL(decode(raw).trim());
    return schemes.includes(url.protocol) ? url.href : null;
  } catch {
    return null;
  }
}

function attributes(tag: string, raw: string): string {
  const found: Record<string, string> = {};
  for (const m of raw.matchAll(ATTRIBUTE)) {
    found[m[1]!.toLowerCase()] = m[2] ?? m[3] ?? m[4] ?? "";
  }
  const out: [string, string][] = [];
  if (tag === "a") {
    const href =
      found.href && safeUrl(found.href, ["http:", "https:", "mailto:"]);
    if (href) out.push(["href", href]);
    // The link shows its preview card (only http and https links can).
    if (href && "data-preview" in found && /^https?:/.test(href)) {
      out.push(["data-preview", ""]);
    }
  }
  if (tag === "img") {
    const id = found["data-file-id"];
    if (id && UUID.test(id)) out.push(["data-file-id", id.toLowerCase()]);
    else {
      const src = found.src && safeUrl(found.src, ["https:"]);
      if (src) out.push(["src", src]);
    }
    if (found.alt) out.push(["alt", decode(found.alt).slice(0, 200)]);
    // Shown under the image by withFigures.
    const caption = decode(found["data-caption"] ?? "").trim();
    if (caption) out.push(["data-caption", caption.slice(0, CAPTION_MAX)]);
  }
  if ((tag === "th" || tag === "td") && /^\d{1,2}$/.test(found.colspan ?? "")) {
    out.push(["colspan", found.colspan!]);
  }
  return out.map(([k, v]) => ` ${k}="${escapeAttribute(v)}"`).join("");
}

/** The HTML with only the editor's elements, rebuilt so nothing else gets through. */
export function sanitizeRichText(html: string): string {
  const input = html.replace(/<!--[\s\S]*?(-->|$)/g, "").replace(DROPPED, "");
  const open: string[] = [];
  let out = "";
  let last = 0;
  for (const m of input.matchAll(TAG)) {
    out += escapeText(input.slice(last, m.index));
    last = m.index + m[0].length;
    const tag = TAGS[m[2]!.toLowerCase()];
    if (!tag) continue;
    if (m[1]) {
      // Closes the nearest open one of its kind, and anything left open in it.
      const at = open.lastIndexOf(tag);
      if (at < 0) continue;
      while (open.length > at) out += `</${open.pop()}>`;
      continue;
    }
    const attrs = attributes(tag, m[3]!);
    if (tag === "img" && !/ (src|data-file-id)=/.test(attrs)) continue;
    out += `<${tag}${attrs}>`;
    if (!EMPTY.has(tag)) open.push(tag);
  }
  out += escapeText(input.slice(last));
  while (open.length) out += `</${open.pop()}>`;
  return out;
}

/** The stored files an HTML description shows, by id. */
export function richTextFileIds(html: string): string[] {
  return [
    ...html.matchAll(new RegExp(`<img data-file-id="(${UUID_SOURCE})"`, "g")),
  ].map((m) => m[1]!);
}

/** The description with each stored image pointed at its link (keeping its id). */
export function withImageLinks(
  html: string,
  links: ReadonlyMap<string, string>,
): string {
  return html.replace(
    new RegExp(`<img data-file-id="(${UUID_SOURCE})"`, "g"),
    (tag, id) => {
      const link = links.get(id);
      return link ? `${tag} src="${escapeAttribute(link)}"` : tag;
    },
  );
}

const IMAGE = new RegExp(
  `<img (?:data-file-id="(${UUID_SOURCE})"|src="[^"]*")[^>]*>`,
  "g",
);
const attribute = (tag: string, name: string) =>
  new RegExp(` ${name}="([^"]*)"`).exec(tag)?.[1] ?? "";

/**
 * A sanitised text for readers: each stored image points at its link, without
 * its id, and one with a caption is a figure. A stored image with no link is
 * left out. Attribute values are already escaped, so they're used as they are.
 */
export function withFigures(
  html: string,
  links: ReadonlyMap<string, string>,
): string {
  const image = (tag: string, id?: string) => {
    const src = id
      ? links.has(id)
        ? escapeAttribute(links.get(id)!)
        : null
      : attribute(tag, "src");
    if (!src) return "";
    const img = `<img src="${src}" alt="${attribute(tag, "alt")}">`;
    const caption = attribute(tag, "data-caption");
    return caption
      ? `<figure>${img}<figcaption>${caption}</figcaption></figure>`
      : img;
  };
  return (
    html
      .replace(IMAGE, (tag, id?: string) => image(tag, id))
      // A figure can't sit in a paragraph, so the paragraph ends before it and
      // starts again after it.
      .replace(/<p>(?:(?!<\/p>)[\s\S])*<\/p>/g, (p) =>
        p
          .replace(/<figure>[\s\S]*?<\/figure>/g, "</p>$&<p>")
          .replace(/<p>\s*<\/p>/g, ""),
      )
  );
}

/** At most this many links in one text get a preview card. */
export const MAX_LINK_CARDS = 3;

const PREVIEW_LINK = /<a href="([^"]*)" data-preview="">/g;

/** The links a sanitised text shows preview cards for, first ones first. */
export function richTextPreviewLinks(html: string): string[] {
  return [...html.matchAll(PREVIEW_LINK)]
    .map((m) => decode(m[1]!))
    .slice(0, MAX_LINK_CARDS);
}

export type RichTextPart =
  { kind: "html"; html: string } | { kind: "card"; url: string };

/**
 * A sanitised text cut after each top-level element that holds a previewed
 * link, so a reader's page can put the link's card under its paragraph.
 * Only links `hasCard` accepts get one, and at most three.
 */
export function splitAtPreviews(
  html: string,
  hasCard: (url: string) => boolean,
): RichTextPart[] {
  const parts: RichTextPart[] = [];
  let depth = 0;
  let start = 0;
  let pending: string[] = [];
  let shown = 0;
  // Sanitised text is well formed and has only the editor's tags, so
  // counting opening and closing tags finds the top-level elements.
  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)([^>]*)>/g)) {
    const [whole, closing, tag, rest] = m;
    if (!closing && tag === "a" && rest!.includes(' data-preview=""')) {
      const url = decode(/href="([^"]*)"/.exec(rest!)?.[1] ?? "");
      if (shown < MAX_LINK_CARDS && hasCard(url)) {
        pending.push(url);
        shown++;
      }
    }
    if (EMPTY.has(tag!)) continue;
    depth += closing ? -1 : 1;
    if (depth === 0 && pending.length) {
      const end = m.index + whole.length;
      parts.push({ kind: "html", html: html.slice(start, end) });
      for (const url of pending) parts.push({ kind: "card", url });
      start = end;
      pending = [];
    }
  }
  if (start < html.length)
    parts.push({ kind: "html", html: html.slice(start) });
  return parts;
}
