// Acceptance tests for the chapter settings screen and the menu,
// server side: the menu settings, buildMenu with them, the menu actions, and
// the logo action. Vitest + PGlite (+ the fake R2 in support/fake-r2.ts). The screens
// are in chapter-settings.spec.ts (Playwright). Hiding, moving and links
// are tested here, not in the browser, because every e2e spec shares one
// seeded database and shell-navigation.spec.ts asserts the exact menu.
//
// Menu names are the ones in server/menu.ts. Pages are identified by their
// href.
//
// The interface these tests build to:
//   server/menu-settings.ts    getMenuSettings(db) -> { order: string[]; hidden: string[];
//                              links: { id; name; url }[] }
//   server/menu.ts             buildMenu(access, settings?) applies order and hidden within
//                              groups; a last group headed "Links" with items
//                              { label, href: url, icon: "external-link", external: true },
//                              none while there are no links; Admin never affected
//   server/actions/menu.ts     setMenuPageShown, moveMenuPage, addMenuLink (data { id }),
//                              editMenuLink, moveMenuLink, removeMenuLink: permission
//                              "change-the-menu", behind the "chapter-setup" feature switch
//   server/actions/chapter-settings.ts  setChapterLogo({ fileId: string | null }):
//                              permission "change-chapter-settings"
//
// Manual checks left out (not automatable yet):
//   - Hiding a page also takes its home block off the home page (no home blocks yet).
//   - Drag and drop reordering with the mouse and with the keyboard on the handle.
//   - A non-square logo shows "Your logo isn't square, so HQ fits it inside the
//     square." and the saved file is a 512 x 512 PNG with transparent edges
//     (the e2e server has no R2).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { deflateSync } from "node:zlib";
import { deleteQueuedObjects, failSaves } from "../support/stored-objects.ts";
import { createFakeR2 } from "./support/fake-r2.ts";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  close: () => Promise<void>;
};

// The e2e run sets APP_SWITCHES=on, which overrides the switch table; clear it
// so the switch states these tests set up are the real ones.
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});

const open: Opened[] = [];
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/clock.ts")).unpinClock();
    (await load("@root/server/storage/client.ts")).resetStorage();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const SWITCH = "chapter-setup";
const URL_ERROR = "Enter an address that starts with https:// or http://.";
const NAME_ERROR = "Keep the name to 30 characters or fewer.";

