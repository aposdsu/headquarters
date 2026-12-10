// Access to the design file served under /design.
//
// The design file (design-file/) is for Kingsley to try on a desktop and a
// phone, not for the public. It is behind one shared password, set in Vercel
// as DESIGN_PASSWORD, asked for with the browser's own sign-in box (HTTP Basic
// auth: any username, that password). Without the variable /design doesn't
// exist. Every response under /design tells search engines to stay away.
//
// No Next.js imports here, so tests can run this file directly with Node.

import { timingSafeEqual } from "node:crypto";

export const NOINDEX = { "X-Robots-Tag": "noindex, nofollow" } as const;

const REALM = "App design file";

/**
 * Checks a request for /design against the shared password.
 * Returns the response to send instead (404 or 401), or null to let it through.
 */
export function guardDesignRequest(
  authorization: string | null,
  password: string | undefined,
): Response | null {
  if (!password) {
    return new Response("Not found", {
      status: 404,
      headers: {
        ...NOINDEX,
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }
  if (!passwordMatches(authorization, password)) {
    return new Response("This page needs the design file password.", {
      status: 401,
      headers: {
        ...NOINDEX,
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "WWW-Authenticate": `Basic realm="${REALM}", charset="UTF-8"`,
      },
    });
  }
  return null;
}

function passwordMatches(
  authorization: string | null,
  password: string,
): boolean {
  const match = /^Basic\s+(\S+)$/i.exec(authorization ?? "");
  if (!match) return false;
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon === -1) return false;
  return constantTimeEqual(decoded.slice(colon + 1), password);
}

// Compares in time that doesn't depend on where the strings differ. Both are
// padded to the same length first, because timingSafeEqual needs that.
function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  const length = Math.max(ab.length, bb.length, 1);
  const pa = Buffer.alloc(length);
  const pb = Buffer.alloc(length);
  ab.copy(pa);
  bb.copy(pb);
  return timingSafeEqual(pa, pb) && ab.length === bb.length;
}

/**
 * Maps the path after /design to a file in design-file/, or null.
 * Only the viewer and its own css/ and js/ are served: never README.md,
 * tools/, or anything outside the folder.
 */
export function designFilePath(parts: readonly string[]): string | null {
  if (parts.length === 0) return "index.html";
  if (parts.length !== 2) return null;
  const [dir, name] = parts;
  if (dir === "css" && /^[a-z0-9-]+\.css$/.test(name)) return `css/${name}`;
  if (dir === "js" && /^[a-z0-9-]+\.js$/.test(name)) return `js/${name}`;
  return null;
}

/**
 * index.html links its css/ and js/ relative to itself, which works when it's
 * opened from the folder. Served at /design (no trailing slash) they would
 * resolve to /css and /js, so point them at /design/css and /design/js.
 */
export function rewriteIndexLinks(html: string): string {
  return html.replace(/\b(href|src)="(css|js)\//g, '$1="/design/$2/');
}

export function contentType(file: string): string {
  if (file.endsWith(".html")) return "text/html; charset=utf-8";
  if (file.endsWith(".css")) return "text/css; charset=utf-8";
  return "text/javascript; charset=utf-8";
}
