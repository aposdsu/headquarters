// The announcement, group email, push, shared file and Google connection
// tables and columns, checked by what the database refuses and what it does
// when a parent row is deleted. Vitest integration tests (PGlite), one fresh
// database each.
import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECK,
  NOT_NULL,
  UNIQUE,
  expectOnDelete,
  freshDb,
  insert,
  make,
  raw,
  tryInsert,
  unique,
  type Client,
} from "./schema-helpers.ts";

let c: Client;
beforeEach(async () => {
  c = await freshDb();
});

describe("Announcement banners and pop-ups", () => {
  const FROM = "2100-01-01T09:00:00Z";
  const UNTIL = "2100-01-02T09:00:00Z";

  async function announcement(extra: Record<string, unknown> = {}) {
    return {
      posted_by: await make.member(c),
      text: "Hello",
      audience: { kind: "everyone" },
      ...extra,
    };
  }
  const banner = {
    banner_text: "Chapter meeting moved",
    banner_tone: "notice",
    banner_from: FROM,
    banner_until: UNTIL,
  };
  const popup = {
    popup_title: "Read this",
    popup_text: "Details",
    popup_from: FROM,
    popup_until: UNTIL,
  };

  it("Confirm an announcement needs no banner or pop-up", async () => {
    const row = await insert(c, "announcements", await announcement());
    expect(row.banner_text).toBeNull();
    expect(row.popup_text).toBeNull();
  });

  it("Confirm an announcement can carry a whole banner, a whole pop-up, or both", async () => {
    for (const extra of [banner, popup, { ...banner, ...popup }]) {
      expect(
        await tryInsert(c, "announcements", await announcement(extra)),
      ).toBeNull();
    }
  });

  it("Confirm a banner is urgent, warning or notice", async () => {
    for (const banner_tone of ["urgent", "warning", "notice"]) {
      expect(
        await tryInsert(
          c,
          "announcements",
          await announcement({ ...banner, banner_tone }),
        ),
      ).toBeNull();
    }
    expect(
      await tryInsert(
        c,
        "announcements",
        await announcement({ ...banner, banner_tone: "fun" }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm a banner's text is at most 120 characters", async () => {
    expect(
      await tryInsert(
        c,
        "announcements",
        await announcement({ ...banner, banner_text: "a".repeat(120) }),
      ),
    ).toBeNull();
    expect(
      await tryInsert(
        c,
        "announcements",
        await announcement({ ...banner, banner_text: "a".repeat(121) }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm a banner with only some of its parts is refused", async () => {
    for (const partial of [
      { banner_text: "Only text" },
      { banner_from: FROM, banner_until: UNTIL },
      { banner_text: "No tone", banner_from: FROM, banner_until: UNTIL },
      { ...banner, banner_until: null },
    ]) {
      expect(
        await tryInsert(c, "announcements", await announcement(partial)),
      ).toBe(CHECK);
    }
  });

  it("Confirm a pop-up with only some of its parts is refused", async () => {
    for (const partial of [
      { popup_text: "Only text" },
      { popup_from: FROM, popup_until: UNTIL },
      { ...popup, popup_until: null },
    ]) {
      expect(
        await tryInsert(c, "announcements", await announcement(partial)),
      ).toBe(CHECK);
    }
  });

  it("Confirm a banner and a pop-up each end after they start", async () => {
    expect(
      await tryInsert(
        c,
        "announcements",
        await announcement({
          ...banner,
          banner_from: UNTIL,
          banner_until: FROM,
        }),
      ),
    ).toBe(CHECK);
    expect(
      await tryInsert(
        c,
        "announcements",
        await announcement({ ...popup, popup_from: UNTIL, popup_until: FROM }),
      ),
    ).toBe(CHECK);
  });
});

describe("Announcement dismissals", () => {
  async function dismissal() {
    const announcement = await insert(c, "announcements", {
      posted_by: await make.member(c),
      text: "Hello",
      audience: { kind: "everyone" },
    });
    return {
      announcement_id: announcement.id,
      member_id: await make.member(c),
    };
  }

  it("Confirm a member dismisses an announcement once", async () => {
    const values = await dismissal();
    await insert(c, "announcement_dismissals", values);
    expect(await tryInsert(c, "announcement_dismissals", values)).toBe(UNIQUE);
  });

  it("Confirm a dismissal remembers the banner and the pop-up separately", async () => {
    const row = await insert(c, "announcement_dismissals", {
      ...(await dismissal()),
      banner_closed_at: "2100-01-01T12:00:00Z",
    });
    expect(row.banner_closed_at).not.toBeNull();
    expect(row.popup_seen_at).toBeNull();
  });

  it("Confirm deleting an announcement or a member deletes the dismissal", async () => {
    const a = await dismissal();
    await insert(c, "announcement_dismissals", a);
    const where = {
      table: "announcement_dismissals",
      where: "announcement_id = $1 and member_id = $2",
      params: [a.announcement_id, a.member_id],
    };
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "announcements",
        where: "id = $1",
        params: [a.announcement_id],
      },
      child: where,
    });
    const b = await dismissal();
    await insert(c, "announcement_dismissals", b);
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [b.member_id] },
      child: { ...where, params: [b.announcement_id, b.member_id] },
    });
  });
});

