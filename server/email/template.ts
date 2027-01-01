import { appUrl } from "../jobs/qstash.ts";

// The one layout every email goes through: a 600px box with a header row,
// built from tables and inline styles so Gmail, Apple Mail and Outlook all
// draw it the same, with dark-mode colors for the apps that support them.

/** Text up to about three lines at the box's width is centered; longer text is left-aligned. */
export const CENTRED_TEXT_MAX_CHARS = 180;

export type Alignment = "auto" | "left" | "center";

export type TemplateInput = {
  app: string;
  chapter: string;
  subject: string;
  heading?: string;
  /** The inbox's preview line. Defaults to the start of the text version. */
  preheader?: string;
  /** The body's HTML, already safe. */
  body: string;
  /** The text version, used for the default preheader. */
  text: string;
  align?: Alignment;
  action?: { label: string; url: string };
  /** Paragraphs after the button and its plain link, already safe HTML. */
  after?: string;
  /** A muted line under the button, already safe HTML. */
  note?: string;
  /** Why this person got the email, or the turn-off links; already safe HTML. */
  footer?: string;
};

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI','Noto Sans',Helvetica,Arial,sans-serif`;
const GREEN = "#1F883D";

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** A link in an email's HTML, in the template's link style. */
export function link(href: string, label: string): string {
  return `<a class="link" href="${escapeHtml(href)}" style="color:#0969DA;text-decoration:underline">${escapeHtml(label)}</a>`;
}

/** The hosted PNG for the header: the chapter's logo, or its letter mark. */
export function logoUrl(): string {
  return appUrl("/icons/mark-96.png");
}

/** How many characters of an HTML fragment show, leaving out its tags. */
function visibleLength(html: string): number {
  let shown = 0;
  let inTag = false;
  for (const char of html) {
    if (char === "<") inTag = true;
    else if (char === ">") inTag = false;
    else if (!inTag) shown += 1;
  }
  return shown;
}

/**
 * Aligns each paragraph (centered up to three lines, left-aligned when longer,
 * and always left-aligned lists) and gives it the template's spacing. Never
 * justified.
 */
function align(body: string, mode: Alignment): string {
  const side = (html: string) =>
    mode === "auto"
      ? visibleLength(html) <= CENTRED_TEXT_MAX_CHARS
        ? "center"
        : "left"
      : mode;
  return body
    .replace(
      /<p(?: class="([^"]*)")?(?: style="([^"]*)")?>([\s\S]*?)<\/p>/g,
      (
        _all,
        cls: string | undefined,
        style: string | undefined,
        inner: string,
      ) =>
        `<p${cls ? ` class="${cls}"` : ""} style="margin:0 0 16px;${style ?? ""};text-align:${side(inner)}">${inner}</p>`,
    )
    .replace(
      /<(ul|ol)(?: style="([^"]*)")?>/g,
      (_all, tag: string, style: string | undefined) =>
        `<${tag} style="margin:0 0 16px;padding:0 0 0 24px;${style ?? ""};text-align:left">`,
    );
}

function button(action: { label: string; url: string }): string {
  const url = escapeHtml(action.url);
  const label = escapeHtml(action.label);
  return `<div style="margin:24px 0;text-align:center">
<table role="presentation" class="btn-table" border="0" cellspacing="0" cellpadding="0" align="center" style="border-collapse:separate;margin:0 auto">
<tr><td class="btn-td" align="center" bgcolor="${GREEN}" style="border-radius:6px;background-color:${GREEN}">
<!--[if mso]><v:roundrect xmlns:v="urn:schemas-microsoft-com:vml" xmlns:w="urn:schemas-microsoft-com:office:word" href="${url}" style="height:44px;v-text-anchor:middle;width:220px" arcsize="14%" stroke="f" fillcolor="${GREEN}"><w:anchorlock/><center style="color:#FFFFFF;font-family:'Segoe UI',Arial,sans-serif;font-size:16px;font-weight:600">${label}</center></v:roundrect><![endif]-->
<!--[if !mso]><!--><a class="btn-a" href="${url}" target="_blank" style="display:inline-block;padding:9px 20px;font-family:${FONT};font-size:16px;line-height:24px;font-weight:600;color:#FFFFFF;text-decoration:none;text-align:center;border:1px solid ${GREEN};border-radius:6px;background-color:${GREEN};mso-hide:all">${label}</a><!--<![endif]-->
</td></tr>
</table></div>`;
}

const muted = (html: string, bottom: number) =>
  `<p class="muted" style="margin:0 0 ${bottom}px;font-family:${FONT};font-size:14px;line-height:20px;color:#59636E;text-align:center">${html}</p>`;

