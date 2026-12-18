// Acceptance tests for the officers' task table (Who's done), server side. Vitest + PGlite. The
// screen is in whos-done.spec.ts (Playwright); with the switches off it is in
// whos-done.switches-off.spec.ts. Making and ticking tasks is in tasks.test.ts.
//
// The interface these tests build to (written before any code). Everything is behind the "tasks"
// feature switch.
//   server/tasks.ts
//     whosDone(db, task) -> WhoRow[]    (exists) every member the task covers, once, by last name and then
//                                       first name. Each row keeps `member` ({ id, name, ... }), `status` (the
//                                       member's account type in the task's term, the table's "Member
//                                       status", or null) and `doneAt` (Date | null), and gains
//                                         `state`: "done" | "waiting-for-approval" | "sent-back" |
//                                                  "overdue" | "not-yet-due"
//                                       worked out when read, from the chapter's day (`taskToday`):
//                                         done                  a `task_completions` row, whatever the form says
//                                         waiting-for-approval  no completion, and a `task_submissions` row
//                                                               in state "submitted" (a form task whose
//                                                               answers nobody has decided on), even after the
//                                                               due date: they did their part
//                                         sent-back             no completion, and a submission in state
//                                                               "sent-back"
//                                         overdue               otherwise, once today is past `dueOn`
//                                         not-yet-due           otherwise: the due date itself is still not
//                                                               yet due
//   server/actions/tasks.ts   (permission "download-csvs"; "create-tasks" is checked inside `run`, so the
//                              file is for officers who can open the table, whoever made the task)
//     downloadWhosDone(db, actor, { taskId, filter? }) -> data { fileName, csv }     action "tasks.download"
//         filter: { tab?: "all" | "not-yet-due" | "overdue" | "waiting-for-approval" | "done", search? }
//         `tab` starts as "all"; a tab holds the members whose `state` is that word. `search` is what the
//         screen's "Search members" does: a member whose shown name ("Ana Adams") contains it, ignoring
//         case and blanks around it. The file holds every member the tab and search show, in the table's
//         order, as the screen would.
//         fileName: "<title in lower case, every run of other characters one hyphen, none at the ends>-<tab>-
//                    <the chapter's today, yyyy-mm-dd>.csv", for example "sign-the-risk-waiver-overdue-2027-02-10.csv".
//         csv: the columns Member, Status, Done on, Member status, in that order, then a row for each member:
//           Member         the shown name ("Ana Adams")
//           Status         the word on screen: "Done", "Waiting for approval", "Sent back", "Overdue", "Not yet due"
//           Done on        the day they did it in the chapter's time zone, yyyy-mm-dd, empty when they haven't
//           Member status  the account type, empty when none
//         Cells go through server/csv.ts. A tab nobody is in gives just the headings.
//         One audit entry named "tasks.download" per call that works (without what the file holds), none for
//         one that is refused. Refused as "forbidden" without both permissions, "not-found" for a task that
//         doesn't exist or while the "tasks" switch is off, "invalid-input" for a taskId that isn't an id or
//         a tab that isn't one of the five.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import Papa from "papaparse";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any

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
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

// Noon on a Wednesday in the chapter's Pacific time.
const PINNED = "2027-02-10T20:00:00Z";
// 7:30 PM on Feb 5 in Pacific time, which is already Feb 6 in UTC.
const DONE_AT = new Date("2027-02-06T03:30:00Z");
const COLUMNS = ["Member", "Status", "Done on", "Member status"];