describe("Emails to a chosen group", () => {
  async function email(extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      sent_by_member_id: await make.member(c),
      subject: "Hello",
      body: "<p>Hello</p>",
      sent_at: "2100-01-01T12:00:00Z",
      recipient_count: 10,
      skipped_bounced: 1,
      ...extra,
    };
  }

  it("Confirm deleting who sent a group email keeps the email and empties who sent it", async () => {
    const values = await email();
    const row = await insert(c, "group_emails", values);
    await expectOnDelete(c, "set null", {
      parent: {
        table: "members",
        where: "id = $1",
        params: [values.sent_by_member_id],
      },
      child: {
        table: "group_emails",
        where: "id = $1",
        params: [row.id],
        column: "sent_by_member_id",
      },
    });
  });

  it("Confirm deleting the saved filter an email used keeps the email and empties the filter", async () => {
    const filter = await insert(c, "saved_filters", {
      member_id: await make.member(c),
      name: "Juniors",
      filter: {},
    });
    const row = await insert(
      c,
      "group_emails",
      await email({ saved_filter_id: filter.id }),
    );
    await expectOnDelete(c, "set null", {
      parent: { table: "saved_filters", where: "id = $1", params: [filter.id] },
      child: {
        table: "group_emails",
        where: "id = $1",
        params: [row.id],
        column: "saved_filter_id",
      },
    });
  });

  it("Confirm each row of who got a group email names exactly one target", async () => {
    const mail = await insert(c, "group_emails", await email());
    expect(
      await tryInsert(c, "group_email_audiences", { group_email_id: mail.id }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "group_email_audiences", {
        group_email_id: mail.id,
        group_id: await make.group(c),
        member_id: await make.member(c),
      }),
    ).toBe(CHECK);
    for (const target of [
      { account_type_id: await make.accountType(c) },
      { group_id: await make.group(c) },
      { position_id: await make.position(c) },
      { member_id: await make.member(c) },
    ]) {
      expect(
        await tryInsert(c, "group_email_audiences", {
          group_email_id: mail.id,
          ...target,
        }),
      ).toBeNull();
    }
  });

  it("Confirm deleting a group email or a member removes that audience row", async () => {
    const mail = await insert(c, "group_emails", await email());
    const member = await make.member(c);
    const row = await insert(c, "group_email_audiences", {
      group_email_id: mail.id,
      member_id: member,
    });
    const child = {
      table: "group_email_audiences",
      where: "id = $1",
      params: [row.id],
    };
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [member] },
      child,
    });
    const other = await insert(c, "group_email_audiences", {
      group_email_id: mail.id,
      group_id: await make.group(c),
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "group_emails", where: "id = $1", params: [mail.id] },
      child: { ...child, params: [other.id] },
    });
  });

  it("Confirm a group, position or account type can't be deleted while a group email's audience points at it", async () => {
    const mail = await insert(c, "group_emails", await email());
    const targets: [string, string, () => Promise<string>][] = [
      ["groups", "group_id", () => make.group(c)],
      ["positions", "position_id", () => make.position(c)],
      ["account_types", "account_type_id", () => make.accountType(c)],
    ];
    for (const [table, column, makeParent] of targets) {
      const parent = await makeParent();
      const row = await insert(c, "group_email_audiences", {
        group_email_id: mail.id,
        [column]: parent,
      });
      await expectOnDelete(c, "restrict", {
        parent: { table, where: "id = $1", params: [parent] },
        child: {
          table: "group_email_audiences",
          where: "id = $1",
          params: [row.id],
        },
      });
    }
  });
});

