// An event's location is one line of text: a place, an address or a call
// link. A link is named by its kind; HQ never shows a service's own logo.

export type LinkKind =
  "Zoom" | "Google Meet" | "Microsoft Teams" | "Discord" | "Link";

const KINDS: [RegExp, LinkKind][] = [
  [/(^|\.)zoom\.us$/, "Zoom"],
  [/^meet\.google\.com$/, "Google Meet"],
  [/(^|\.)teams\.(microsoft|live)\.com$/, "Microsoft Teams"],
  [/(^|\.)(discord\.gg|discord\.com)$/, "Discord"],
];

/** The link's kind when the text is a web address, or null for a place. */
export function linkKind(text: string): LinkKind | null {
  const trimmed = text.trim();
  if (/\s/.test(trimmed)) return null;
  let url: URL;
  try {
    url = new URL(
      /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`,
    );
  } catch {
    return null;
  }
  // "Main St." isn't a link: without a scheme, it needs a dotted host and a
  // known kind, or "www.".
  const host = url.hostname.toLowerCase();
  const kind = KINDS.find(([pattern]) => pattern.test(host))?.[1];
  if (/^https?:\/\//i.test(trimmed)) return kind ?? "Link";
  if (kind) return kind;
  return host.startsWith("www.") && host.includes(".", 4) ? "Link" : null;
}

/** Every location is a call link, so nobody has a place to be near. */
export function onlineOnly(locations: readonly { text: string }[]): boolean {
  return locations.length > 0 && locations.every((l) => !!linkKind(l.text));
}

/** The address a link location opens (adds https:// when it was left out). */
export function linkHref(text: string): string {
  const trimmed = text.trim();
  return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
}