async function world(at: string = PINNED) {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date(at));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const insert = async (table: unknown, values: any) =>
    (await db.insert(table).values(values).returning())[0] as { id: string };

  await insert(s.chapterSettings, {
    name: "timeZone",
    value: "America/Los_Angeles",
  });
  const term = await insert(s.terms, {
    name: "Spring 2027",
    startsOn: "2027-01-19",
    endsOn: "2027-05-14",
    isCurrent: true,
  });
  await insert(s.featureSwitches, { name: "requirements", state: "everyone" });
  await insert(s.featureSwitches, { name: "tasks", state: "everyone" });
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  let n = 0;
  const member = (first = "Test", last?: string) => {
    n += 1;
    return insert(s.members, {
      firstName: first,
      lastName: last ?? `Person${n}`,
      email: `person${n}@example.test`,
    });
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
  const type = await insert(s.accountTypes, { name: "Active" });
  /** A member with the account type the tasks below are for. */
  const person = async (first: string, last: string) => {
    const m = await member(first, last);
    await insert(s.memberAccountTypes, {
      memberId: m.id,
      termId: term.id,
      accountTypeId: type.id,
    });
    return m;
  };

  const maker = await grantedOnly("create-tasks");
  /** A task for everyone with the account type, plus these members by name. */
  const task = async (
    over: Record<string, unknown> = {},
    alsoMemberIds: string[] = [],
  ) => {
    const row = await insert(s.tasks, {
      title: "Sign the risk waiver",
      termId: term.id,
      dueOn: "2027-02-01",
      how: "form",
      createdByMemberId: maker.id,
      ...over,
    });
    await insert(s.taskAudiences, { taskId: row.id, accountTypeId: type.id });
    for (const memberId of alsoMemberIds) {
      await insert(s.taskAudiences, { taskId: row.id, memberId });
    }
    return row.id;
  };
  const submit = (
    taskId: string,
    m: { id: string },
    state: "submitted" | "sent-back" | "approved" = "submitted",
  ) =>
    insert(s.taskSubmissions, {
      taskId,
      memberId: m.id,
      answers: {},
      state,
    });
  /** What approving a form does: the submission is approved and the member is done. */
  const approve = async (
    taskId: string,
    m: { id: string },
    doneAt = DONE_AT,
  ) => {
    await submit(taskId, m, "approved");
    await insert(s.taskCompletions, { taskId, memberId: m.id, doneAt });
  };

  const tasks = await load("@root/server/tasks.ts");
  const actions = await load("@root/server/actions/tasks.ts");
  const rows = async (taskId: string) =>
    (await tasks.whosDone(db, await tasks.getTask(db, taskId))) as {
      member: { id: string; name: string };
      status: string | null;
      doneAt: Date | null;
      state: string;
    }[];
  const states = async (taskId: string) =>
    (await rows(taskId)).map((r) => [r.member.name, r.state]);

  const officer = await grantedOnly("create-tasks", "download-csvs");
  const actor = { memberId: officer.id };
  const download = (
    taskId: string,
    filter?: Record<string, unknown>,
    who: { memberId: string } | null = actor,
  ) => actions.downloadWhosDone(db, who, { taskId, filter });
  /** The downloaded file read the way a spreadsheet would. */
  const file = async (taskId: string, filter?: Record<string, unknown>) => {
    const r = await download(taskId, filter);
    expect(r.ok, JSON.stringify(r)).toBe(true);
    const parsed = Papa.parse<string[]>(
      (r.data.csv as string).replace(/^\uFEFF/, ""),
      { skipEmptyLines: true },
    );
    const [header, ...body] = parsed.data;
    return {
      fileName: r.data.fileName as string,
      header: header!,
      rows: body.map((cells) =>
        Object.fromEntries(header!.map((h, i) => [h, cells[i]!])),
      ) as Record<string, string>[],
    };
  };
  const names = (f: { rows: Record<string, string>[] }) =>
    f.rows.map((r) => r.Member);
  const auditActions = async () =>
    (
      (await db.select().from(s.auditLog)) as {
        action: string;
        actorMemberId: string;
      }[]
    ).filter((a) => a.action === "tasks.download");

  return {
    ...t,
    s,
    term,
    type,
    insert,
    member,
    grantedOnly,
    person,
    task,
    submit,
    approve,
    tasks,
    actions,
    rows,
    states,
    maker,
    officer,
    actor,
    download,
    file,
    names,
    auditActions,
  };
}

/** Five members of the Active type, one in each state a task past its due date can show. */
async function pastDue(w: Awaited<ReturnType<typeof world>>) {
  const ana = await w.person("Ana", "Adams");
  const ben = await w.person("Ben", "Brown");
  const cy = await w.person("Cy", "Clark");
  const dee = await w.person("Dee", "Dunn");
  const eli = await w.person("Eli", "East");
  const id = await w.task();
  await w.approve(id, ana);
  await w.submit(id, ben);
  await w.submit(id, cy, "sent-back");
  return { id, ana, ben, cy, dee, eli };
}

// ---- who's done: each member's state -----------------------------------------