describe("Push subscriptions", () => {
  async function subscription(extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      member_id: await make.member(c),
      endpoint: unique("https://push.example.test/"),
      p256dh: "key",
      auth: "auth",
      ...extra,
    };
  }

  it("Confirm one device's address is stored once", async () => {
    const values = await subscription();
    await insert(c, "push_subscriptions", values);
    expect(
      await tryInsert(c, "push_subscriptions", {
        ...(await subscription()),
        endpoint: values.endpoint,
      }),
    ).toBe(UNIQUE);
  });

  it("Confirm deleting a member deletes their push subscriptions", async () => {
    const values = await subscription();
    const row = await insert(c, "push_subscriptions", values);
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "members",
        where: "id = $1",
        params: [values.member_id],
      },
      child: {
        table: "push_subscriptions",
        where: "id = $1",
        params: [row.id],
      },
    });
  });
});

describe("HQ's Google accounts", () => {
  async function connection(account: string) {
    return {
      account,
      email: "files@example.com",
      refresh_token: "token",
      scopes: ["drive"],
    };
  }

  it("Confirm HQ can connect a files account as well as sending and calendar", async () => {
    for (const account of ["sending", "calendar", "files"]) {
      expect(
        await tryInsert(c, "google_connections", await connection(account)),
      ).toBeNull();
    }
    expect(
      await tryInsert(c, "google_connections", await connection("contacts")),
    ).toBe(CHECK);
  });
});

describe("Shared file details", () => {
  it("Confirm a shared file starts as not uploaded through HQ, not stopped opening and not starred", async () => {
    const id = await make.sharedFile(c);
    const row = (
      await c.query("select * from shared_files where id = $1", [id])
    ).rows[0] as Record<string, unknown>;
    expect(row.uploaded).toBe(false);
    expect(row.unavailable_at).toBeNull();
    expect(row.checked_at).toBeNull();
    expect(row.slug).toBeNull();
    expect(row.folder_id).toBeNull();
    expect(row.starred_for_everyone_at).toBeNull();
    expect(row.starred_for_everyone_by_member_id).toBeNull();
  });

  it("Confirm two shared files can't share a slug, and files without one can repeat", async () => {
    await make.sharedFile(c, { slug: "rush-week-schedule" });
    await expect(
      make.sharedFile(c, { slug: "rush-week-schedule" }),
    ).rejects.toMatchObject({ code: UNIQUE });
    await make.sharedFile(c);
    await make.sharedFile(c);
  });

  it("Confirm a file's thumbnail can't be deleted while the file uses it", async () => {
    const thumb = await make.storedFile(c, "file-thumbnail");
    const file = await make.sharedFile(c, { thumbnail_file_id: thumb });
    await expectOnDelete(c, "restrict", {
      parent: { table: "stored_files", where: "id = $1", params: [thumb] },
      child: { table: "shared_files", where: "id = $1", params: [file] },
    });
  });

  it("Confirm deleting who starred a file for everyone keeps the file and empties who", async () => {
    const starrer = await make.member(c);
    const file = await make.sharedFile(c, {
      starred_for_everyone_by_member_id: starrer,
      starred_for_everyone_at: "2100-01-01T12:00:00Z",
    });
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [starrer] },
      child: {
        table: "shared_files",
        where: "id = $1",
        params: [file],
        column: "starred_for_everyone_by_member_id",
      },
    });
  });
});

