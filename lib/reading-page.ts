import { readFileSync } from "node:fs";
import path from "node:path";
import { fullAppName } from "./app-name.ts";

// The reading pages (/about, /privacy, /help) are built from the approved text
// in content/ when the app is built, so they're static and never touch the
// database. The chapter's details come from the environment, never the code.

// ponytail: handles only the Markdown the content files use (headings,
// paragraphs, - and 1. lists, tables, links, **bold**, `code`, and `{#id}` after
// a heading to name its anchor). Swap for a Markdown package if the content
// outgrows it.

const escape = (s: string) =>
  s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

// GitHub's heading anchors, so links such as
// /privacy#your-google-calendar-if-you-connect-it keep working. A heading can
// name its own anchor (`## Tasks {#tasks}`), so links to it survive a change to
// its words.
const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/\s/g, "-");

function inline(text: string): string {
  return escape(text)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>');
}

const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((c) => inline(c.trim()));

const LIST = /^(- |\d+\. )/;
const BLOCK_START = /^(#{1,3} |\||- |\d+\. )/;

// A note to the people who edit the text, not part of it.
const COMMENT = /[ \t]*<!--[\s\S]*?-->[ \t]*/g;

// Text about Messages, between these two lines, is only there with its switch
// on. The marker lines go either way, so a list or table stays in one piece.
const MESSAGES = /^<!-- messages -->\r?\n([\s\S]*?)^<!-- \/messages -->\r?\n/gm;

export function markdownToHtml(md: string): string {
  const lines = md.replace(COMMENT, " ").split(/\r?\n/);
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const heading = /^(#{1,3}) (.*?)(?: \{#([\w-]+)\})?$/.exec(line);
    if (!line.trim()) {
      i++;
    } else if (heading) {
      const n = heading[1].length;
      const id = heading[3] ?? slug(heading[2]);
      out.push(`<h${n} id="${id}">${inline(heading[2])}</h${n}>`);
      i++;
    } else if (line.startsWith("|")) {
      const rows: string[] = [];
      while (lines[i]?.startsWith("|")) rows.push(lines[i++]);
      const [head, , ...body] = rows; // the second row is the --- divider
      const th = cells(head).map((c) => `<th scope="col">${c}</th>`);
      const trs = body.map(
        (r) =>
          `<tr>${cells(r)
            .map((c) => `<td>${c}</td>`)
            .join("")}</tr>`,
      );
      out.push(
        `<table><thead><tr>${th.join("")}</tr></thead><tbody>${trs.join("")}</tbody></table>`,
      );
    } else if (LIST.test(line)) {
      const marker = line.startsWith("- ") ? /^- / : /^\d+\. /;
      const tag = line.startsWith("- ") ? "ul" : "ol";
      const items: string[] = [];
      while (lines[i] !== undefined && marker.test(lines[i]))
        items.push(`<li>${inline(lines[i++].replace(LIST, ""))}</li>`);
      out.push(`<${tag}>${items.join("")}</${tag}>`);
    } else {
      const para = [line];
      i++;
      while (lines[i]?.trim() && !BLOCK_START.test(lines[i]))
        para.push(lines[i++]);
      out.push(`<p>${inline(para.join(" "))}</p>`);
    }
  }
  return out.join("\n");
}

export type ReadingPage = {
  appName: string;
  title: string;
  html: string;
  footerHtml: string;
};

/**
 * The app's name on pages built without the database (the reading pages and
 * the sign-in screens), from CHAPTER_NAME when the app is built.
 */
export function staticAppName(
  env: Record<string, string | undefined> = process.env,
): string {
  return fullAppName(env.CHAPTER_NAME ?? "[Chapter name]");
}

export function readingPage(
  file: "about-page.md" | "privacy-notice.md" | "help-page.md",
  env: Record<string, string | undefined> = process.env,
  messages = false,
): ReadingPage {
  const name = env.CHAPTER_NAME;
  const contact = env.CHAPTER_CONTACT_EMAIL;
  // The live site must never show "[contact address]" to Google's reviewers.
  if (env.VERCEL_ENV === "production" && !(name && contact))
    throw new Error(
      "Set CHAPTER_NAME and CHAPTER_CONTACT_EMAIL in Vercel's Production environment variables to build the About page and privacy notice.",
    );

  let md = readFileSync(path.join(process.cwd(), "content", file), "utf8");
  md = md.replace(MESSAGES, messages ? "$1" : "");
  md = md.replaceAll("[App name]", staticAppName(env));
  if (contact)
    md = md.replaceAll("[contact address]", `[${contact}](mailto:${contact})`);
  const [body, footer = ""] = md.split("<!-- Footer -->");

  return {
    appName: staticAppName(env),
    title: /^# (.*?)(?: \{#[\w-]+\})?$/m.exec(body)?.[1] ?? "",
    html: markdownToHtml(body),
    footerHtml: markdownToHtml(footer),
  };
}