describe("Who's done: each member's state", () => {
  it("Confirm every member a task covers shows once as done, waiting for approval, sent back or overdue after its due date, with their account type and when they did it", async () => {
    const w = await world();
    const { id, ana } = await pastDue(w);
    // Chosen by name as well as by account type, so counted once.
    const dup = await w.person("Fay", "Ford");
    await w.insert(w.s.taskAudiences, { taskId: id, memberId: dup.id });
    const outside = await w.member("Gus", "Gray");

    const rows = await w.rows(id);
    expect(rows.map((r) => [r.member.name, r.state])).toEqual([
      ["Ana Adams", "done"],
      ["Ben Brown", "waiting-for-approval"],
      ["Cy Clark", "sent-back"],
      ["Dee Dunn", "overdue"],
      ["Eli East", "overdue"],
      ["Fay Ford", "overdue"],
    ]);
    expect(rows.map((r) => r.member.id)).not.toContain(outside.id);
    expect(rows[0]).toMatchObject({ status: "Active", doneAt: DONE_AT });
    expect(rows[0]!.member.id).toBe(ana.id);
    expect(rows.slice(1).map((r) => r.doneAt)).toEqual([
      null,
      null,
      null,
      null,
      null,
    ]);
  });

  it("Confirm before its due date a member is done, waiting for approval or not yet due, and never overdue", async () => {
    const w = await world("2027-02-01T20:00:00Z");
    const ana = await w.person("Ana", "Adams");
    const ben = await w.person("Ben", "Brown");
    await w.person("Dee", "Dunn");
    const id = await w.task({ dueOn: "2027-02-19" });
    await w.approve(id, ana);
    await w.submit(id, ben);
    expect(await w.states(id)).toEqual([
      ["Ana Adams", "done"],
      ["Ben Brown", "waiting-for-approval"],
      ["Dee Dunn", "not-yet-due"],
    ]);
  });

  it("Confirm a member who has sent their form in stays waiting for approval after the due date, and is done once it is approved", async () => {
    const w = await world();
    const ben = await w.person("Ben", "Brown");
    const id = await w.task({ dueOn: "2027-01-25" });
    await w.submit(id, ben);
    expect(await w.states(id)).toEqual([["Ben Brown", "waiting-for-approval"]]);

    await w.db
      .update(w.s.taskSubmissions)
      .set({ state: "approved" })
      .where(
        (await load("drizzle-orm")).eq(w.s.taskSubmissions.memberId, ben.id),
      );
    await w.insert(w.s.taskCompletions, {
      taskId: id,
      memberId: ben.id,
      doneAt: DONE_AT,
    });
    const [row] = await w.rows(id);
    expect(row).toMatchObject({ state: "done", doneAt: DONE_AT });
  });

  it("Confirm a task with no form has members who are done, overdue or not yet due, and none waiting for approval", async () => {
    const w = await world();
    const ana = await w.person("Ana", "Adams");
    await w.person("Dee", "Dunn");
    const id = await w.task({ how: "tick" });
    await w.insert(w.s.taskCompletions, {
      taskId: id,
      memberId: ana.id,
      doneAt: DONE_AT,
    });
    expect(await w.states(id)).toEqual([
      ["Ana Adams", "done"],
      ["Dee Dunn", "overdue"],
    ]);
  });

  it("Confirm the due date itself is still not yet due, through the chapter's whole day, and the next day is overdue", async () => {
    const w = await world("2027-02-10T20:00:00Z");
    await w.person("Dee", "Dunn");
    const id = await w.task({ how: "tick", dueOn: "2027-02-10" });
    const clock = await load("@root/server/clock.ts");
    expect(await w.states(id)).toEqual([["Dee Dunn", "not-yet-due"]]);
    // 9 PM in Pacific time on Feb 10 is already Feb 11 in UTC.
    clock.pinClock(new Date("2027-02-11T05:00:00Z"));
    expect(await w.states(id)).toEqual([["Dee Dunn", "not-yet-due"]]);
    clock.pinClock(new Date("2027-02-11T20:00:00Z"));
    expect(await w.states(id)).toEqual([["Dee Dunn", "overdue"]]);
  });
});

// ---- download ----------------------------------------------------------------

