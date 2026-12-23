// Acceptance tests for sections and branching in task forms, server side. Vitest
// + PGlite. The screens are in form-sections.spec.ts; forms without sections are
// in task-forms.test.ts.
//
// The interface these tests build to.
//   server/actions/tasks.ts
//     saveForm(db, actor, { taskId, sections, questions })
//         sections, in order: { id: uuid (chosen by the caller, kept for a section
//         already saved), title, nextSectionId: a listed section's id | null }.
//         null means the form is submitted after that section. sections is [] when
//         left out. A section may carry a description: trimmed, at most 500
//         characters (more is "invalid-input"), and left out or empty means
//         none, stored as null. With sections, every question carries sectionId, and a choice
//         or dropdown option may carry goTo: a listed section's id | "submit".
//         A nextSectionId or goTo naming the same or an earlier section is refused
//         "invalid-input" with "Section 3 can't go back to section 1. Choose a
//         later section or Submit form." (the sections' positions), saving nothing.
//     submitForm(db, actor, { taskId, answers })
//         The path starts at the first section. After a section, the last question
//         in it whose chosen option has a goTo decides where to go; otherwise the
//         section's nextSectionId does. Only required questions on that path are
//         required, and answers to the other sections' questions aren't stored.
//   server/tasks.ts
//     getTaskForm(db, access, taskId) -> { sections: [{ id, title, description,
//         nextSectionId }] (description is "" for none),
//         questions: [{ ..., sectionId, options: [{ label, goTo? }] }] }
/* eslint-disable @typescript-eslint/no-explicit-any */
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> };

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

const messages = (r: unknown) => JSON.stringify(r);

