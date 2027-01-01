// Acceptance tests for chapter settings in the server layer. There is no
// screen, so these are Vitest integration tests (PGlite).
// Project modules are loaded with load() so a missing module fails only the
// test that needs it, with a plain "cannot find" message.
//
// The interface these tests build to:
//   server/chapter-settings.ts          getChapterSettings(db), CHAPTER_SETTING_DEFAULTS, appName(settings)
//   server/actions/chapter-settings.ts  changeChapterSettings (action "chapter-settings.change",
//                                       permission "change-chapter-settings", input: partial settings)
//   server/chapter-time.ts              formatChapterTime(at, timeZone, pattern), chapterToday(timeZone)
// Settings: name, timeZone, color, logoFileKey, contactEmail, workspaceDomain,
// sharedFileUploadFolderId, senderName.
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import { accountSetting } from "../support/google-accounts.ts";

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

const open: Opened[] = [];
afterEach(async () => {
  vi.unstubAllEnvs();
  try {
    (await load("@root/server/clock.ts")).unpinClock();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

const PINNED = new Date("2027-02-10T20:00:00Z");
const PERMISSION = "change-chapter-settings";
const KEYS = [
  "name",
  "appName",
  "timeZone",
  "color",
  "logoFileKey",
  "contactEmail",
  "workspaceDomain",
  "sharedFileUploadFolderId",
  "senderName",
  "behindEmailDays",
  "chairsCanEditEvents",
  "cancelAfterStart",
  "closeNeedsApproval",
  "closeTaskTo",
  "chairCredit",
  "progressSoFar",
  "showEndedPositions",
  "suggestingEvents",
].sort();

async function world() {
  (await load("@root/server/clock.ts")).pinClock(PINNED);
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
  const grantedOnly = async (permission: string) => {
    const m = await member();
    const role = await insert(s.roles, { name: `Role for ${permission}` });
    await insert(s.rolePermissions, { roleId: role.id, permission });
    await insert(s.grants, {
      roleId: role.id,
      termId: term.id,
      memberId: m.id,
    });
    return m;
  };
  const auditRows = async () =>
    (await db.select().from(s.auditLog)) as { [key: string]: unknown }[];

  return { ...t, member, admin, grantedOnly, auditRows };
}

describe("Defaults", () => {
  it("Confirm a new database returns a default for every chapter setting", async () => {
    const w = await world();
    const { getChapterSettings, CHAPTER_SETTING_DEFAULTS } = await load(
      "@root/server/chapter-settings.ts",
    );

    expect(Object.keys(CHAPTER_SETTING_DEFAULTS).sort()).toEqual(KEYS);
    const settings = await getChapterSettings(w.db);
    expect(Object.keys(settings).sort()).toEqual(KEYS);
    expect(settings).toEqual(CHAPTER_SETTING_DEFAULTS);
    for (const key of KEYS) expect(settings[key]).not.toBeUndefined();
    expect(settings.suggestingEvents).toBe(false);

    // The default time zone is one the platform really knows.
    expect(
      () => new Intl.DateTimeFormat("en", { timeZone: settings.timeZone }),
    ).not.toThrow();
  });

  it("Confirm the app name is shown whole, with nothing added", async () => {
    const { appName, CHAPTER_SETTING_DEFAULTS } = await load(
      "@root/server/chapter-settings.ts",
    );
    expect(CHAPTER_SETTING_DEFAULTS.appName).toBe("Chapter App");
    expect(appName({ ...CHAPTER_SETTING_DEFAULTS, appName: "Delta Hub" })).toBe(
      "Delta Hub",
    );
    expect(appName(CHAPTER_SETTING_DEFAULTS)).toBe("Chapter App");
  });

  it("Confirm a database that saved only the older name reads the app name as '[name] App'", async () => {
    const w = await world();
    const s = await load("@root/server/db/schema.ts");
    const { getChapterSettings } = await load(
      "@root/server/chapter-settings.ts",
    );
    await w.db
      .insert(s.chapterSettings)
      .values({ name: "name", value: "Delta Chapter" });
    expect((await getChapterSettings(w.db)).appName).toBe("Delta Chapter App");
  });

  it("Confirm a saved app name wins over the older name", async () => {
    const w = await world();
    const s = await load("@root/server/db/schema.ts");
    const { getChapterSettings } = await load(
      "@root/server/chapter-settings.ts",
    );
    await w.db.insert(s.chapterSettings).values([
      { name: "name", value: "Delta Chapter" },
      { name: "appName", value: "Delta Hub" },
    ]);
    expect((await getChapterSettings(w.db)).appName).toBe("Delta Hub");
  });

  it("Confirm nothing specific to this chapter is written in the defaults or the settings code", async () => {
    const { CHAPTER_SETTING_DEFAULTS } = await load(
      "@root/server/chapter-settings.ts",
    );
    const chapterSpecific =
      /\bapo\b|alpha\s*phi\s*omega|sdsu|san\s*diego|los[\s_]angeles|california/i;

    for (const value of Object.values(CHAPTER_SETTING_DEFAULTS)) {
      if (typeof value === "string") expect(value).not.toMatch(chapterSpecific);
    }
    for (const file of [
      "server/chapter-settings.ts",
      "server/chapter-time.ts",
    ]) {
      const source = await readFile(
        new URL(`../../${file}`, import.meta.url),
        "utf8",
      );
      expect(source, file).not.toMatch(chapterSpecific);
    }
  });
});

describe("Changing a setting", () => {
  it("Confirm a member with 'change chapter settings' can change the time zone, it is saved, audited once, and times use the new zone", async () => {
    const w = await world();
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    const { getChapterSettings, CHAPTER_SETTING_DEFAULTS } = await load(
      "@root/server/chapter-settings.ts",
    );
    const { formatChapterTime } = await load("@root/server/chapter-time.ts");
    const granted = await w.grantedOnly(PERMISSION);
    const admin = await w.admin();

    const at = new Date("2027-07-01T03:30:00Z");
    const pattern = "yyyy-MM-dd HH:mm";
    const before = await getChapterSettings(w.db);
    const newZone =
      before.timeZone === "Asia/Tokyo" ? "America/Chicago" : "Asia/Tokyo";
    const shownBefore = formatChapterTime(at, before.timeZone, pattern);

    const result = await changeChapterSettings(
      w.db,
      { memberId: granted.id },
      { timeZone: newZone },
    );
    expect(result.ok).toBe(true);

    // A fresh read sees the change; the other settings are untouched.
    const after = await getChapterSettings(w.db);
    expect(after).toEqual({ ...CHAPTER_SETTING_DEFAULTS, timeZone: newZone });
    const shownAfter = formatChapterTime(at, after.timeZone, pattern);
    expect(shownAfter).not.toBe(shownBefore);
    expect(shownAfter).toBe(formatChapterTime(at, newZone, pattern));

    const rows = await w.auditRows();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      actorMemberId: granted.id,
      action: "chapter-settings.change",
    });
    expect(String(rows[0].summary).length).toBeGreaterThan(0);
    expect(String(rows[0].summary)).not.toContain(newZone);
    expect((rows[0].at as Date).getTime()).toBe(PINNED.getTime());

    // An admin can too, and a second change adds a second entry.
    const again = await changeChapterSettings(
      w.db,
      { memberId: admin.id },
      { color: "#336699" },
    );
    expect(again.ok).toBe(true);
    expect(await getChapterSettings(w.db)).toEqual({
      ...CHAPTER_SETTING_DEFAULTS,
      timeZone: newZone,
      color: "#336699",
    });
    expect(await w.auditRows()).toHaveLength(2);
  });

  it("Confirm a time zone that doesn't exist is refused with a field error and nothing is saved", async () => {
    const w = await world();
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    const { getChapterSettings, CHAPTER_SETTING_DEFAULTS } = await load(
      "@root/server/chapter-settings.ts",
    );
    const admin = await w.admin();

    const result = await changeChapterSettings(
      w.db,
      { memberId: admin.id },
      { timeZone: "Not/AZone" },
    );
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(result.fieldErrors)).toEqual(["timeZone"]);
    expect(await getChapterSettings(w.db)).toEqual(CHAPTER_SETTING_DEFAULTS);
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("HQ's Google accounts", () => {
  it("Confirm their addresses aren't chapter settings: saving one changes nothing", async () => {
    const w = await world();
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    const s = await load("@root/server/db/schema.ts");
    const admin = await w.admin();

    for (const name of ["sendingEmail", "calendarEmail", "filesEmail"])
      await changeChapterSettings(
        w.db,
        { memberId: admin.id },
        { [name]: "someone@example.test" },
      );
    expect(await w.db.select().from(s.chapterSettings)).toEqual([]);
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("Permission", () => {
  it("Confirm a member without 'change chapter settings' is refused and nothing changes", async () => {
    const w = await world();
    const { changeChapterSettings } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    const { getChapterSettings, CHAPTER_SETTING_DEFAULTS } = await load(
      "@root/server/chapter-settings.ts",
    );
    const plain = await w.member();
    const other = await w.grantedOnly("edit-all-calendars");

    for (const who of [plain, other]) {
      const result = await changeChapterSettings(
        w.db,
        { memberId: who.id },
        { timeZone: "Asia/Tokyo" },
      );
      expect(result).toEqual({ ok: false, error: "forbidden" });
    }
    const signedOut = await changeChapterSettings(w.db, null, {
      timeZone: "Asia/Tokyo",
    });
    expect(signedOut).toEqual({ ok: false, error: "not-signed-in" });

    expect(await getChapterSettings(w.db)).toEqual(CHAPTER_SETTING_DEFAULTS);
    expect(await w.auditRows()).toEqual([]);
  });
});

describe("Times in the chapter's time zone", () => {
  const P = "yyyy-MM-dd HH:mm xxx";
  // Each row: zone, a UTC instant, what the wall clock and offset read there.
  const cases: [string, string, string][] = [
    // Los Angeles, 2027: starts Mar 14 at 10:00 UTC, ends Nov 7 at 09:00 UTC.
    ["America/Los_Angeles", "2027-03-14T09:59:00Z", "2027-03-14 01:59 -08:00"],
    ["America/Los_Angeles", "2027-03-14T10:00:00Z", "2027-03-14 03:00 -07:00"],
    ["America/Los_Angeles", "2027-11-07T08:59:00Z", "2027-11-07 01:59 -07:00"],
    ["America/Los_Angeles", "2027-11-07T09:00:00Z", "2027-11-07 01:00 -08:00"],
    // New York, 2027: starts Mar 14 at 07:00 UTC, ends Nov 7 at 06:00 UTC.
    ["America/New_York", "2027-03-14T06:59:00Z", "2027-03-14 01:59 -05:00"],
    ["America/New_York", "2027-03-14T07:00:00Z", "2027-03-14 03:00 -04:00"],
    ["America/New_York", "2027-11-07T05:59:00Z", "2027-11-07 01:59 -04:00"],
    ["America/New_York", "2027-11-07T06:00:00Z", "2027-11-07 01:00 -05:00"],
    // London, 2027: starts Mar 28 at 01:00 UTC, ends Oct 31 at 01:00 UTC.
    ["Europe/London", "2027-03-28T00:59:00Z", "2027-03-28 00:59 +00:00"],
    ["Europe/London", "2027-03-28T01:00:00Z", "2027-03-28 02:00 +01:00"],
    ["Europe/London", "2027-10-31T00:59:00Z", "2027-10-31 01:59 +01:00"],
    ["Europe/London", "2027-10-31T01:00:00Z", "2027-10-31 01:00 +00:00"],
    // Sydney (southern hemisphere): ends Apr 3 at 16:00 UTC, starts Oct 2 at 16:00 UTC.
    ["Australia/Sydney", "2027-04-03T15:59:00Z", "2027-04-04 02:59 +11:00"],
    ["Australia/Sydney", "2027-04-03T16:00:00Z", "2027-04-04 02:00 +10:00"],
    ["Australia/Sydney", "2027-10-02T15:59:00Z", "2027-10-03 01:59 +10:00"],
    ["Australia/Sydney", "2027-10-02T16:00:00Z", "2027-10-03 03:00 +11:00"],
  ];

  it.each(cases)(
    "Confirm a time stored in UTC shows in %s as the right wall clock and offset (%s)",
    async (zone, utc, expected) => {
      const { formatChapterTime } = await load("@root/server/chapter-time.ts");
      expect(formatChapterTime(new Date(utc), zone, P)).toBe(expected);
    },
  );

  it("Confirm a zone without daylight saving keeps its offset all year", async () => {
    const { formatChapterTime } = await load("@root/server/chapter-time.ts");
    for (const utc of ["2027-01-15T12:00:00Z", "2027-07-15T12:00:00Z"]) {
      expect(formatChapterTime(new Date(utc), "Asia/Tokyo", P)).toBe(
        `${utc.slice(0, 10)} 21:00 +09:00`,
      );
    }
  });

  it("Confirm 'today' is the date in the chapter's zone, not in UTC", async () => {
    const w = await world(); // pins the clock to 2027-02-10 20:00 UTC
    void w;
    const { chapterToday } = await load("@root/server/chapter-time.ts");
    expect(chapterToday("America/Los_Angeles")).toBe("2027-02-10");
    expect(chapterToday("Asia/Tokyo")).toBe("2027-02-11");
    (await load("@root/server/clock.ts")).pinClock(
      new Date("2027-02-10T03:00:00Z"),
    );
    expect(chapterToday("America/Los_Angeles")).toBe("2027-02-09");
    expect(chapterToday("Asia/Tokyo")).toBe("2027-02-10");
  });
});

describe("Address for replies", () => {
  const SENDING = "notifications@app.example.org";

  /** A chapter with a sending account, and the feature switches on. */
  async function replyWorld() {
    const w = await world();
    for (const [name, value] of Object.entries(
      accountSetting("sending", SENDING),
    ))
      vi.stubEnv(name, value);
    const { setReplyAddress } = await load(
      "@root/server/actions/chapter-settings.ts",
    );
    const { getChapterSettings } = await load(
      "@root/server/chapter-settings.ts",
    );
    const set = async (memberId: string, contactEmail: string | null) => {
      const before = process.env.APP_SWITCHES;
      process.env.APP_SWITCHES = "on";
      try {
        return await setReplyAddress(w.db, { memberId }, { contactEmail });
      } finally {
        if (before === undefined) delete process.env.APP_SWITCHES;
        else process.env.APP_SWITCHES = before;
      }
    };
    const saved = async () => (await getChapterSettings(w.db)).contactEmail;
    const summaries = async () =>
      (await w.auditRows()).map((r) => String(r.summary)).sort();
    return { ...w, set, saved, summaries };
  }

  it("Confirm setting, changing and clearing the address for replies are saved and each logged without any address, and saving the same one again logs nothing", async () => {
    const w = await replyWorld();
    const officer = await w.grantedOnly(PERMISSION);
    const first = "officers@example.org";
    const second = "help@example.org";
    const expected: string[] = [];
    for (const [value, entry] of [
      [first, "Changed the address for replies"],
      [second, "Changed the address for replies"],
      [null, "Removed the address for replies"],
    ] as const) {
      expect(await w.set(officer.id, value)).toMatchObject({ ok: true });
      expect(await w.saved()).toBe(value);
      expected.push(entry);
      expect(await w.summaries()).toEqual([...expected].sort());

      expect(await w.set(officer.id, value)).toMatchObject({ ok: true });
      expect(await w.summaries()).toEqual([...expected].sort());
    }
    // An address may be a person's own, so no part of any entry holds one.
    const log = JSON.stringify(await w.auditRows());
    for (const address of [first, second, SENDING]) {
      expect(log).not.toContain(address);
    }
  });

  it("Confirm the server refuses an address for replies that isn't an email address and saves nothing", async () => {
    const w = await replyWorld();
    const admin = await w.admin();
    const result = await w.set(admin.id, "officers at example");
    expect(result).toMatchObject({ ok: false, error: "invalid-input" });
    expect(Object.keys(result.fieldErrors)).toEqual(["contactEmail"]);
    expect(await w.saved()).toBeNull();
    expect(await w.auditRows()).toEqual([]);
  });

  it("Confirm someone who can't change chapter settings can't save the address for replies", async () => {
    const w = await replyWorld();
    for (const who of [
      await w.member(),
      await w.grantedOnly("edit-all-calendars"),
    ]) {
      expect(await w.set(who.id, "officers@example.org")).toMatchObject({
        ok: false,
        error: "forbidden",
      });
    }
    expect(await w.saved()).toBeNull();
    expect(await w.auditRows()).toEqual([]);
  });
});
