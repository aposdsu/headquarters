import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, test, vi } from "vitest";
import { forgetVisitor, posthogBrowserConfig } from "@/lib/posthog";

// The privacy notice says what the app uses cookies for. Each cookie the code
// sets is matched below to the words that cover it, and a new one fails here
// until the notice covers it too. What the sign-in library sets isn't found by
// this: the session, a sign-in waiting for its code, and Google sign-in's own
// check, all covered by "to keep you signed in" and "to connect a Google account".

/** Covers the sign-in library's own, for Google sign-in and a member's calendar. */
const GOOGLE = "to connect a Google account if you ask";
const PAGE = "to remember how you've set up a page";

const COOKIES: Record<string, string> = {
  app_services_list: PAGE,
  app_sidebar: PAGE,
  "events-filters": PAGE,
  "events-show": PAGE,
  "events-summary": PAGE,
  "family-tree-view": PAGE,
  "hq-members-view": PAGE,
};

/** Writes with no name of their own, and why each is fine. */
const UNNAMED: Record<string, string> = {
  "app/(app)/(shell)/events/events-calendar.tsx: d":
    "A day in a map, not a cookie.",
  "lib/events-cookies.ts: ${name}": "A helper; its callers are found instead.",
  "lib/posthog.ts: ${name}": "Deletes PostHog's cookie.",
  "app/session-ended/route.ts: set-cookie":
    "Passes on the sign-in library's own, which end the session.",
};

/** Code that can reach the server's cookies, under whatever name. */
const REACHES_COOKIES =
  /next\/headers|next\/server|\bcookies\b|[cC]ookieStore|CookieStore/;
/** What else in that code has a `set`. */
const NOT_COOKIES = /^(searchParams|params|headers|forwarded)$/;

