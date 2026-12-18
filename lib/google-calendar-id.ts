// Takes a Google calendar's ID out of whatever its owner sent: the ID itself,
// its public link, its embed code or its iCal address. Only the ID is kept, so
// the secret part of a private iCal address is dropped, and nothing typed here
// is ever fetched.

const ID = /^[^\s@/?&<>"'=]+@[^\s@/?&<>"'=]+\.[^\s@/?&<>"'=]+$/;
const HOSTS = new Set(["calendar.google.com", "www.google.com"]);

function asId(value: string | null | undefined): string | null {
  const id = value?.trim();
  return id && id.length <= 254 && ID.test(id) ? id : null;
}

/** A link's `cid` is the ID, plainly or in base64. */
function fromCid(cid: string | null): string | null {
  if (!cid) return null;
  return (
    asId(cid) ??
    asId(Buffer.from(cid, "base64").toString("utf8").replace(/\0+$/, ""))
  );
}

function fromUrl(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text.replace(/^webcal:/i, "https:"));
  } catch {
    return null;
  }
  if (!HOSTS.has(url.hostname)) return null;
  const ical = /^\/calendar\/ical\/([^/]+)\//.exec(url.pathname);
  if (ical) {
    try {
      return asId(decodeURIComponent(ical[1]!));
    } catch {
      return null;
    }
  }
  if (!url.pathname.startsWith("/calendar")) return null;
  return (
    asId(url.searchParams.get("src")) ?? fromCid(url.searchParams.get("cid"))
  );
}

export function googleCalendarId(typed: string): string | null {
  let text = typed.trim();
  const frame = /<iframe[^>]*\ssrc\s*=\s*["']([^"']+)["']/i.exec(text);
  if (frame) text = frame[1]!.replace(/&amp;/g, "&");
  return /^(https?|webcal):/i.test(text) ? fromUrl(text) : asId(text);
}
