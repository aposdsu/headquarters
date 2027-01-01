// Reads what the fake Gmail was given, and checks the alert emails' layout.
// Not a test file.
import { expect } from "vitest";

/**
 * Quoted-printable: drop soft line breaks, turn each =XX into its byte and
 * every other character into its own UTF-8 bytes, then read the whole buffer
 * as UTF-8, so a character that takes several =XX bytes comes out whole.
 */
function unquote(body: string, encoding: string): string {
  const e = encoding.toLowerCase();
  if (e === "base64") return Buffer.from(body, "base64").toString("utf8");
  if (e === "quoted-printable") {
    const joined = body.replace(/=\r?\n/g, "");
    const chunks: Buffer[] = [];
    let last = 0;
    for (const m of joined.matchAll(/=([0-9A-F]{2})/gi)) {
      chunks.push(Buffer.from(joined.slice(last, m.index), "utf8"));
      chunks.push(Buffer.from([parseInt(m[1]!, 16)]));
      last = m.index + 3;
    }
    chunks.push(Buffer.from(joined.slice(last), "utf8"));
    return Buffer.concat(chunks).toString("utf8");
  }
  return body;
}
function splitHead(raw: string) {
  const i = raw.search(/\r?\n\r?\n/);
  return {
    head: raw.slice(0, i).replace(/\r?\n[ \t]+/g, " "),
    body: raw.slice(i).replace(/^\r?\n\r?\n/, ""),
  };
}
function headersOf(head: string) {
  const out: Record<string, string> = {};
  for (const line of head.split(/\r?\n/)) {
    const at = line.indexOf(":");
    if (at > 0)
      out[line.slice(0, at).toLowerCase()] = line.slice(at + 1).trim();
  }
  return out;
}
function decodeWords(v: string) {
  return v.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (_, k, t) =>
    k.toLowerCase() === "b"
      ? Buffer.from(t, "base64").toString("utf8")
      : unquote(t.replace(/_/g, " "), "quoted-printable"),
  );
}
const addressIn = (v: string) => {
  const m = /<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/.exec(v);
  return (m?.[1] ?? m?.[2] ?? "").toLowerCase();
};

/** The body of the Gmail API's `{raw: base64url(mime)}` request, as MIME text. */
export const decodeRaw = (body: string | null) =>
  Buffer.from(
    (JSON.parse(body ?? "{}") as { raw: string }).raw,
    "base64url",
  ).toString("utf8");

/**
 * A built message (its MIME text): every header (lowercased names, raw
 * values), each leaf part's type and decoded text, the plain and HTML parts
 * joined, To/From/Reply-To addresses, the decoded subject, and the subject
 * and every part joined as one string.
 */
export function parseMail(raw: string) {
  const top = splitHead(raw);
  const headers = headersOf(top.head);
  const subject = decodeWords(headers.subject ?? "");
  const parts: { type: string; text: string }[] = [];
  let plain = "";
  let html = "";
  const walk = (head: Record<string, string>, body: string) => {
    const type = (head["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(head["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = splitHead(chunk.replace(/^\r?\n/, ""));
        walk(headersOf(p.head), p.body);
      }
    } else {
      const decoded = unquote(body, head["content-transfer-encoding"] ?? "");
      parts.push({ type: type.split(";")[0]!.trim(), text: decoded });
      if (type.startsWith("text/html")) html += decoded;
      else plain += decoded;
    }
  };
  walk(headers, top.body);
  return {
    raw,
    headers,
    headerNames: Object.keys(headers),
    parts,
    to: addressIn(headers.to ?? ""),
    from: addressIn(headers.from ?? ""),
    replyTo: addressIn(headers["reply-to"] ?? ""),
    subject,
    plain,
    html,
    text: [subject, ...parts.map((p) => p.text)].join("\n"),
  };
}

/** What Gmail was asked to send, from the request body it was given. */
export const readMessage = (rawJson: string | null) =>
  parseMail(decodeRaw(rawJson));

const WHY =
  "You get this because the system admin chose you for this alert in Chapter App's settings.";

const entities = (s: string) =>
  s.replace(/&#39;|&#x27;|&apos;/gi, "'").replace(/&amp;/g, "&");

/** An alert email: subject, figures, then the link, then why in small type. */
export function expectAlertLayout(
  m: ReturnType<typeof readMessage>,
  want: { subject: string; firstLine: string; systemPage: string },
) {
  expect(m.subject).toBe(want.subject);
  const html = entities(m.html);
  for (const part of [m.plain, html]) {
    expect(part).toContain(want.firstLine);
    expect(part).toContain(want.systemPage);
    expect(part.indexOf(want.firstLine)).toBeLessThan(
      part.indexOf(want.systemPage),
    );
    expect(part.indexOf(want.systemPage)).toBeLessThan(part.indexOf(WHY));
  }
  expect(html).toMatch(
    new RegExp(
      `<a [^>]*href="${want.systemPage}"[^>]*>\\s*Open the System page\\s*</a>`,
    ),
  );
  // Small type: a <small> element or a smaller font size around the line.
  expect(html).toMatch(
    new RegExp(`(<small\\b|font-size)[^>]*>\\s*${WHY.slice(0, 30)}`),
  );
}