describe("Downloading the table as a CSV", () => {
  it("Confirm each tab's file holds the members that tab shows and nobody else, named after the task, the tab and today", async () => {
    const w = await world();
    const ana = await w.person("Ana", "Adams");
    const ben = await w.person("Ben", "Brown");
    await w.person("Dee", "Dunn");
    await w.person("Eli", "East");
    const id = await w.task();
    await w.approve(id, ana);
    await w.submit(id, ben);

    const all = await w.file(id);
    expect(all.fileName).toBe("sign-the-risk-waiver-all-2027-02-10.csv");
    expect(w.names(all)).toEqual([
      "Ana Adams",
      "Ben Brown",
      "Dee Dunn",
      "Eli East",
    ]);
    expect(w.names(await w.file(id, { tab: "all" }))).toEqual(w.names(all));

    const overdue = await w.file(id, { tab: "overdue" });
    expect(overdue.fileName).toBe(
      "sign-the-risk-waiver-overdue-2027-02-10.csv",
    );
    expect(w.names(overdue)).toEqual(["Dee Dunn", "Eli East"]);

    const waiting = await w.file(id, { tab: "waiting-for-approval" });
    expect(waiting.fileName).toBe(
      "sign-the-risk-waiver-waiting-for-approval-2027-02-10.csv",
    );
    expect(w.names(waiting)).toEqual(["Ben Brown"]);

    const done = await w.file(id, { tab: "done" });
    expect(done.fileName).toBe("sign-the-risk-waiver-done-2027-02-10.csv");
    expect(w.names(done)).toEqual(["Ana Adams"]);
  });

  it("Confirm before the due date the Not yet due file holds those who haven't done it, and the Overdue file is just the headings", async () => {
    const w = await world("2027-02-01T20:00:00Z");
    const ana = await w.person("Ana", "Adams");
    const ben = await w.person("Ben", "Brown");
    await w.person("Dee", "Dunn");
    const id = await w.task({ dueOn: "2027-02-19" });
    await w.approve(id, ana);
    await w.submit(id, ben);

    const notYet = await w.file(id, { tab: "not-yet-due" });
    expect(notYet.fileName).toBe(
      "sign-the-risk-waiver-not-yet-due-2027-02-01.csv",
    );
    expect(w.names(notYet)).toEqual(["Dee Dunn"]);
    const overdue = await w.file(id, { tab: "overdue" });
    expect(overdue.header).toEqual(COLUMNS);
    expect(overdue.rows).toEqual([]);
  });

  it("Confirm the file has the table's columns and cells: the status words, the day they did it in the chapter's time zone, and their account type", async () => {
    const w = await world();
    const { id } = await pastDue(w);
    // Covered by name only, so no account type to show.
    const fay = await w.member("Fay", "Ford");
    await w.insert(w.s.taskAudiences, { taskId: id, memberId: fay.id });

    const f = await w.file(id);
    expect(f.header).toEqual(COLUMNS);
    expect(f.rows).toEqual([
      {
        Member: "Ana Adams",
        Status: "Done",
        "Done on": "2027-02-05",
        "Member status": "Active",
      },
      {
        Member: "Ben Brown",
        Status: "Waiting for approval",
        "Done on": "",
        "Member status": "Active",
      },
      {
        Member: "Cy Clark",
        Status: "Sent back",
        "Done on": "",
        "Member status": "Active",
      },
      {
        Member: "Dee Dunn",
        Status: "Overdue",
        "Done on": "",
        "Member status": "Active",
      },
      {
        Member: "Eli East",
        Status: "Overdue",
        "Done on": "",
        "Member status": "Active",
      },
      {
        Member: "Fay Ford",
        Status: "Overdue",
        "Done on": "",
        "Member status": "",
      },
    ]);
  });

  it("Confirm a search narrows the file to the members whose name contains it, ignoring case, within the tab", async () => {
    const w = await world();
    const { id } = await pastDue(w);

    expect(w.names(await w.file(id, { search: "BROWN" }))).toEqual([
      "Ben Brown",
    ]);
    expect(w.names(await w.file(id, { search: "ana ad" }))).toEqual([
      "Ana Adams",
    ]);
    expect(w.names(await w.file(id, { search: "  east  " }))).toEqual([
      "Eli East",
    ]);
    expect(w.names(await w.file(id, { search: "   " }))).toHaveLength(5);
    // Ben is waiting, so he isn't in the Overdue tab even though his name matches.
    expect(
      w.names(await w.file(id, { tab: "overdue", search: "brown" })),
    ).toEqual([]);
    expect(w.names(await w.file(id, { tab: "overdue", search: "d" }))).toEqual([
      "Dee Dunn",
    ]);
    // The search is not part of the file's name.
    expect(
      (await w.file(id, { tab: "overdue", search: "dunn" })).fileName,
    ).toBe("sign-the-risk-waiver-overdue-2027-02-10.csv");
  });

  it("Confirm a tab nobody is in gives a file of just the headings", async () => {
    const w = await world();
    await w.person("Dee", "Dunn");
    const id = await w.task({ how: "tick" });
    const f = await w.file(id, { tab: "done" });
    expect(f.header).toEqual(COLUMNS);
    expect(f.rows).toEqual([]);
  });

  it("Confirm the file name is the title in lower case with hyphens between words, whatever punctuation the title has", async () => {
    const w = await world();
    await w.person("Dee", "Dunn");
    const id = await w.task({ title: `  Sign the "Risk" Waiver!  (2027) ` });
    expect((await w.file(id, { tab: "overdue" })).fileName).toBe(
      "sign-the-risk-waiver-2027-overdue-2027-02-10.csv",
    );
  });

  it("Confirm a member's name that a spreadsheet would run as a formula is made harmless in the file", async () => {
    const w = await world();
    await w.person('=HYPERLINK("http://x.test")', "Dunn");
    const id = await w.task({ how: "tick" });
    const f = await w.file(id);
    expect(f.rows[0]!.Member).not.toMatch(/^=/);
    expect(f.rows[0]!.Member).toContain("HYPERLINK");
  });

  it("Confirm the dues task's table can be downloaded too", async () => {
    const w = await world();
    const ana = await w.person("Ana", "Adams");
    await w.person("Dee", "Dunn");
    const id = await w.task({
      how: "dues",
      title: "Pay Spring 2027 dues",
      dueOn: "2027-03-19",
    });
    await w.insert(w.s.taskCompletions, {
      taskId: id,
      memberId: ana.id,
      doneAt: DONE_AT,
    });
    const f = await w.file(id, { tab: "not-yet-due" });
    expect(f.fileName).toBe("pay-spring-2027-dues-not-yet-due-2027-02-10.csv");
    expect(f.rows).toEqual([
      expect.objectContaining({ Member: "Dee Dunn", Status: "Not yet due" }),
    ]);
  });

  it("Confirm each download is audited once, without what the file holds, and a refused one is not", async () => {
    const w = await world();
    const { id } = await pastDue(w);
    expect(await w.auditActions()).toEqual([]);
    await w.file(id, { tab: "overdue" });
    const after = await w.auditActions();
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      action: "tasks.download",
      actorMemberId: w.officer.id,
    });
    expect(
      JSON.stringify(await w.db.select().from(w.s.auditLog)),
    ).not.toContain("Dunn");
    const plain = await w.member();
    expect((await w.download(id, {}, { memberId: plain.id })).ok).toBe(false);
    await w.download(id, { tab: "nope" });
    expect(await w.auditActions()).toHaveLength(1);
  });
});

