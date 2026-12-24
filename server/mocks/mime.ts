import type { Part } from "../email/notices.ts";

// Takes an email apart the way Gmail's API shows it. It reads what HQ's own
// composer and the mock's bounce notices write, not every email there is.

/** `text` holds one byte a character. */
export function parseEmail(text: string): Part {
  const split = /\r?\n\r?\n/.exec(text);
  const head = split ? text.slice(0, split.index) : text;
  const body = split ? text.slice(split.index + split[0].length) : "";
  const headers = head
    .replace(/\r?\n[ \t]+/g, " ")
    .split(/\r?\n/)
    .flatMap((line) => {
      const at = line.indexOf(":");
      if (at <= 0) return [];
      const name = line.slice(0, at);
      const value = line.slice(at + 1).trim();
      // A name can hold a comma, which would read as another person's start.
      const isPeople = /^(from|to|cc|bcc|reply-to)$/i.test(name);
      return [{ name, value: isPeople ? value : decodeWords(value) }];
    });
  const find = (name: string) => headerOf({ headers }, name) ?? "";
  const type = find("content-type") || "text/plain";
  const mimeType = type.split(";")[0]!.trim().toLowerCase();
  const boundary = /boundary="?([^";]+)"?/i.exec(type)?.[1];
  if (mimeType.startsWith("multipart/") && boundary) {
    const parts = `\n${body}`
      .split(`\n--${boundary}`)
      .slice(1)
      .filter((part) => !part.startsWith("--"))
      .map((part) =>
        parseEmail(part.replace(/^[ \t]*\r?\n/, "").replace(/\r$/, "")),
      );
    return { mimeType, headers, body: { size: 0 }, parts };
  }
  if (mimeType === "message/rfc822") {
    return { mimeType, headers, body: { size: 0 }, parts: [parseEmail(body)] };
  }
  const bytes = decode(body, find("content-transfer-encoding").toLowerCase());
  return {
    mimeType,
    headers,
    body: { size: bytes.length, data: bytes.toString("base64url") },
  };
}

export const headerOf = (part: Part, name: string): string | undefined =>
  part.headers?.find((h) => h.name.toLowerCase() === name)?.value;

/** The text of its parts of this type, such as "text/html". */
export const textOf = (part: Part, mimeType: string): string =>
  part.mimeType === mimeType
    ? Buffer.from(part.body?.data ?? "", "base64url").toString("utf8")
    : (part.parts ?? []).map((inside) => textOf(inside, mimeType)).join("");

function decode(body: string, encoding: string): Buffer {
  if (encoding === "base64") return Buffer.from(body, "base64");
  if (encoding === "quoted-printable") return unquote(body);
  return Buffer.from(body, "latin1");
}

const unquote = (text: string) =>
  Buffer.from(
    text
      .replace(/=\r?\n/g, "")
      .replace(/=([0-9A-F]{2})/gi, (_, code: string) =>
        String.fromCharCode(parseInt(code, 16)),
      ),
    "latin1",
  );

/** Headers write anything but plain letters as "=?UTF-8?Q?…?=". */
const decodeWords = (value: string) =>
  value
    .replace(/\?=\s+=\?/g, "?==?")
    .replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, how: string, text: string) =>
      (how.toLowerCase() === "b"
        ? Buffer.from(text, "base64")
        : unquote(text.replaceAll("_", " "))
      ).toString("utf8"),
    );

/** The links in an email's HTML, with their words. */
export function linksIn(html: string): { href: string; text: string }[] {
  return [...html.matchAll(/<a\s[^>]*?href="([^"]*)"[^>]*>([^]*?)<\/a>/gi)].map(
    ([, href, words]) => ({
      href: plain(href!),
      // Shown as text only, never as HTML.
      text: plain(words!.split(/<[^>]*>/).join("")).trim(),
    }),
  );
}

const plain = (html: string) =>
  html
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&amp;", "&");
