import { globSync } from "node:fs";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import type { Shell } from "@/app/(app)/_shell/load.ts";
import { ShellProvider } from "@/app/(app)/_shell/nav.tsx";
import ShellPageFailed from "@/app/(app)/(shell)/error.tsx";
import BlogFailed from "@/app/(app)/(shell)/blog/error.tsx";
import FreeTimeFailed from "@/app/(app)/(shell)/free-time/error.tsx";
import SettingsFailed from "@/app/(app)/(shell)/settings/error.tsx";
import SystemPageFailed from "@/app/(app)/system/error.tsx";
import AppFailed from "@/app/error.tsx";
import WholeAppFailed from "@/app/global-error.tsx";

// What shows in place of a page that failed, at each level it can be caught,
// and that every error page tells error tracking what it caught.

let pathname = "/";
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => pathname,
}));
// Rendered to text, a page's effects never run, so what it hands over is noted
// here instead.
const reported = vi.hoisted(() => [] as unknown[]);
vi.mock("@/lib/report-caught-error", async (original) => ({
  ...(await original<typeof import("@/lib/report-caught-error")>()),
  useReportCaughtError: (error: unknown) => void reported.push(error),
}));
beforeEach(() => void reported.splice(0));

const CONNECTION =
  "HQ couldn’t load this page. Check your connection and try again.";
const OWN_FAULT = "Something went wrong on this page. Reload it to try again.";

/** The server's errors reach the browser with a digest. */
const fromServer = Object.assign(new Error("secret detail"), {
  digest: "1234",
});
const inBrowser = new Error("secret detail");

type Failed = ComponentType<{ error: unknown; retry: () => void }>;
const draw = (Page: Failed, error: unknown) =>
  createElement(Page, { error, retry() {} });

/** The page as it stands inside the shell at this address. */
function inShell(Page: Failed, path: string, error: unknown = fromServer) {
  pathname = path;
  const shell = {
    menu: [
      {
        heading: null,
        items: [
          { label: "Home", href: "/", icon: "house" },
          { label: "Announcements", href: "/announcements", icon: "bell" },
          { label: "System", href: "/system", icon: "gauge" },
        ],
      },
    ],
    testing: [],
  } as unknown as Shell;
  return renderToStaticMarkup(
    createElement(
      ShellProvider,
      { shell } as Parameters<typeof ShellProvider>[0],
      draw(Page, error),
    ),
  );
}

const heading = (html: string) => /<h1[^>]*>([^<]*)<\/h1>/.exec(html)?.[1];

it.each([
  [ShellPageFailed, "/", "Home"],
  [ShellPageFailed, "/announcements", "Announcements"],
  [ShellPageFailed, "/notifications", "Notifications"],
  [ShellPageFailed, "/settings", "Settings"],
  // Its own name isn't known, and the way back above it says where it is.
  [ShellPageFailed, "/announcements/manage/new", "Something went wrong"],
  [SystemPageFailed, "/system", "System"],
  [BlogFailed, "/blog", "Blog"],
] as const)("names the page that failed: %#, %s", (Page, path, title) => {
  const html = inShell(Page, path);
  expect(heading(html)).toBe(title);
  expect(html).not.toContain("secret detail");
});

it.each([
  ["on the server", fromServer],
  ["in the browser", inBrowser],
])("says HQ's own fault, %s, is not the connection's", (_, error) => {
  const html = inShell(BlogFailed, "/blog", error);
  expect(html).toContain(OWN_FAULT);
  expect(html).toContain("Reload page");
  expect(html).not.toContain("connection");
});

const named = (name: string, message: string) =>
  Object.assign(new Error(message), { name });

it.each([
  new TypeError("Failed to fetch"),
  new TypeError("Failed to fetch (hq.example.org)"),
  new TypeError("NetworkError when attempting to fetch resource."),
  new TypeError("Load failed"),
  named("TimeoutError", "signal timed out"),
])("says to check the connection when HQ couldn't be reached: %s", (error) => {
  const html = inShell(BlogFailed, "/blog", error);
  expect(html).toContain(CONNECTION);
  expect(html).toContain("Try again");
});

it.each([
  new TypeError("Cannot read properties of undefined (reading 'fetchedAt')"),
  new TypeError("network is not a function"),
  // A new version of HQ took the old one's files away.
  named("ChunkLoadError", "Loading chunk 12 failed."),
])("never blames the connection for HQ's own fault: %s", (error) => {
  expect(inShell(BlogFailed, "/blog", error)).toContain(OWN_FAULT);
});

it("says to check the connection when a file of HQ's didn't load offline", () => {
  vi.stubGlobal("navigator", { onLine: false });
  const html = inShell(
    BlogFailed,
    "/blog",
    named("ChunkLoadError", "Loading chunk 12 failed."),
  );
  vi.unstubAllGlobals();
  expect(html).toContain(CONNECTION);
});

it("keeps a screen's own words for what didn't load", () => {
  const html = inShell(FreeTimeFailed, "/free-time");
  expect(html).toContain("Couldn’t load free time.");
  expect(html).toContain("Try again");
});

it("shows a failed Settings page inside Settings, which has the title", () => {
  const html = inShell(SettingsFailed, "/settings/chapter/terms");
  expect(html).toContain(OWN_FAULT);
  expect(heading(html)).toBeUndefined();
});

it.each([
  ["what's around every page", AppFailed],
  ["the whole document", WholeAppFailed],
] as const)("says so plainly when %s failed", (_, Page) => {
  const html = renderToStaticMarkup(draw(Page, fromServer));
  expect(html).toContain("<title>Something went wrong</title>");
  expect(heading(html)).toBe("Something went wrong");
  expect(html).toContain(
    "Reload HQ to try again. If it keeps happening, tell an officer.",
  );
  expect(html).toContain("Reload HQ</button>");
  expect(html).not.toContain("secret detail");
});

it("gives the whole document its language", () => {
  expect(renderToStaticMarkup(draw(WholeAppFailed, fromServer))).toMatch(
    /^<html lang="en"/,
  );
});

// A browser error that an error page catches reaches error tracking only when
// the page reports it, so one that doesn't hides every fault behind it.
it.each(globSync("app/**/{error,global-error}.tsx"))(
  "%s reports the error it caught, and never shows it",
  async (file) => {
    const { default: Page } = (await import(
      /* @vite-ignore */ `../../${file.replaceAll("\\", "/")}`
    )) as { default: Failed };
    const html = inShell(Page, "/", inBrowser);
    expect(
      reported,
      "make it with pageFailed or errorPage (app/(app)/_shell/failed.tsx)",
    ).toEqual([inBrowser]);
    expect(html).not.toContain("secret detail");
  },
);