// ---- PNG bytes: a real header (signature + IHDR) padded to a size ---------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (const b of bytes) c = CRC_TABLE[(c ^ b) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
  return out;
}
/** A valid PNG, width x height, 8-bit RGBA, all transparent. */
function png(width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13);
  const v = new DataView(ihdr.buffer);
  v.setUint32(0, width);
  v.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array((width * 4 + 1) * height); // zeros compress to little
  const parts = [
    Uint8Array.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", new Uint8Array(0)),
  ];
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// ---- the world ------------------------------------------------------------

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(PINNED);
  const fake = createFakeR2({ now: () => clock.now() });
  (await load("@root/server/storage/client.ts")).setStorage(fake.storage);

  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  let n = 0;
  const member = () =>
    insert(s.members, {
      firstName: "Test",
      lastName: `Person${++n}`,
      email: `person${n}@example.test`,
    });
  const admin = async () => {
    const m = await member();
    await insert(s.admins, { memberId: m.id });
    return m;
  };
  const grantedOnly = async (...permissions: string[]) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role ${m.id}` });
    for (const permission of permissions) {
      await insert(s.rolePermissions, { roleId: role.id, permission });
    }
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const switchState = (state: string) =>
    insert(s.featureSwitches, { name: SWITCH, state });
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as { [key: string]: unknown }[];

  const menuActions = await load("@root/server/actions/menu.ts");
  const { getMenuSettings } = await load("@root/server/menu-settings.ts");
  const { buildMenu } = await load("@root/server/menu.ts");
  const chapter = await load("@root/server/actions/chapter-settings.ts");
  const files = await load("@root/server/actions/files.ts");
  const { getChapterSettings } = await load("@root/server/chapter-settings.ts");

  /** The menu an all-seeing admin gets, with the saved menu settings. */
  const menuNow = async () =>
    buildMenu(
      { isAdmin: true, can: () => true, isOn: () => true },
      await getMenuSettings(db),
    ) as {
      heading: string | null;
      items: {
        label: string;
        href: string;
        icon: string;
        external?: boolean;
      }[];
    }[];
  const hrefsIn = async (heading: string | null) =>
    (await menuNow())
      .find((g) => g.heading === heading)
      ?.items.map((i) => i.href);

  /** A confirmed upload of these bytes as the chapter logo, by this member. */
  const uploadLogo = async (
    actor: { memberId: string },
    bytes: Uint8Array,
    over: { kind?: string; contentType?: string } = {},
  ) => {
    const r = await files.requestUpload(db, actor, {
      kind: over.kind ?? "logo",
      contentType: over.contentType ?? "image/png",
      size: bytes.length,
      belongsToType: "chapter-settings",
      belongsToId: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const put = await fake.storage.fetch(r.data.url, {
      method: "PUT",
      headers: { "Content-Type": over.contentType ?? "image/png" },
      body: bytes as unknown as BodyInit,
    });
    expect(put.status).toBe(200);
    return r.data.fileId as string;
  };
  const confirmed = async (
    actor: { memberId: string },
    bytes: Uint8Array,
    over: { kind?: string; contentType?: string } = {},
  ) => {
    const fileId = await uploadLogo(actor, bytes, over);
    expect((await files.confirmUpload(db, actor, { fileId })).ok).toBe(true);
    const row = (await db.select().from(s.storedFiles)).find(
      (f: { id: string }) => f.id === fileId,
    );
    return { fileId, key: row.key as string };
  };

  return {
    ...t,
    s,
    fake,
    menuActions,
    getMenuSettings,
    buildMenu,
    chapter,
    getChapterSettings,
    admin,
    grantedOnly,
    switchState,
    auditRows,
    menuNow,
    hrefsIn,
    uploadLogo,
    confirmed,
    member,
  };
}

/** A world with the switch on and a member who can change the menu. */
async function menuWorld() {
  const w = await world();
  await w.switchState("everyone");
  const me = await w.grantedOnly("change-the-menu");
  return { ...w, me, actor: { memberId: me.id } };
}

// ---------------------------------------------------------------------------

describe("buildMenu with the chapter's menu settings", () => {
  const all = { isAdmin: true, can: () => true, isOn: () => true };
  const none = { order: [], hidden: [], links: [] };

  it("Confirm the menu is unchanged without settings or with empty ones, and has no Links group", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const plain = buildMenu(all);
    expect(buildMenu(all, none)).toEqual(plain);
    expect(plain.map((g: { heading: string | null }) => g.heading)).toEqual([
      null,
      "Chapter",
      "Officer",
      "Admin",
    ]);
  });

  it("Confirm hidden pages leave the menu, and the order moves pages only within their group", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const menu = buildMenu(all, {
      order: ["/store", "/members"], // Store before Members; both are Chapter pages
      hidden: ["/leaderboards", "/money"],
      links: [],
    });
    const group = (h: string | null) =>
      menu
        .find((g: { heading: string | null }) => g.heading === h)
        .items.map((i: { href: string }) => i.href);
    const chapter = group("Chapter");
    expect(chapter).not.toContain("/leaderboards");
    expect(chapter.indexOf("/store")).toBeLessThan(chapter.indexOf("/members"));
    expect(group("Officer")).not.toContain("/money");
    expect(group(null)).toEqual([
      "/",
      "/events",
      "/tasks",
      "/owe",
      "/messages",
    ]);
  });

  it("Confirm an order that lists a page of another group never moves it there", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const menu = buildMenu(all, {
      order: ["/store", "/events"],
      hidden: [],
      links: [],
    });
    const chapter = menu.find(
      (g: { heading: string | null }) => g.heading === "Chapter",
    );
    const top = menu.find(
      (g: { heading: string | null }) => g.heading === null,
    );
    expect(chapter.items.map((i: { href: string }) => i.href)).not.toContain(
      "/events",
    );
    expect(top.items.map((i: { href: string }) => i.href)).not.toContain(
      "/store",
    );
  });

  it("Confirm the Admin group is never hidden or reordered by the settings", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const admin = (m: { heading: string | null }[]) =>
      m.find((g) => g.heading === "Admin");
    const settings = {
      order: ["/setup", "/audit", "/permissions"],
      hidden: ["/permissions", "/admin/audit", "/setup"],
      links: [],
    };
    expect(admin(buildMenu(all, settings))).toEqual(admin(buildMenu(all)));
  });

  it("Confirm links come last, under Links, each opening in a new tab with the external-link icon", async () => {
    const { buildMenu } = await load("@root/server/menu.ts");
    const menu = buildMenu(all, {
      order: [],
      hidden: [],
      links: [
        { id: "a", name: "Discord", url: "https://discord.gg/x" },
        { id: "b", name: "Drive", url: "http://example.test/drive" },
      ],
    });
    const last = menu[menu.length - 1];
    expect(last.heading).toBe("Links");
    expect(last.items).toEqual([
      {
        label: "Discord",
        href: "https://discord.gg/x",
        icon: "external-link",
        external: true,
      },
      {
        label: "Drive",
        href: "http://example.test/drive",
        icon: "external-link",
        external: true,
      },
    ]);
    expect(
      menu.filter((g: { heading: string | null }) => g.heading === "Links"),
    ).toHaveLength(1);
  });
});

describe("Showing and hiding pages", () => {
  it("Confirm hiding a page takes it out of everyone's menu, showing it brings it back, and each is audited", async () => {
    const w = await menuWorld();
    expect(await w.hrefsIn("Chapter")).toContain("/store");

    const hid = await w.menuActions.setMenuPageShown(w.db, w.actor, {
      href: "/store",
      shown: false,
    });
    expect(hid.ok, JSON.stringify(hid)).toBe(true);
    expect((await w.getMenuSettings(w.db)).hidden).toEqual(["/store"]);
    expect(await w.hrefsIn("Chapter")).not.toContain("/store");

    const shown = await w.menuActions.setMenuPageShown(w.db, w.actor, {
      href: "/store",
      shown: true,
    });
    expect(shown.ok).toBe(true);
    expect((await w.getMenuSettings(w.db)).hidden).toEqual([]);
    expect(await w.hrefsIn("Chapter")).toContain("/store");

    const rows = await w.auditRows();
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({ actorMemberId: w.me.id });
  });

  it("Confirm Home, Membership and Groups and positions can't be hidden", async () => {
    const w = await menuWorld();
    for (const href of ["/", "/membership", "/groups"]) {
      const r = await w.menuActions.setMenuPageShown(w.db, w.actor, {
        href,
        shown: false,
      });
      expect(r.ok, `${href} stays shown`).toBe(false);
      expect(r.error).toBe("invalid-input");
    }
    expect((await w.getMenuSettings(w.db)).hidden).toEqual([]);
    expect(await w.auditRows()).toHaveLength(0);
  });

  it("Confirm an Admin page or an address that isn't a menu page can't be named", async () => {
    const w = await menuWorld();
    for (const href of [
      "/permissions",
      "/admin/audit",
      "/setup",
      "/nowhere",
      "https://example.test",
    ]) {
      for (const shown of [false, true]) {
        const r = await w.menuActions.setMenuPageShown(w.db, w.actor, {
          href,
          shown,
        });
        expect(r.ok, href).toBe(false);
        expect(r.error, href).toBe("invalid-input");
      }
      const m = await w.menuActions.moveMenuPage(w.db, w.actor, {
        href,
        direction: "up",
      });
      expect(m.error, `moving ${href}`).toBe("invalid-input");
    }
  });
});

describe("Moving pages within their group", () => {
  it("Confirm moving a page up or down changes its place in the menu for everyone and is audited", async () => {
    const w = await menuWorld();
    const before = (await w.hrefsIn("Chapter"))!;
    expect(before.indexOf("/store")).toBe(before.length - 1);

    const up = await w.menuActions.moveMenuPage(w.db, w.actor, {
      href: "/store",
      direction: "up",
    });
    expect(up.ok, JSON.stringify(up)).toBe(true);
    const after = (await w.hrefsIn("Chapter"))!;
    expect(after.indexOf("/store")).toBe(before.indexOf("/store") - 1);
    expect([...after].sort()).toEqual([...before].sort());

    const down = await w.menuActions.moveMenuPage(w.db, w.actor, {
      href: "/store",
      direction: "down",
    });
    expect(down.ok).toBe(true);
    expect(await w.hrefsIn("Chapter")).toEqual(before);
    expect(await w.auditRows()).toHaveLength(2);
  });

  it("Confirm moving a page up its group puts it among the pages right after Home, which are the phone tabs", async () => {
    const w = await menuWorld();
    // Home, Events, Requirements, What I owe: What I owe up twice is the first tab.
    for (let i = 0; i < 2; i++) {
      const r = await w.menuActions.moveMenuPage(w.db, w.actor, {
        href: "/owe",
        direction: "up",
      });
      expect(r.ok).toBe(true);
    }
    expect(await w.hrefsIn(null)).toEqual([
      "/",
      "/owe",
      "/events",
      "/tasks",
      "/messages",
    ]);
  });

  it("Confirm Home can't be moved and nothing can move above Home", async () => {
    const w = await menuWorld();
    for (const direction of ["up", "down"]) {
      const r = await w.menuActions.moveMenuPage(w.db, w.actor, {
        href: "/",
        direction,
      });
      expect(r.error, `Home ${direction}`).toBe("invalid-input");
    }
    const above = await w.menuActions.moveMenuPage(w.db, w.actor, {
      href: "/events",
      direction: "up",
    });
    expect(above.error).toBe("invalid-input");
    expect(await w.hrefsIn(null)).toEqual([
      "/",
      "/events",
      "/tasks",
      "/owe",
      "/messages",
    ]);
  });

  it("Confirm a page can't move past the end of its group or into another group", async () => {
    const w = await menuWorld();
    const store = await w.menuActions.moveMenuPage(w.db, w.actor, {
      href: "/store",
      direction: "down",
    });
    expect(store.error).toBe("invalid-input");
    const members = await w.menuActions.moveMenuPage(w.db, w.actor, {
      href: "/members",
      direction: "up",
    });
    expect(members.error).toBe("invalid-input");
    const reports = await w.menuActions.moveMenuPage(w.db, w.actor, {
      href: "/message-reports",
      direction: "down",
    });
    expect(reports.error).toBe("invalid-input");
  });

  it("Confirm Membership and Groups and positions can move though they can't be hidden", async () => {
    const w = await menuWorld();
    const before = (await w.hrefsIn("Officer"))!;
    const r = await w.menuActions.moveMenuPage(w.db, w.actor, {
      href: "/groups",
      direction: "up",
    });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const after = (await w.hrefsIn("Officer"))!;
    expect(after.indexOf("/groups")).toBe(before.indexOf("/groups") - 1);
  });
});

describe("The chapter's links", () => {
  it("Confirm an added link shows last in everyone's menu under Links, and a menu with none has no Links group", async () => {
    const w = await menuWorld();
    expect(await w.hrefsIn("Links")).toBeUndefined();

    const added = await w.menuActions.addMenuLink(w.db, w.actor, {
      name: "Discord",
      url: "https://discord.gg/apo",
    });
    expect(added.ok, JSON.stringify(added)).toBe(true);
    expect(typeof added.data.id).toBe("string");

    const settings = await w.getMenuSettings(w.db);
    expect(settings.links).toEqual([
      { id: added.data.id, name: "Discord", url: "https://discord.gg/apo" },
    ]);
    const menu = await w.menuNow();
    expect(menu[menu.length - 1]).toEqual({
      heading: "Links",
      items: [
        {
          label: "Discord",
          href: "https://discord.gg/apo",
          icon: "external-link",
          external: true,
        },
      ],
    });
    expect(await w.auditRows()).toHaveLength(1);
  });

  it("Confirm sending the same link twice adds it once, logged once", async () => {
    const w = await menuWorld();
    const input = {
      id: "7a3f2d10-8c4e-4b19-a6d2-9e1f0b5c2a44",
      name: "Discord",
      url: "https://discord.gg/apo",
    };
    for (const send of [1, 2]) {
      const r = await w.menuActions.addMenuLink(w.db, w.actor, input);
      expect(r.ok, `send ${send}: ${JSON.stringify(r)}`).toBe(true);
    }
    expect((await w.getMenuSettings(w.db)).links).toEqual([input]);
    expect(await w.auditRows()).toHaveLength(1);
  });

  it("Confirm a link can be edited, moved and removed, and the menu follows each change", async () => {
    const w = await menuWorld();
    const a = (
      await w.menuActions.addMenuLink(w.db, w.actor, {
        name: "Discord",
        url: "https://discord.gg/apo",
      })
    ).data.id;
    const b = (
      await w.menuActions.addMenuLink(w.db, w.actor, {
        name: "Drive",
        url: "http://example.test/drive",
      })
    ).data.id;
    const names = async () =>
      (await w.getMenuSettings(w.db)).links.map(
        (l: { name: string }) => l.name,
      );
    expect(await names()).toEqual(["Discord", "Drive"]);

    const edit = await w.menuActions.editMenuLink(w.db, w.actor, {
      id: a,
      name: "Chat",
      url: "https://chat.example.test",
    });
    expect(edit.ok, JSON.stringify(edit)).toBe(true);
    expect(await names()).toEqual(["Chat", "Drive"]);
    expect((await w.hrefsIn("Links"))![0]).toBe("https://chat.example.test");

    expect(
      (
        await w.menuActions.moveMenuLink(w.db, w.actor, {
          id: b,
          direction: "up",
        })
      ).ok,
    ).toBe(true);
    expect(await names()).toEqual(["Drive", "Chat"]);
    // The first can't go up and the last can't go down.
    expect(
      (
        await w.menuActions.moveMenuLink(w.db, w.actor, {
          id: b,
          direction: "up",
        })
      ).error,
    ).toBe("invalid-input");
    expect(
      (
        await w.menuActions.moveMenuLink(w.db, w.actor, {
          id: a,
          direction: "down",
        })
      ).error,
    ).toBe("invalid-input");

    expect(
      (await w.menuActions.removeMenuLink(w.db, w.actor, { id: b })).ok,
    ).toBe(true);
    expect(await names()).toEqual(["Chat"]);
    expect(
      (await w.menuActions.removeMenuLink(w.db, w.actor, { id: a })).ok,
    ).toBe(true);
    expect((await w.getMenuSettings(w.db)).links).toEqual([]);
    expect(await w.hrefsIn("Links")).toBeUndefined();
  });

  it("Confirm a link name over 30 characters or an address that isn't http or https is refused with the screen's messages", async () => {
    const w = await menuWorld();
    const bad = await w.menuActions.addMenuLink(w.db, w.actor, {
      name: "Discord",
      url: "ftp://example.test/file",
    });
    expect(bad.error).toBe("invalid-input");
    expect(bad.fieldErrors.url).toEqual([URL_ERROR]);

    for (const url of ["javascript:alert(1)", "discord.gg/apo", "https://"]) {
      const r = await w.menuActions.addMenuLink(w.db, w.actor, {
        name: "Discord",
        url,
      });
      expect(r.error, url).toBe("invalid-input");
      expect(r.fieldErrors.url, url).toEqual([URL_ERROR]);
    }

    const long = await w.menuActions.addMenuLink(w.db, w.actor, {
      name: "x".repeat(31),
      url: "https://example.test",
    });
    expect(long.error).toBe("invalid-input");
    expect(long.fieldErrors.name).toEqual([NAME_ERROR]);

    const exact = await w.menuActions.addMenuLink(w.db, w.actor, {
      name: "x".repeat(30),
      url: "https://example.test",
    });
    expect(exact.ok).toBe(true);

    const edit = await w.menuActions.editMenuLink(w.db, w.actor, {
      id: exact.data.id,
      name: "Fine",
      url: "mailto:a@example.test",
    });
    expect(edit.fieldErrors.url).toEqual([URL_ERROR]);

    const empty = await w.menuActions.addMenuLink(w.db, w.actor, {
      name: "  ",
      url: "https://example.test",
    });
    expect(empty.error).toBe("invalid-input");
    expect((await w.getMenuSettings(w.db)).links).toHaveLength(1);
  });
});

describe("Who may change the menu, and the chapter-setup switch", () => {
  const calls = (a: ReturnType<typeof Object>, db: unknown, who: unknown) => [
    () => a.setMenuPageShown(db, who, { href: "/store", shown: false }),
    () => a.moveMenuPage(db, who, { href: "/store", direction: "up" }),
    () => a.addMenuLink(db, who, { name: "Discord", url: "https://x.test" }),
    () =>
      a.editMenuLink(db, who, {
        id: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10",
        name: "A",
        url: "https://x.test",
      }),
    () =>
      a.moveMenuLink(db, who, {
        id: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10",
        direction: "up",
      }),
    () =>
      a.removeMenuLink(db, who, { id: "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10" }),
  ];

  it("Confirm a member without 'Change the menu' is refused every menu action, even with 'Change chapter settings', and nothing changes", async () => {
    const w = await world();
    await w.switchState("everyone");
    const other = await w.grantedOnly("change-chapter-settings");
    for (const call of calls(w.menuActions, w.db, { memberId: other.id })) {
      const r = await call();
      expect(r).toEqual({ ok: false, error: "forbidden" });
    }
    expect(await w.getMenuSettings(w.db)).toMatchObject({
      hidden: [],
      links: [],
    });
    expect(await w.auditRows()).toHaveLength(0);
  });

  it("Confirm nobody signed in can change the menu", async () => {
    const w = await world();
    await w.switchState("everyone");
    for (const call of calls(w.menuActions, w.db, null)) {
      expect((await call()).error).toBe("not-signed-in");
    }
  });

  it("Confirm an admin can change the menu", async () => {
    const w = await world();
    await w.switchState("everyone");
    const me = await w.admin();
    const r = await w.menuActions.setMenuPageShown(
      w.db,
      { memberId: me.id },
      { href: "/store", shown: false },
    );
    expect(r.ok).toBe(true);
  });

  it("Confirm every menu action answers not found while the chapter-setup switch is off, even for an admin", async () => {
    const w = await world();
    await w.switchState("off");
    const me = await w.admin();
    for (const call of calls(w.menuActions, w.db, { memberId: me.id })) {
      expect((await call()).error).toBe("not-found");
    }
    expect((await w.getMenuSettings(w.db)).hidden).toEqual([]);
  });
});

describe("The chapter logo", () => {
  async function logoWorld() {
    const w = await world();
    await w.switchState("everyone");
    const me = await w.grantedOnly("change-chapter-settings");
    return { ...w, me, actor: { memberId: me.id } };
  }

  it("Confirm a confirmed 512 x 512 PNG logo upload is saved as the logo, and audited", async () => {
    const w = await logoWorld();
    const { fileId, key } = await w.confirmed(w.actor, png(512, 512));
    const r = await w.chapter.setChapterLogo(w.db, w.actor, { fileId });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.getChapterSettings(w.db)).logoFileKey).toBe(key);
    const rows = await w.auditRows();
    expect(rows.length).toBeGreaterThan(0);
    expect(JSON.stringify(rows)).not.toContain(key);
  });

  it("Confirm replacing the logo deletes the previous logo's stored file", async () => {
    const w = await logoWorld();
    const first = await w.confirmed(w.actor, png(512, 512));
    await w.chapter.setChapterLogo(w.db, w.actor, { fileId: first.fileId });
    const second = await w.confirmed(w.actor, png(512, 512));
    const r = await w.chapter.setChapterLogo(w.db, w.actor, {
      fileId: second.fileId,
    });
    expect(r.ok).toBe(true);
    expect((await w.getChapterSettings(w.db)).logoFileKey).toBe(second.key);
    await deleteQueuedObjects(w.db);
    expect(w.fake.keys()).not.toContain(first.key);
    expect(w.fake.keys()).toContain(second.key);
    const old = (await w.db.select().from(w.s.storedFiles)).find(
      (f: { id: string }) => f.id === first.fileId,
    );
    expect(old.deletedAt).not.toBeNull();
  });

  it("Confirm removing the logo puts the placeholder back and deletes the stored file", async () => {
    const w = await logoWorld();
    const { fileId, key } = await w.confirmed(w.actor, png(512, 512));
    await w.chapter.setChapterLogo(w.db, w.actor, { fileId });
    const r = await w.chapter.setChapterLogo(w.db, w.actor, { fileId: null });
    expect(r.ok, JSON.stringify(r)).toBe(true);
    expect((await w.getChapterSettings(w.db)).logoFileKey).toBeNull();
    await deleteQueuedObjects(w.db);
    expect(w.fake.keys()).not.toContain(key);
  });

  it("Confirm when a new logo, or removing it, couldn't be saved, the logo the chapter had is still stored", async () => {
    const w = await logoWorld();
    const first = await w.confirmed(w.actor, png(512, 512));
    await w.chapter.setChapterLogo(w.db, w.actor, { fileId: first.fileId });
    const second = await w.confirmed(w.actor, png(512, 512));

    await failSaves(w.db);
    for (const fileId of [second.fileId, null])
      await expect(
        w.chapter.setChapterLogo(w.db, w.actor, { fileId }),
      ).rejects.toThrow();
    await deleteQueuedObjects(w.db);
    expect((await w.getChapterSettings(w.db)).logoFileKey).toBe(first.key);
    expect(w.fake.keys()).toContain(first.key);
  });

  it("Confirm a logo that isn't exactly 512 x 512, isn't a PNG, isn't a logo upload, isn't confirmed or isn't the member's own is refused and the logo is unchanged", async () => {
    const w = await logoWorld();
    const good = await w.confirmed(w.actor, png(512, 512));
    await w.chapter.setChapterLogo(w.db, w.actor, { fileId: good.fileId });
    const refused = async (fileId: unknown) => {
      const r = await w.chapter.setChapterLogo(w.db, w.actor, { fileId });
      expect(r.error, String(fileId)).toBe("invalid-input");
    };

    await refused((await w.confirmed(w.actor, png(256, 256))).fileId);
    await refused((await w.confirmed(w.actor, png(512, 600))).fileId);
    await refused((await w.confirmed(w.actor, png(1024, 1024))).fileId);
    // Bytes that aren't a PNG, though stored as image/png.
    await refused(
      (await w.confirmed(w.actor, new Uint8Array(2000).fill(7))).fileId,
    );
    // A PNG stored as a different kind of file.
    await refused(
      (
        await w.confirmed(w.actor, png(512, 512), {
          kind: "announcement-image",
        })
      ).fileId,
    );
    // Uploaded but never confirmed.
    await refused(await w.uploadLogo(w.actor, png(512, 512)));
    // Someone else's confirmed logo.
    const other = await w.grantedOnly("change-chapter-settings");
    await refused(
      (await w.confirmed({ memberId: other.id }, png(512, 512))).fileId,
    );
    // Nothing like a file.
    await refused("5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10");
    await refused("not-an-id");

    expect((await w.getChapterSettings(w.db)).logoFileKey).toBe(good.key);
    expect(w.fake.keys()).toContain(good.key);
  });

  it("Confirm a member without 'Change chapter settings' can't set or remove the logo, even with 'Change the menu'", async () => {
    const w = await logoWorld();
    const menuOnly = await w.grantedOnly("change-the-menu");
    const actor = { memberId: menuOnly.id };
    const { fileId } = await w.confirmed(actor, png(512, 512));
    expect(await w.chapter.setChapterLogo(w.db, actor, { fileId })).toEqual({
      ok: false,
      error: "forbidden",
    });
    expect(
      await w.chapter.setChapterLogo(w.db, actor, { fileId: null }),
    ).toEqual({ ok: false, error: "forbidden" });
    expect((await w.getChapterSettings(w.db)).logoFileKey).toBeNull();
  });
});
