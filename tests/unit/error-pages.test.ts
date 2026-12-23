import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Shell } from "@/app/(app)/_shell/load.ts";
import { ShellProvider } from "@/app/(app)/_shell/nav.tsx";
import ShellPageFailed from "@/app/(app)/(shell)/error.tsx";
import SettingsFailed from "@/app/(app)/(shell)/settings/error.tsx";
import SystemPageFailed from "@/app/(app)/system/error.tsx";
import AppFailed from "@/app/error.tsx";
import WholeAppFailed from "@/app/global-error.tsx";

// What shows in place of a page that failed, at each level it can be caught.

let pathname = "/";
vi.mock("next/navigation", async (original) => ({
  ...(await original<typeof import("next/navigation")>()),
  usePathname: () => pathname,
}));

const PAGE_FAILED =
  "HQ couldn’t load this page. Check your connection and try again.";

type Failed = ComponentType<{ error: unknown; retry: () => void }>;
const draw = (Page: Failed) =>
  createElement(Page, { error: new Error("secret detail"), retry() {} });

/** The page as it stands inside the shell at this address. */
function inShell(Page: Failed, path: string) {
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
      draw(Page),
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
] as const)(
  "names the page that failed and offers to try again: %#, %s",
  (Page, path, title) => {
    const html = inShell(Page, path);
    expect(heading(html)).toBe(title);
    expect(html).toContain(PAGE_FAILED);
    expect(html).toContain("Try again");
    expect(html).not.toContain("secret detail");
  },
);

it("shows a failed Settings page inside Settings, which has the title", () => {
  const html = inShell(SettingsFailed, "/settings/chapter/terms");
  expect(html).toContain(PAGE_FAILED);
  expect(html).toContain("Try again");
  expect(heading(html)).toBeUndefined();
});

it.each([
  ["what's around every page", AppFailed],
  ["the whole document", WholeAppFailed],
] as const)("says so plainly when %s failed", (_, Page) => {
  const html = renderToStaticMarkup(draw(Page));
  expect(html).toContain("<title>Something went wrong</title>");
  expect(heading(html)).toBe("Something went wrong");
  expect(html).toContain(
    "Reload HQ to try again. If it keeps happening, tell an officer.",
  );
  expect(html).toContain("Reload HQ</button>");
  expect(html).not.toContain("secret detail");
});

it("gives the whole document its language", () => {
  expect(renderToStaticMarkup(draw(WholeAppFailed))).toMatch(
    /^<html lang="en"/,
  );
});
