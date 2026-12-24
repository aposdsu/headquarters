// The menu's groups and the way back (server/menu.ts).

import { describe, expect, it } from "vitest";
import {
  buildMenu,
  isSignedInPath,
  parentOf,
  type MenuAccess,
} from "../../server/menu.ts";
import type { Permission } from "../../server/permissions/list.ts";

const member = (
  permissions: Permission[] = [],
  extra: Partial<MenuAccess> = {},
): MenuAccess => ({
  isAdmin: false,
  can: (p) => permissions.includes(p),
  isOn: () => true,
  ...extra,
});

const labels = (access: MenuAccess) =>
  buildMenu(access).map((g) => [g.heading, g.items.map((i) => i.label)]);

describe("buildMenu", () => {
  it("gives a member with no permissions the top group and Chapter only", () => {
    expect(labels(member())).toEqual([
      [null, ["Home", "Events", "Requirements", "What I owe", "Messages"]],
      [
        "Chapter",
        [
          "Members",
          "Leaderboards",
          "Shared files",
          "Announcements",
          "Blog",
          "Store",
        ],
      ],
    ]);
  });

  it("shows an Officer page for any one of its permissions", () => {
    expect(labels(member(["manage-dues-and-fees"]))[2]).toEqual([
      "Officer",
      ["Money"],
    ]);
  });

  it("counts a permission toward a page only while its own feature is on", () => {
    const ledgerOnly = (on: boolean) =>
      labels(
        member(["manage-the-ledger"], { isOn: (f) => on || f !== "ledger" }),
      )[2];
    expect(ledgerOnly(true)).toEqual(["Officer", ["Money"]]);
    expect(ledgerOnly(false)).toBeUndefined();
  });

  it("hides a page whose feature is off for the member", () => {
    const editor = member([], {
      editsCalendars: true,
      isOn: (f) => f !== "calendar-reading",
    });
    expect(labels(editor)[2]).toEqual(["Officer", ["Closing queue"]]);
  });

  it("shows Closing queue and Free time to a calendar's editors", () => {
    expect(labels(member([], { editsCalendars: true }))[2]).toEqual([
      "Officer",
      ["Closing queue", "Free time"],
    ]);
    expect(labels(member())[2]?.[0]).not.toBe("Officer");
  });

  it("shows the Setup checklist to admins only", () => {
    const all = (p: Permission) => Boolean(p);
    expect(labels(member([], { can: all })).at(-1)).toEqual([
      "Admin",
      ["Permissions", "Audit log"],
    ]);
    expect(labels(member([], { can: all, isAdmin: true })).at(-1)).toEqual([
      "Admin",
      ["Permissions", "Audit log", "Setup checklist"],
    ]);
  });
});

describe("Message reports in the menu", () => {
  const officer = (extra: Partial<MenuAccess>) =>
    labels(member(["manage-groups-and-positions"], extra))[2]?.[1];

  it("is last in the Officer group for admins and the executive board", () => {
    for (const who of [{ isAdmin: true }, { onExecutiveBoard: true }])
      expect(officer(who)?.at(-1)).toBe("Message reports");
  });

  it("isn't there for anyone else, whatever permissions they have, or while Messages is off", () => {
    expect(labels(member([], { can: () => true })).flat(2)).not.toContain(
      "Message reports",
    );
    expect(
      officer({ onExecutiveBoard: true, isOn: (f) => f !== "messages" }),
    ).not.toContain("Message reports");
  });
});

describe("parentOf", () => {
  const menu = buildMenu(member(["post-announcements"]));

  it("gives top-level pages no way back", () => {
    for (const path of ["/", "/events", "/notifications", "/settings"]) {
      expect(parentOf(path, menu)).toBeNull();
    }
    expect(parentOf("/announcements/manage", menu)).toBeNull();
  });

  it("names the nearest top-level page above a page", () => {
    expect(parentOf("/members/tree", menu)).toMatchObject({
      label: "Members",
      href: "/members",
    });
    expect(parentOf("/announcements/manage/new", menu)?.label).toBe(
      "Manage announcements",
    );
    expect(parentOf("/settings/account", menu)?.label).toBe("Settings");
  });

  it("names a Settings group above its form page", () => {
    expect(parentOf("/settings/account/password", menu)).toMatchObject({
      label: "Account",
      href: "/settings/account",
    });
    expect(parentOf("/settings/chapter/calendars/new", menu)).toMatchObject({
      label: "Calendars",
      href: "/settings/chapter/calendars",
    });
  });
});

describe("isSignedInPath", () => {
  it("covers menu pages and the pages below them, whoever may see them", () => {
    for (const path of [
      "/tasks",
      "/members/tree",
      "/admin/audit",
      "/settings",
      "/menu",
    ]) {
      expect(isSignedInPath(path), path).toBe(true);
    }
  });

  it("leaves out home, the public pages and look-alike addresses", () => {
    for (const path of [
      "/",
      "/sign-in",
      "/about",
      "/privacy",
      "/health",
      "/tasksx",
      // The system admin signs in under /system; the system gate decides those.
      "/system",
      "/system/sign-in",
    ]) {
      expect(isSignedInPath(path), path).toBe(false);
    }
  });
});
