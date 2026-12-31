// Reads what the fake Gmail was given, and checks the alert emails' layout.
// Not a test file.
import { expect } from "vitest";

function unquote(body: string, encoding: string): string {
  const e = encoding.toLowerCase();
  if (e === "base64") return Buffer.from(body, "base64").toString("utf8");
  if (e === "quoted-printable") {
    // Each =XX is one byte, and a character such as a dash takes several, so a
    // run of them is decoded together as UTF-8.
    return body
      .replace(/=\r?\n/g, "")
      .replace(/(?:=[0-9A-F]{2})+/gi, (run) =>
        Buffer.from(run.replaceAll("=", ""), "hex").toString("utf8"),
      );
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
function headers(head: string) {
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
/**
 * To address, subject, the plain and HTML parts, and the subject and every
 * text part joined as one string.
 */
export function readMessage(rawJson: string) {
  const raw = Buffer.from(
    (JSON.parse(rawJson) as { raw: string }).raw,
    "base64url",
  ).toString("utf8");
  const top = splitHead(raw);
  const h = headers(top.head);
  const subject = decodeWords(h.subject ?? "");
  const texts: string[] = [subject];
  let plain = "";
  let html = "";
  const walk = (head: Record<string, string>, body: string) => {
    const type = (head["content-type"] ?? "text/plain").toLowerCase();
    const boundary = /boundary="?([^";]+)"?/i.exec(head["content-type"] ?? "");
    if (type.startsWith("multipart/") && boundary) {
      for (const chunk of body.split("--" + boundary[1]).slice(1)) {
        if (chunk.startsWith("--")) break;
        const p = splitHead(chunk.replace(/^\r?\n/, ""));
        walk(headers(p.head), p.body);
      }
    } else {
      const decoded = unquote(body, head["content-transfer-encoding"] ?? "");
      texts.push(decoded);
      if (type.startsWith("text/html")) html += decoded;
      else plain += decoded;
    }
  };
  walk(h, top.body);
  const to = /<([^>]+)>|([^\s<>,"]+@[^\s<>,"]+)/.exec(h.to ?? "");
  return {
    to: (to?.[1] ?? to?.[2] ?? "").toLowerCase(),
    subject,
    plain,
    html,
    text: texts.join("\n"),
  };
}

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