// ---- who may, and the switch -------------------------------------------------

describe("Who may download the table, and the tasks switch", () => {
  it("Confirm the file needs both 'Download CSVs' and 'Create tasks', whoever made the task, and nobody signed in may", async () => {
    const w = await world();
    const { id } = await pastDue(w);
    const csvOnly = await w.grantedOnly("download-csvs");
    const plain = await w.member();
    // The task's maker has "Create tasks" but not "Download CSVs".
    for (const who of [csvOnly, w.maker, plain]) {
      expect(await w.download(id, {}, { memberId: who.id })).toEqual({
        ok: false,
        error: "forbidden",
      });
    }
    expect((await w.download(id, {}, null)).error).toBe("not-signed-in");
    expect(await w.auditActions()).toEqual([]);
    // The officer with both didn't make the task, and gets the file.
    expect((await w.download(id)).ok).toBe(true);
    expect(await w.auditActions()).toHaveLength(1);
  });

  it("Confirm a task that doesn't exist is not found, and an id or tab that isn't one is invalid input", async () => {
    const w = await world();
    const { id } = await pastDue(w);
    expect(await w.download("5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a11")).toEqual({
      ok: false,
      error: "not-found",
    });
    const badId = await w.download("not-an-id");
    expect(badId.error).toBe("invalid-input");
    const badTab = await w.download(id, { tab: "nope" });
    expect(badTab.error).toBe("invalid-input");
    expect(await w.auditActions()).toEqual([]);
  });

  it("Confirm the download answers not found while the tasks switch is off, even for an admin, and nothing is audited", async () => {
    const w = await world();
    const { id } = await pastDue(w);
    await w.db
      .update(w.s.featureSwitches)
      .set({ state: "off" })
      .where((await load("drizzle-orm")).eq(w.s.featureSwitches.name, "tasks"));
    (await load("@root/server/features/check.ts")).clearSwitchCache();
    const admin = await w.member();
    await w.db.insert(w.s.admins).values({ memberId: admin.id });
    for (const who of [{ memberId: admin.id }, w.actor]) {
      expect(await w.download(id, {}, who)).toEqual({
        ok: false,
        error: "not-found",
      });
    }
    expect(await w.auditActions()).toEqual([]);
  });
});
