// Which web addresses may be read when someone pastes a link, for HQ's reader
// and the messages service's. A pasted link must never reach anything inside,
// so both start here, for the link itself and for every address it sends them
// on to.
//
// Everything in this folder uses only what both Node and a Worker have, with
// relative imports.

/**
 * The address as one that may be read, or null: http or https, on port 80 or
 * 443, with no name and password in it. `base` is the page a relative address
 * was found on, or was sent on from.
 *
 * This says nothing about where the host leads. A reader has to look up the
 * host and check the addresses it gets, as HQ's does, or use `outsideUrl`.
 */
export function readableUrl(raw: string | URL, base?: URL): URL | null {
  let url: URL;
  try {
    url = new URL(raw, base);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (url.username || url.password || !url.hostname) return null;
  // An empty port is the scheme's own (80 or 443).
  if (url.port && url.port !== "80" && url.port !== "443") return null;
  url.hash = "";
  return url;
}

/** The host as it's compared: "HQ.example.org." is the same place as "hq.example.org". */
function hostOf(url: URL): string {
  return url.hostname.toLowerCase().replace(/\.+$/, "");
}

/**
 * Whether the host is a number and not a name, however it's written: IPv6, or
 * IPv4 with dots or as one number, in decimal, hex or octal. No real name ends
 * in a number, so the last part decides, even where the address was parsed by
 * something that doesn't turn every form into the usual one.
 */
export function isNumericHost(url: URL): boolean {
  const host = hostOf(url);
  if (host.startsWith("[")) return true;
  return /^(?:\d+|0x[0-9a-f]*)$/.test(host.split(".").at(-1)!);
}

/**
 * Whether the host is one of `own`, given as hosts ("hq.example.org") or whole
 * addresses. One that can't be read as either throws: skipping it would leave
 * that host open.
 */
export function isOwnHost(url: URL, own: readonly string[]): boolean {
  const host = hostOf(url);
  return own.some(
    (one) =>
      hostOf(new URL(one.includes("://") ? one : `https://${one}`)) === host,
  );
}

/**
 * The address as one a reader that can't look up hosts may read, or null: as
 * `readableUrl`, and also given by name, and none of `own`. Use it for the
 * link, for each address it's sent on to, and for the page's picture.
 *
 * A name that leads to a private address gets through, so whatever uses this
 * must run where private addresses can't be reached.
 */
export function outsideUrl(
  raw: string | URL,
  own: readonly string[],
  base?: URL,
): URL | null {
  const url = readableUrl(raw, base);
  return url && !isNumericHost(url) && !isOwnHost(url, own) ? url : null;
}

const SIGN_IN_HOSTS = new Set([
  "accounts.google.com",
  "login.microsoftonline.com",
  "login.microsoft.com",
  "login.live.com",
  "account.live.com",
  "appleid.apple.com",
  "signin.aws.amazon.com",
]);
const SIGN_IN_PATH =
  /(^|\/)(login|log-in|log_in|signin|sign-in|sign_in|servicelogin|sso)(\/|\.|$)/i;

/** Whether an address is a sign-in page, by its host or its path. */
export function isSignInPage(url: URL): boolean {
  return (
    SIGN_IN_HOSTS.has(url.hostname.toLowerCase()) ||
    SIGN_IN_PATH.test(url.pathname)
  );
}
