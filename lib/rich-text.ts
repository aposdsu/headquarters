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
  }
  if (tag === "img") {
    const id = found["data-file-id"];
    if (id && UUID.test(id)) out.push(["data-file-id", id.toLowerCase()]);
    else {
      const src = found.src && safeUrl(found.src, ["https:"]);
      if (src) out.push(["src", src]);
    }
    if (found.alt) out.push(["alt", decode(found.alt).slice(0, 200)]);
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

/** True when the HTML has no words, images or tables: an empty description. */
export function isEmptyRichText(html: string): boolean {
  return (
    !/<(img|table)\b/.test(html) && !html.replace(/<[^>]*>|&nbsp;|\s/g, "")
  );
}

/** The stored files an HTML description shows, by id. */
export function richTextFileIds(html: string): string[] {
  return [...html.matchAll(/<img data-file-id="([0-9a-f-]{36})"/g)].map(
    (m) => m[1]!,
  );
}

/** The description with each stored image pointed at its link (keeping its id). */
export function withImageLinks(
  html: string,
  links: ReadonlyMap<string, string>,
): string {
  return html.replace(/<img data-file-id="([0-9a-f-]{36})"/g, (tag, id) => {
    const link = links.get(id);
    return link ? `${tag} src="${escapeAttribute(link)}"` : tag;
  });
}