describe("Shared file folders", () => {
  async function folder(extra: Record<string, unknown> = {}) {
    return insert(c, "shared_file_folders", {
      name: unique("Folder"),
      slug: unique("folder"),
      created_at: raw("now()"),
      ...extra,
    });
  }

  it("Confirm a folder must have a name", async () => {
    expect(
      await tryInsert(c, "shared_file_folders", {
        slug: unique("folder"),
        name: null,
      }),
    ).toBe(NOT_NULL);
  });

  it("Confirm two folders can't share a slug", async () => {
    const first = await folder();
    expect(
      await tryInsert(c, "shared_file_folders", {
        name: unique("Other"),
        slug: first.slug,
      }),
    ).toBe(UNIQUE);
  });

  it("Confirm no two folders in one place share a name, whatever its case", async () => {
    await folder({ name: "Rush Week" });
    expect(
      await tryInsert(c, "shared_file_folders", {
        name: "rush week",
        slug: unique("folder"),
      }),
    ).toBe(UNIQUE);
    const parent = await folder();
    await folder({ name: "Minutes", parent_id: parent.id });
    expect(
      await tryInsert(c, "shared_file_folders", {
        name: "MINUTES",
        slug: unique("folder"),
        parent_id: parent.id,
      }),
    ).toBe(UNIQUE);
  });

  it("Confirm the same folder name can be used in different places", async () => {
    const a = await folder();
    const b = await folder();
    await folder({ name: "Minutes", parent_id: a.id });
    expect(
      await tryInsert(c, "shared_file_folders", {
        name: "Minutes",
        slug: unique("folder"),
        parent_id: b.id,
      }),
    ).toBeNull();
    expect(
      await tryInsert(c, "shared_file_folders", {
        name: "Minutes",
        slug: unique("folder"),
      }),
    ).toBeNull();
  });

  it("Confirm deleting a folder deletes its folders and files", async () => {
    const top = await folder();
    const inner = await folder({ parent_id: top.id });
    const file = await make.sharedFile(c, { folder_id: inner.id });
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "shared_file_folders",
        where: "id = $1",
        params: [top.id],
      },
      child: {
        table: "shared_file_folders",
        where: "id = $1",
        params: [inner.id],
      },
    });
    expect(
      (await c.query("select 1 from shared_files where id = $1", [file])).rows,
    ).toHaveLength(0);
  });

  it("Confirm deleting a folder's maker keeps the folder and empties who made it", async () => {
    const maker = await make.member(c);
    const row = await folder({ created_by_member_id: maker });
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [maker] },
      child: {
        table: "shared_file_folders",
        where: "id = $1",
        params: [row.id],
        column: "created_by_member_id",
      },
    });
  });

  it("Confirm deleting who starred a folder for everyone keeps the folder and empties who", async () => {
    const starrer = await make.member(c);
    const row = await folder({
      starred_for_everyone_by_member_id: starrer,
      starred_for_everyone_at: "2100-01-01T12:00:00Z",
    });
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [starrer] },
      child: {
        table: "shared_file_folders",
        where: "id = $1",
        params: [row.id],
        column: "starred_for_everyone_by_member_id",
      },
    });
  });
});

describe("Stars on shared files and folders", () => {
  it("Confirm a star is on exactly one of a file or a folder", async () => {
    const member = await make.member(c);
    const file = await make.sharedFile(c);
    const folder = await insert(c, "shared_file_folders", {
      name: unique("Folder"),
      slug: unique("folder"),
    });
    expect(await tryInsert(c, "shared_file_stars", { member_id: member })).toBe(
      CHECK,
    );
    expect(
      await tryInsert(c, "shared_file_stars", {
        member_id: member,
        file_id: file,
        folder_id: folder.id,
      }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "shared_file_stars", {
        member_id: member,
        file_id: file,
      }),
    ).toBeNull();
    expect(
      await tryInsert(c, "shared_file_stars", {
        member_id: member,
        folder_id: folder.id,
      }),
    ).toBeNull();
  });

  it("Confirm a member stars a file once and a folder once", async () => {
    const member = await make.member(c);
    const file = await make.sharedFile(c);
    const folder = await insert(c, "shared_file_folders", {
      name: unique("Folder"),
      slug: unique("folder"),
    });
    await insert(c, "shared_file_stars", { member_id: member, file_id: file });
    await insert(c, "shared_file_stars", {
      member_id: member,
      folder_id: folder.id,
    });
    expect(
      await tryInsert(c, "shared_file_stars", {
        member_id: member,
        file_id: file,
      }),
    ).toBe(UNIQUE);
    expect(
      await tryInsert(c, "shared_file_stars", {
        member_id: member,
        folder_id: folder.id,
      }),
    ).toBe(UNIQUE);
    expect(
      await tryInsert(c, "shared_file_stars", {
        member_id: await make.member(c),
        file_id: file,
      }),
    ).toBeNull();
  });

  it("Confirm deleting a member, a file or a folder deletes the stars on it", async () => {
    const member = await make.member(c);
    const file = await make.sharedFile(c);
    const folder = await insert(c, "shared_file_folders", {
      name: unique("Folder"),
      slug: unique("folder"),
    });
    const byFile = await insert(c, "shared_file_stars", {
      member_id: member,
      file_id: file,
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "shared_files", where: "id = $1", params: [file] },
      child: {
        table: "shared_file_stars",
        where: "id = $1",
        params: [byFile.id],
      },
    });
    const byFolder = await insert(c, "shared_file_stars", {
      member_id: member,
      folder_id: folder.id,
    });
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "shared_file_folders",
        where: "id = $1",
        params: [folder.id],
      },
      child: {
        table: "shared_file_stars",
        where: "id = $1",
        params: [byFolder.id],
      },
    });
    const byMember = await insert(c, "shared_file_stars", {
      member_id: member,
      file_id: await make.sharedFile(c),
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [member] },
      child: {
        table: "shared_file_stars",
        where: "id = $1",
        params: [byMember.id],
      },
    });
  });
});