/** Every cookie name the code writes, as it's written: `NAME`, `"name"` or `${name}`. */
function writtenIn(text: string): string[] {
  const code = text.replace(/^\s*(\/\/|\*|\/\*).*$/gm, "");
  const found: string[] = [];
  for (const [, value] of code.matchAll(
    /document\.cookie\s*=(?!=)\s*([^;\n]+)/g,
  )) {
    // Text that starts with the name: `${NAME}=…` or "name=…". Anything else,
    // such as a helper's answer, is given whole, so it has to be looked at.
    const [, name] = /^[`"'](\$\{\w+\}|[\w-]+)=/.exec(value!) ?? [];
    found.push(!name ? value! : name.startsWith("$") ? name : `"${name}"`);
  }
  for (const [, name] of code.matchAll(/\bsetCookie\(\s*([^,)]+)/g)) {
    found.push(name!);
  }
  if (REACHES_COOKIES.test(code)) {
    for (const [, on, name] of code.matchAll(
      /(\w+)[()\s]*\??\.\s*set\(\s*([^,){]+)/g,
    )) {
      if (!NOT_COOKIES.test(on!)) found.push(name!);
    }
    // As one object, which holds a value too; a database update has columns.
    for (const [, cookie] of code.matchAll(/\.\s*set\(\s*\{([^}]*)\}/g)) {
      const name = /\bname:\s*([^,]+)/.exec(cookie!)?.[1];
      if (name && /\bvalue\b/.test(cookie!)) found.push(name);
    }
  }
  if (/["'`]?set-cookie["'`]?/i.test(code)) found.push("set-cookie");
  return found.map((name) => name.trim());
}

const files = [
  "proxy.ts",
  ...["app", "components", "lib", "server"].flatMap((root) =>
    readdirSync(root, { recursive: true })
      .map((entry) => join(root, String(entry)).replaceAll("\\", "/"))
      .filter((file) => /\.tsx?$/.test(file)),
  ),
].map((file) => ({ file, text: readFileSync(file, "utf8") }));

/** The values of the constants cookies are named by, such as VIEW_COOKIE. */
const named = new Map<string, string[]>();
for (const { text } of files) {
  for (const [, name, value] of text.matchAll(/(\w+) = "([^"]+)"/g)) {
    named.set(name!, [...(named.get(name!) ?? []), value!]);
  }
}

/** The cookies this code names, and the writes whose name can't be read. */
function sorted(code: typeof files) {
  const names = new Set<string>();
  const unnamed = new Set<string>();
  for (const { file, text } of code) {
    for (const name of writtenIn(text)) {
      const constant = /^(?:\$\{)?([A-Z][A-Z_]+)\}?$/.exec(name)?.[1];
      // A constant with no value to be found is listed by its own name.
      const values = constant && named.get(constant);
      if (values) for (const value of values) names.add(value);
      else if (/^["'`][\w-]+["'`]$/.test(name)) names.add(name.slice(1, -1));
      else unnamed.add(`${file}: ${name}`);
    }
  }
  return { names: [...names].sort(), unnamed: [...unnamed].sort() };
}

test("every cookie the app sets is one the privacy notice covers", () => {
  const { names, unnamed } = sorted(files);
  expect(names).toEqual(Object.keys(COOKIES).sort());
  expect(unnamed).toEqual(Object.keys(UNNAMED).sort());
  const notice = readFileSync("content/privacy-notice.md", "utf8");
  expect(notice).toContain(GOOGLE);
  for (const [name, words] of Object.entries(COOKIES)) {
    expect(notice, name).toContain(words);
  }
});

describe("finds a cookie however it's written", () => {
  const server = 'import { cookies } from "next/headers";\n';
  it.each([
    [`${server}(await cookies()).set("fresh", "1");`],
    [`${server}const jar = await cookies();\njar.set("fresh", "1");`],
    [`${server}cookieStore.set({ name: "fresh", value: "1" });`],
    [`${server}response.cookies.set(\n  "fresh",\n  "1",\n);`],
    ['document.cookie = "fresh=1; path=/";'],
    ["document.cookie = `fresh=${value}; path=/`;"],
    ['setCookie("fresh", "1");'],
  ])("%s", (code) => {
    expect(writtenIn(code)).toEqual(['"fresh"']);
  });
  it.each([
    ["document.cookie = serialize(name, value);", "serialize(name, value)"],
    ["document.cookie = ready;", "ready"],
    ["document.cookie =\n  text;", "text"],
    ["document.cookie = `${NAMED_ELSEWHERE}=1`;", "${NAMED_ELSEWHERE}"],
  ])("%s, though its name can't be read", (code, seen) => {
    expect(writtenIn(code)).toEqual([seen]);
    expect(sorted([{ file: "a.ts", text: code }]).unnamed).toEqual([
      `a.ts: ${seen}`,
    ]);
  });
  it("a header, whatever its capitals", () => {
    expect(writtenIn('new Headers({ "Set-Cookie": "fresh=1" })')).toEqual([
      "set-cookie",
    ]);
  });
  it("and nothing else that is set", () => {
    expect(writtenIn(`${server}url.searchParams.set("next", "/");`)).toEqual(
      [],
    );
  });
});

test("PostHog's cookie stays with the app, as the notice says", () => {
  const config = posthogBrowserConfig(
    { VERCEL_ENV: "production", NEXT_PUBLIC_POSTHOG_KEY: "key" },
    { recordVisits: true },
  );
  expect(config?.options.cross_subdomain_cookie).toBe(false);
});

test("signing out drops PostHog's ID, even where PostHog hasn't started", () => {
  const items = new Map([
    ["ph_key_posthog", "{}"],
    ["mine", "1"],
  ]);
  vi.stubGlobal("localStorage", {
    get length() {
      return items.size;
    },
    key: (i: number) => [...items.keys()][i] ?? null,
    removeItem: (key: string) => void items.delete(key),
  });
  const written: string[] = [];
  vi.stubGlobal("document", {
    get cookie() {
      return "app_sidebar=open; ph_key_posthog=%7B%7D";
    },
    set cookie(value: string) {
      written.push(value);
    },
  });
  forgetVisitor();
  vi.unstubAllGlobals();
  expect([...items.keys()]).toEqual(["mine"]);
  expect(written).toEqual(["ph_key_posthog=; path=/; max-age=0"]);
});