async function world() {
  const clock = await load("@root/server/clock.ts");
  clock.pinClock(new Date("2027-02-10T20:00:00Z"));
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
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
  for (const name of ["requirements", "tasks", "form-builder"]) {
    await insert(s.featureSwitches, { name, state: "everyone" });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();

  const actions = await load("@root/server/actions/tasks.ts");
  const tasks = await load("@root/server/tasks.ts");
  const { loadAccess } = await load("@root/server/permissions/check.ts");

  const officer = await member();
  const role = await insert(s.roles, { name: "Form officer" });
  for (const permission of ["create-tasks", "approve-form-answers"]) {
    await insert(s.rolePermissions, { roleId: role.id, permission });
  }
  await insert(s.grants, {
    roleId: role.id,
    termId: term.id,
    memberId: officer.id,
  });
  const who = (m: { id: string }) => ({ memberId: m.id });
  const filler = await member();

  /** A task done by a form, for the one member, with no questions yet. */
  const formTask = async () => {
    const made = await actions.createTask(db, who(officer), {
      title: "Spring transcript",
      termId: term.id,
      dueOn: "2027-03-19",
      how: "form",
      approverMemberId: officer.id,
      audience: { memberIds: [filler.id] },
    });
    expect(made.ok, messages(made)).toBe(true);
    return made.data.id as string;
  };
  const save = (taskId: string, sections: any[], questions: any[]) =>
    actions.saveForm(db, who(officer), { taskId, sections, questions });
  const form = async (taskId: string, as = officer) =>
    tasks.getTaskForm(db, await loadAccess(db, as.id), taskId);
  /** Saves the form, expecting success, and gives the question ids by label. */
  const built = async (taskId: string, sections: any[], questions: any[]) => {
    const r = await save(taskId, sections, questions);
    expect(r.ok, messages(r)).toBe(true);
    const f = await form(taskId);
    return Object.fromEntries(
      f.questions.map((q: any) => [q.label, q.id as string]),
    ) as Record<string, string>;
  };
  const submit = (taskId: string, answers: unknown) =>
    actions.submitForm(db, who(filler), { taskId, answers });
  const own = async (taskId: string) =>
    tasks.getOwnSubmission(db, await loadAccess(db, filler.id), taskId);
  const rows = (taskId: string) =>
    db
      .select()
      .from(s.taskSubmissions)
      .where(eq(s.taskSubmissions.taskId, taskId)) as Promise<any[]>;

  return {
    db,
    s,
    actions,
    officer,
    filler,
    who,
    formTask,
    save,
    form,
    built,
    submit,
    own,
    rows,
  };
}

const short = (
  sectionId: string,
  label: string,
  over: Record<string, unknown> = {},
) => ({ sectionId, kind: "short", label, required: true, ...over });

const pick = (
  sectionId: string,
  label: string,
  options: { label: string; goTo?: string }[],
  over: Record<string, unknown> = {},
) => ({
  sectionId,
  kind: "choice",
  label,
  required: true,
  options,
  ...over,
});

/** Three sections in a row; the last one's end submits the form. */
function threeSections() {
  const [a, b, c] = [randomUUID(), randomUUID(), randomUUID()];
  const sections = [
    { id: a, title: "About you", nextSectionId: b },
    { id: b, title: "Tax forms", nextSectionId: c },
    { id: c, title: "Finish", nextSectionId: null as string | null },
  ];
  return { a, b, c, sections };
}

/** The sections as read back when none of them was given a description. */
const undescribed = (sections: object[]) =>
  sections.map((s) => ({ ...s, description: "" }));

/** "Yes" skips the tax forms; every section has a required question. */
function transferForm(kind: "choice" | "dropdown" = "choice") {
  const t = threeSections();
  const questions = [
    short(t.a, "Full name"),
    pick(
      t.a,
      "Transfer student",
      [{ label: "Yes", goTo: t.c }, { label: "No" }],
      { kind },
    ),
    short(t.b, "Tax ID"),
    short(t.c, "Signature"),
  ];
  return { ...t, questions };
}

describe("Saving a form with sections", () => {
  it("Confirm a form's sections, their order and where each goes next, each question's section and each option's branch read back as saved", async () => {
    const w = await world();
    const id = await w.formTask();
    const t = threeSections();
    await w.built(id, t.sections, [
      pick(t.a, "Transfer student", [
        { label: "Yes", goTo: t.c },
        { label: "Done already", goTo: "submit" },
        { label: "No" },
      ]),
      short(t.b, "Tax ID"),
      short(t.c, "Signature"),
    ]);

    const f = await w.form(id);
    expect(f.sections).toEqual(undescribed(t.sections));
    expect(f.questions.map((q: any) => [q.label, q.sectionId])).toEqual([
      ["Transfer student", t.a],
      ["Tax ID", t.b],
      ["Signature", t.c],
    ]);
    expect(f.questions[0].options).toEqual([
      { label: "Yes", goTo: t.c },
      { label: "Done already", goTo: "submit" },
      { label: "No" },
    ]);
    // The member filling it in reads the same form.
    expect(await w.form(id, w.filler)).toEqual(f);
  });

  it("Confirm a form saved without sections has none, and its required questions are all required", async () => {
    const w = await world();
    const id = await w.formTask();
    const r = await w.actions.saveForm(w.db, w.who(w.officer), {
      taskId: id,
      questions: [{ kind: "short", label: "Full name", required: true }],
    });
    expect(r.ok, messages(r)).toBe(true);
    const f = await w.form(id);
    expect(f.sections).toEqual([]);
    const sent = await w.submit(id, {});
    expect(sent.fieldErrors?.[f.questions[0].id]).toEqual([
      "Answer this question.",
    ]);
  });

  it("Confirm removing a section keeps the questions moved into the one before it, and the answers given to them", async () => {
    const w = await world();
    const id = await w.formTask();
    const t = threeSections();
    const ids = await w.built(id, t.sections, [
      short(t.a, "Full name"),
      short(t.b, "Tax ID"),
      short(t.c, "Signature"),
    ]);
    const answers = {
      [ids["Full name"]]: "Alex Kim",
      [ids["Tax ID"]]: "123",
      [ids["Signature"]]: "AK",
    };
    const sent = await w.submit(id, answers);
    expect(sent.ok, messages(sent)).toBe(true);

    const kept = [
      { id: t.a, title: "About you", nextSectionId: t.c },
      { id: t.c, title: "Finish", nextSectionId: null },
    ];
    await w.built(id, kept, [
      short(t.a, "Full name", { id: ids["Full name"] }),
      short(t.a, "Tax ID", { id: ids["Tax ID"] }),
      short(t.c, "Signature", { id: ids["Signature"] }),
    ]);

    const f = await w.form(id);
    expect(f.sections).toEqual(undescribed(kept));
    expect(f.questions.map((q: any) => [q.id, q.sectionId])).toEqual([
      [ids["Full name"], t.a],
      [ids["Tax ID"], t.a],
      [ids["Signature"], t.c],
    ]);
    expect((await w.own(id)).answers).toEqual(answers);
  });

  it("Confirm saving one task's form with another form's section ids leaves the other form as it was", async () => {
    const w = await world();
    const first = await w.formTask();
    const second = await w.formTask();
    const t = threeSections();
    await w.built(first, t.sections, [
      short(t.a, "Full name"),
      short(t.b, "Tax ID"),
      short(t.c, "Signature"),
    ]);
    const before = await w.form(first);
    expect(before.sections).toEqual(undescribed(t.sections));

    await w.save(
      second,
      [{ id: t.a, title: "Taken", nextSectionId: null }],
      [short(t.a, "Sneaky")],
    );

    expect(await w.form(first)).toEqual(before);
  });
});

describe("A section's description", () => {
  /** A form of three sections with one question each, ready to save again. */
  async function described() {
    const w = await world();
    const id = await w.formTask();
    const t = threeSections();
    const questions = [
      short(t.a, "Full name"),
      short(t.b, "Tax ID"),
      short(t.c, "Signature"),
    ];
    const withDescriptions = (...descriptions: (string | undefined)[]) =>
      t.sections.map((s, i) => ({ ...s, description: descriptions[i] }));
    const read = async () =>
      (await w.form(id)).sections.map((s: any) => s.description);
    /** What the table holds, in the sections' order. */
    const stored = async () => {
      const rows: any[] = await w.db
        .select()
        .from(w.s.taskFormSections)
        .where(eq(w.s.taskFormSections.taskId, id));
      return t.sections.map(
        (s) => rows.find((r) => r.id === s.id)?.description,
      );
    };
    return { w, id, t, questions, withDescriptions, read, stored };
  }

  it("Confirm each section of a form keeps its own description, trimmed and with its line breaks, and a section given none has none", async () => {
    const d = await described();
    await d.w.built(
      d.id,
      d.withDescriptions(
        "  Bring your passport.\nCopies are fine.  ",
        undefined,
        "Sign with your full name.",
      ),
      d.questions,
    );

    const own = [
      "Bring your passport.\nCopies are fine.",
      "",
      "Sign with your full name.",
    ];
    expect(await d.read()).toEqual(own);
    expect(await d.stored()).toEqual([own[0], null, own[2]]);
    // The member filling it in reads the same.
    expect(await d.w.form(d.id, d.w.filler)).toEqual(await d.w.form(d.id));
  });

  it("Confirm saving a section with its description emptied, or left out, removes it", async () => {
    const d = await described();
    await d.w.built(
      d.id,
      d.withDescriptions("About you.", "Tax.", "Done."),
      d.questions,
    );
    expect(await d.read()).toEqual(["About you.", "Tax.", "Done."]);

    await d.w.built(
      d.id,
      d.withDescriptions("", undefined, "Done."),
      d.questions,
    );

    expect(await d.read()).toEqual(["", "", "Done."]);
    expect(await d.stored()).toEqual([null, null, "Done."]);
  });

  it("Confirm a form saved without any descriptions, as before they existed, still saves and its sections have none", async () => {
    const d = await described();

    await d.w.built(d.id, d.t.sections, d.questions);

    expect((await d.w.form(d.id)).sections).toEqual(undescribed(d.t.sections));
    expect(await d.stored()).toEqual([null, null, null]);
  });

  it("Confirm a section's description can be 500 characters once trimmed, and a longer one is refused with nothing saved", async () => {
    const d = await described();
    const longest = "x".repeat(500);
    await d.w.built(
      d.id,
      d.withDescriptions(`  ${longest}  `, undefined, undefined),
      d.questions,
    );
    expect(await d.read()).toEqual([longest, "", ""]);
    const before = await d.w.form(d.id);

    const r = await d.w.save(
      d.id,
      d.withDescriptions("Changed", `${longest}x`, undefined),
      d.questions,
    );

    expect(r.ok, messages(r)).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(await d.w.form(d.id)).toEqual(before);
  });
});

describe("A branch that would loop back", () => {
  const refusal = (from: number, to: number) =>
    `Section ${from} can't go back to section ${to}. Choose a later section or Submit form.`;

  const loops: [string, string, (t: any) => void][] = [
    [
      "a section's next section is an earlier one",
      refusal(3, 1),
      (t) => (t.sections[2].nextSectionId = t.a),
    ],
    [
      "a section's next section is itself",
      refusal(2, 2),
      (t) => (t.sections[1].nextSectionId = t.b),
    ],
    [
      "an answer goes to an earlier section",
      refusal(3, 2),
      (t) =>
        t.questions.push(
          pick(t.c, "Start over", [{ label: "Yes", goTo: t.b }]),
        ),
    ],
    [
      "an answer goes to its own section",
      refusal(1, 1),
      (t) =>
        // Placed with section 1's other questions.
        t.questions.splice(
          2,
          0,
          pick(t.a, "Again", [{ label: "Yes", goTo: t.a }]),
        ),
    ],
  ];

  it.each(loops)(
    "Confirm saving a form where %s is refused with which section can't go back, and nothing is saved",
    async (_case, message, loop) => {
      const w = await world();
      const id = await w.formTask();
      const good = transferForm();
      await w.built(id, good.sections, good.questions);
      const before = await w.form(id);
      expect(before.sections).toEqual(undescribed(good.sections));

      const bad = transferForm();
      bad.sections[0].title = "Changed";
      loop(bad);
      const r = await w.save(id, bad.sections, bad.questions);

      expect(r.ok, messages(r)).toBe(false);
      expect(r.error).toBe("invalid-input");
      expect(messages(r)).toContain(message);
      expect(await w.form(id)).toEqual(before);
    },
  );
});

describe("Which questions are required", () => {
  for (const kind of ["choice", "dropdown"] as const) {
    it(`Confirm a required question in a section skipped by a ${kind} answer isn't required, and nothing sent for it is stored`, async () => {
      const w = await world();
      const id = await w.formTask();
      const t = transferForm(kind);
      const ids = await w.built(id, t.sections, t.questions);
      const path = {
        [ids["Full name"]]: "Alex Kim",
        [ids["Transfer student"]]: "Yes",
        [ids["Signature"]]: "AK",
      };

      const r = await w.submit(id, {
        ...path,
        [ids["Tax ID"]]: "typed before changing my mind",
      });

      expect(r.ok, messages(r)).toBe(true);
      expect((await w.own(id)).answers).toEqual(path);
    });
  }

  it("Confirm an answer that doesn't branch goes to the next section, whose required question is required", async () => {
    const w = await world();
    const id = await w.formTask();
    const t = transferForm();
    const ids = await w.built(id, t.sections, t.questions);

    const r = await w.submit(id, {
      [ids["Full name"]]: "Alex Kim",
      [ids["Transfer student"]]: "No",
      [ids["Signature"]]: "AK",
    });

    expect(r.ok, messages(r)).toBe(false);
    expect(r.error).toBe("invalid-input");
    expect(Object.keys(r.fieldErrors)).toEqual([ids["Tax ID"]]);
    expect(await w.rows(id)).toEqual([]);
  });

  it("Confirm required questions in the sections an answer leads through are still required", async () => {
    const w = await world();
    const id = await w.formTask();
    const t = transferForm();
    const ids = await w.built(id, t.sections, t.questions);

    const r = await w.submit(id, { [ids["Transfer student"]]: "Yes" });

    expect(r.ok, messages(r)).toBe(false);
    expect(Object.keys(r.fieldErrors).sort()).toEqual(
      [ids["Full name"], ids["Signature"]].sort(),
    );
    expect(await w.rows(id)).toEqual([]);
  });

  it("Confirm an answer that submits the form leaves every later section's questions not required", async () => {
    const w = await world();
    const id = await w.formTask();
    const t = threeSections();
    const ids = await w.built(id, t.sections, [
      pick(t.a, "Anything to add", [
        { label: "No", goTo: "submit" },
        { label: "Yes" },
      ]),
      short(t.b, "Tax ID"),
      short(t.c, "Signature"),
    ]);

    const r = await w.submit(id, {
      [ids["Anything to add"]]: "No",
      [ids["Signature"]]: "not on the path",
    });

    expect(r.ok, messages(r)).toBe(true);
    expect((await w.own(id)).answers).toEqual({
      [ids["Anything to add"]]: "No",
    });
  });

  it("Confirm a section set to skip ahead, or to submit, leaves the sections it passes over not required", async () => {
    const w = await world();
    const skip = await w.formTask();
    const t = threeSections();
    t.sections[0].nextSectionId = t.c;
    const ids = await w.built(skip, t.sections, [
      short(t.a, "Full name"),
      short(t.b, "Tax ID"),
      short(t.c, "Signature"),
    ]);
    const path = {
      [ids["Full name"]]: "Alex Kim",
      [ids["Signature"]]: "AK",
    };
    const r = await w.submit(skip, { ...path, [ids["Tax ID"]]: "123" });
    expect(r.ok, messages(r)).toBe(true);
    expect((await w.own(skip)).answers).toEqual(path);

    const stop = await w.formTask();
    const u = threeSections();
    u.sections[0].nextSectionId = null;
    const stopIds = await w.built(stop, u.sections, [
      short(u.a, "Full name"),
      short(u.b, "Tax ID"),
      short(u.c, "Signature"),
    ]);
    const only = { [stopIds["Full name"]]: "Alex Kim" };
    const stopped = await w.submit(stop, only);
    expect(stopped.ok, messages(stopped)).toBe(true);
    expect((await w.own(stop)).answers).toEqual(only);
  });

  it("Confirm with two branching answers in a section the later question's branch decides, and an answer with no branch leaves the earlier one deciding", async () => {
    const w = await world();
    const id = await w.formTask();
    const t = threeSections();
    const ids = await w.built(id, t.sections, [
      pick(t.a, "First", [{ label: "To the end", goTo: t.c }]),
      pick(t.a, "Second", [
        { label: "To tax forms", goTo: t.b },
        { label: "No change" },
      ]),
      short(t.b, "Tax ID"),
      short(t.c, "Signature"),
    ]);
    const both = {
      [ids["First"]]: "To the end",
      [ids["Signature"]]: "AK",
    };

    const later = await w.submit(id, {
      ...both,
      [ids["Second"]]: "To tax forms",
    });
    expect(later.ok, messages(later)).toBe(false);
    expect(Object.keys(later.fieldErrors)).toEqual([ids["Tax ID"]]);

    const earlier = await w.submit(id, {
      ...both,
      [ids["Second"]]: "No change",
    });
    expect(earlier.ok, messages(earlier)).toBe(true);
  });

  it("Confirm sending again along a different branch drops the answers from the section now skipped", async () => {
    const w = await world();
    const id = await w.formTask();
    const t = transferForm();
    const ids = await w.built(id, t.sections, t.questions);
    const long = {
      [ids["Full name"]]: "Alex Kim",
      [ids["Transfer student"]]: "No",
      [ids["Tax ID"]]: "123",
      [ids["Signature"]]: "AK",
    };
    const first = await w.submit(id, long);
    expect(first.ok, messages(first)).toBe(true);

    const second = await w.submit(id, {
      ...long,
      [ids["Transfer student"]]: "Yes",
    });

    expect(second.ok, messages(second)).toBe(true);
    expect(await w.rows(id)).toHaveLength(1);
    expect((await w.own(id)).answers).toEqual({
      [ids["Full name"]]: "Alex Kim",
      [ids["Transfer student"]]: "Yes",
      [ids["Signature"]]: "AK",
    });
  });
});
