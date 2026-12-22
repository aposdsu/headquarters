import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import type { Shell } from "@/app/(app)/_shell/load.ts";
import { ShellProvider, useCurrentHref } from "@/app/(app)/_shell/nav.tsx";

let pathname = "/";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

function current(path: string) {
  pathname = path;
  const items = ["/members", "/members/manage"].map((href) => ({ href }));
  const shell = { menu: [{ items }] } as unknown as Shell;
  const Current = () => useCurrentHref();
  return renderToStaticMarkup(
    createElement(
      ShellProvider,
      { shell } as Parameters<typeof ShellProvider>[0],
      createElement(Current),
    ),
  );
}

it.each(["manage", "invitations", "removed", "import", "update"])(
  "marks Membership as the current page on /members/%s",
  (page) => {
    expect(current(`/members/${page}`)).toBe("/members/manage");
  },
);

it("marks Members on a member's own page", () => {
  expect(current("/members/f028bb05")).toBe("/members");
});
