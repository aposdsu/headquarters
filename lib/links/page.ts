// Choosing a link's site, title and picture from the tags its page has. Each
// reader finds the tags its own way, notes them here, and gets the same answer.
// Nothing here makes up a title: a page without one has no preview.

import { ADDRESS_MAX, readableUrl } from "./address.ts";

/** What a page says about itself, for a card. */
export type PagePreview = {
  /**
   * The site's name: the one the page gives, else its address without "www.". A
   * page can call itself anything, so a card that has to say where a link really
   * goes shows `siteOf` the link instead.
   */
  site: string;
  title: string;
  /** Up to a few sentences. */
  description: string | null;
  imageUrl: string | null;
  iconUrl: string | null;
  imageWidth: number | null;
  imageHeight: number | null;
  /** The page is a video, so its image gets a play mark. */
  video: boolean;
};

/** The most characters kept of each. */
export const TEXT_MAX = {
  title: 300,
  description: 500,
  site: 100,
  url: ADDRESS_MAX,
};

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

/**
 * Characters that turn the text around them, or show nothing and do nothing.
 * The ones that join letters and emoji stay: words and emoji are drawn wrong
 * without them.
 */
const HIDDEN =
  /[\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180e\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\u3164\ufeff\uffa0\ufff9-\ufffb]/g;
/** Anything there is to see. U+2800 is a letter of braille with no dots. */
const SEEN = /[^\s\p{Cc}\p{Cf}\p{Default_Ignorable_Code_Point}\u2800]/u;

/** Text fit to show (entities decoded, no tags or hidden characters, one line), or null when there's nothing to see. */
export function cleanText(raw: string | undefined, max: number): string | null {
  if (!raw) return null;
  // Only the start can be shown, so only the start is worked on.
  const text = decode(raw.slice(0, max * 4))
    .replace(/<[^>]*>/g, " ")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, " ")
    .replace(HIDDEN, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!SEEN.test(text)) return null;
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/**
 * The tags found so far, exactly as the page has them. Entities are decoded
 * here, once, so a reader that decodes them first gets the wrong words. Only
 * tags in the page's head count.
 */
export type PageTags = {
  /** Each meta tag's content, by its property or name in lowercase. */
  meta: Record<string, string>;
  icon?: string;
  touchIcon?: string;
  /** The text of the first title tag, even when it's empty. */
  title?: string;
};

/** A tag's attribute, or nothing when the tag doesn't have it. */
type Attribute = (name: string) => string | null | undefined;

export function noteMeta(found: PageTags, attribute: Attribute): void {
  const key = (attribute("property") ?? attribute("name") ?? "").toLowerCase();
  const content = attribute("content") ?? undefined;
  // The first of each counts, as the share-preview conventions say.
  if (key && content !== undefined && !(key in found.meta)) {
    found.meta[key] = content;
  }
}

export function noteLink(found: PageTags, attribute: Attribute): void {
  const rel = ` ${(attribute("rel") ?? "").toLowerCase()} `;
  const href = attribute("href") ?? undefined;
  if (/ icon /.test(rel) && !found.icon) found.icon = href;
  else if (/ apple-touch-icon /.test(rel) && !found.touchIcon) {
    found.touchIcon = href;
  }
}

/** An http or https address on the usual ports, resolved against the page. */
function address(raw: string | undefined, base: URL): string | null {
  if (!raw) return null;
  const url = readableUrl(decode(raw).trim(), base);
  return url && url.href.length <= TEXT_MAX.url ? url.href : null;
}

function size(raw: string | undefined): number | null {
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 && n < 100_000 ? n : null;
}

/** Where a link goes, by its own address and not by what the page says: no "www.". */
export function siteOf(url: URL): string {
  return url.hostname.replace(/^www\./, "");
}

/**
 * The preview these tags give, or null when there's no title. `pageUrl` is
 * where the page was found, after being sent on. A reader that has to refuse
 * more addresses than `readableUrl` does must check the picture's too. A
 * sign-in page has a title like any other, so ask `isSignInPage` about
 * `pageUrl` first: its card would show the sign-in and not what was shared.
 */
export function choosePreview(
  found: PageTags,
  pageUrl: string,
): PagePreview | null {
  const { meta } = found;
  const base = new URL(pageUrl);
  const title = cleanText(
    meta["og:title"] ?? meta["twitter:title"] ?? found.title,
    TEXT_MAX.title,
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
    site: cleanText(meta["og:site_name"], TEXT_MAX.site) ?? siteOf(base),
    title,
    description: cleanText(
      meta["og:description"] ??
        meta["twitter:description"] ??
        meta["description"],
      TEXT_MAX.description,
    ),
    imageUrl,
    iconUrl:
      address(found.icon ?? found.touchIcon, base) ??
      address("/favicon.ico", base),
    imageWidth: imageUrl ? size(meta["og:image:width"]) : null,
    imageHeight: imageUrl ? size(meta["og:image:height"]) : null,
    video:
      (meta["og:type"] ?? "").toLowerCase().startsWith("video") ||
      "og:video" in meta ||
      "og:video:url" in meta,
  };
}