export function renderHtml(input: TemplateInput): string {
  const { app, chapter, action } = input;
  const heading = input.heading ?? input.subject;
  const preheader =
    input.preheader ?? input.text.replace(/\s+/g, " ").trim().slice(0, 110);
  const footerLines = [
    ...(input.footer ? [input.footer] : []),
    `Sent by ${escapeHtml(app)} for ${escapeHtml(chapter)} &middot; ${link(appUrl("/about"), "About")} &middot; ${link(appUrl("/privacy"), "Privacy notice")}`,
  ];
  const foot = footerLines
    .map(
      (line, i) =>
        `<p class="muted" style="margin:0 0 ${i === footerLines.length - 1 ? 0 : 4}px;font-family:${FONT};font-size:12px;line-height:18px;color:#59636E;text-align:center">${line}</p>`,
    )
    .join("\n");
  return `<!DOCTYPE html>
<html lang="en" xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="x-apple-disable-message-reformatting">
<meta name="format-detection" content="telephone=no, date=no, address=no, email=no">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escapeHtml(input.subject)}</title>
<!--[if mso]><noscript><xml><o:OfficeDocumentSettings><o:PixelsPerInch>96</o:PixelsPerInch></o:OfficeDocumentSettings></xml></noscript><![endif]-->
<style>
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  body { margin: 0 !important; padding: 0 !important; width: 100% !important; -webkit-text-size-adjust: 100%; -ms-text-size-adjust: 100%; }
  table, td { border-collapse: collapse; mso-table-lspace: 0; mso-table-rspace: 0; }
  img { -ms-interpolation-mode: bicubic; }
  a[x-apple-data-detectors] { color: inherit !important; text-decoration: none !important; }
  .plain-link a { word-break: break-all; }
  @media screen and (max-width: 620px) {
    .wrap { width: 100% !important; }
    .px { padding-left: 16px !important; padding-right: 16px !important; }
    .outer { padding-left: 12px !important; padding-right: 12px !important; }
    .btn-table { width: 100% !important; }
    .btn-a { display: block !important; }
    .h1 { font-size: 20px !important; line-height: 28px !important; }
  }
  @media (prefers-color-scheme: dark) {
    .bg { background-color: #0D1117 !important; }
    .bg-subtle { background-color: #151B23 !important; }
    .fg { color: #F0F6FC !important; }
    .muted { color: #9198A1 !important; }
    .link, .link a, .fg a { color: #4493F8 !important; }
    .bd { border-color: #3D444D !important; }
    .btn-td, .btn-a { background-color: #238636 !important; border-color: #238636 !important; color: #FFFFFF !important; }
  }
  [data-ogsc] .fg { color: #F0F6FC !important; }
  [data-ogsc] .muted { color: #9198A1 !important; }
  [data-ogsc] .link, [data-ogsc] .link a { color: #4493F8 !important; }
  [data-ogsb] .bg { background-color: #0D1117 !important; }
  [data-ogsb] .bg-subtle { background-color: #151B23 !important; }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background-color:#FFFFFF">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden;mso-hide:all">${escapeHtml(preheader)}${"&#847;&zwnj;&nbsp;".repeat(40)}</div>
<table role="presentation" id="hq-email" width="100%" border="0" cellspacing="0" cellpadding="0" class="bg" style="background-color:#FFFFFF"><tr><td align="center" class="outer" style="padding:32px 24px">
<!--[if mso]><table role="presentation" width="600" border="0" cellspacing="0" cellpadding="0"><tr><td><![endif]-->
<table role="presentation" class="wrap" width="600" border="0" cellspacing="0" cellpadding="0" style="width:600px;max-width:600px">
<tr><td class="bd" style="border:1px solid #D1D9E0;border-radius:6px">
<table role="presentation" width="100%" border="0" cellspacing="0" cellpadding="0">
<tr><td class="bg-subtle bd px" align="center" bgcolor="#F6F8FA" style="padding:12px 24px;background-color:#F6F8FA;border-bottom:1px solid #D1D9E0;border-radius:6px 6px 0 0">
<table role="presentation" border="0" cellspacing="0" cellpadding="0" align="center" style="margin:0 auto"><tr>
<td style="padding:0 10px 0 0;vertical-align:middle"><img src="${escapeHtml(logoUrl())}" width="28" height="28" alt="${escapeHtml(chapter)}" style="display:block;border:0;outline:none;width:28px;height:28px;border-radius:6px;font-family:${FONT};font-size:12px;line-height:16px;font-weight:600;color:#1F2328"></td>
<td class="fg" style="vertical-align:middle;font-family:${FONT};font-size:14px;line-height:20px;font-weight:600;color:#1F2328">${escapeHtml(app)}</td>
</tr></table>
</td></tr>
<tr><td class="bg px" style="padding:32px 40px;background-color:#FFFFFF;border-radius:0 0 6px 6px">
<h1 class="fg h1" style="margin:0 0 16px;font-family:${FONT};font-size:20px;line-height:28px;font-weight:600;color:#1F2328;text-align:center">${escapeHtml(heading)}</h1>
<div class="fg" style="font-family:${FONT};font-size:16px;line-height:24px;color:#1F2328">
${align(input.body, input.align ?? "auto")}
</div>
${action ? button(action) : ""}${input.note ? muted(input.note, 16) : ""}${action ? `<div class="plain-link">${muted(`If the button doesn&rsquo;t work, copy this link into your browser:<br>${link(action.url, action.url)}`, 0)}</div>` : ""}${input.after ? `<div class="fg" style="margin-top:24px;font-family:${FONT};font-size:16px;line-height:24px;color:#1F2328">${align(input.after, input.align ?? "auto")}</div>` : ""}</td></tr>
</table>
</td></tr>
<tr><td class="px" style="padding:16px 24px 0">
${foot}
</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>`;
}

/** The text version: the message, then the footer's lines, each with its links. */
export function renderText(input: {
  app: string;
  chapter: string;
  text: string;
  action?: { label: string; url: string };
  footerText?: string;
}): string {
  const message =
    input.action && !input.text.includes(input.action.url)
      ? `${input.text.trimEnd()}\n\n${input.action.label}: ${input.action.url}`
      : input.text.trimEnd();
  const lines = [
    ...(input.footerText ? [input.footerText] : []),
    `Sent by ${input.app} for ${input.chapter}`,
    `About: ${appUrl("/about")} · Privacy notice: ${appUrl("/privacy")}`,
  ];
  return `${message}\n\n--\n${lines.join("\n")}\n`;
}
