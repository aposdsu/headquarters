// A group email's message: the checks the form and the send action share, and
// the HTML each copy and the preview draw.

export const FIRST_NAME = "{first name}";

/** The message's words, without its markup. */
export const messageWords = (html: string) =>
  html
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;| /g, " ")
    .trim();

/** The first word in braces HQ doesn't fill in, such as "{name}". */
export function unknownBraces(html: string): string | null {
  for (const m of messageWords(html).matchAll(/\{[^{}]*\}/g)) {
    if (m[0] !== FIRST_NAME) return m[0];
  }
  return null;
}

/** The message's problem, or null when it can be sent. */
export function messageProblem(html: string): string | null {
  if (!messageWords(html)) return "Write a message.";
  const unknown = unknownBraces(html);
  return unknown
    ? `HQ only fills in {first name}. Change or remove ${unknown}.`
    : null;
}

const escapeHtml = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

// The editor's elements in the email's own styles, inline, as mail apps need.
const STYLES: Record<string, string> = {
  p: "margin:0 0 16px",
  h3: "margin:0 0 16px;font-size:20px;line-height:28px;font-weight:600",
  ul: "margin:0 0 16px;padding-left:24px",
  ol: "margin:0 0 16px;padding-left:24px",
  table: "margin:0 0 16px;border-collapse:collapse",
  th: "border:1px solid #D1D9E0;padding:4px 8px;text-align:left",
  td: "border:1px solid #D1D9E0;padding:4px 8px",
  img: "max-width:100%;height:auto",
  a: "color:#0969DA;text-decoration:underline",
};

/** Sanitised message HTML in the email's styles, with the member's first name filled in. */
export function emailHtml(body: string, firstName: string): string {
  return (
    body
      .replace(
        /<(p|h3|ul|ol|table|th|td|img|a)(?=[\s>])/g,
        (tag, name: string) => `${tag} style="${STYLES[name]}"`,
      )
      // A function, so a "$" in a name is never read as a replacement pattern.
      .replaceAll(FIRST_NAME, () => escapeHtml(firstName))
  );
}

/** "A, B and C". */
export const andList = (words: string[]) =>
  words.length > 1
    ? `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
    : (words[0] ?? "");

/** What the form and the send action say when no one chosen can get it. */
export const NOBODY = "Nobody would get this email. Choose someone else.";

/** The line every copy ends with. */
export function groupEmailFooter(input: {
  sender: { name: string; firstName: string } | null;
  audience: string[];
  app: string;
}): string {
  const { sender, audience, app } = input;
  return [
    `${sender?.name ?? "An officer"} sent this${
      audience.length ? ` to ${andList(audience)}` : ""
    } through ${app}.`,
    sender ? `Reply to reach ${sender.firstName}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
}
