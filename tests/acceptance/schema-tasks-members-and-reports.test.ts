// The task, transition, preference, saved filter and saved report tables and
// columns, checked by what the database refuses and what it does when a
// parent row is deleted. Vitest integration tests (PGlite), one fresh
// database each.
import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECK,
  FOREIGN_KEY,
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

describe("Kinds of task", () => {
  it("Confirm a task can be done by tick, transition, dues or form, and no other way", async () => {
    for (const how of ["tick", "transition", "dues", "form"]) {
      expect(await make.task(c, undefined, { how })).toBeTruthy();
    }
    const term = await make.term(c);
    expect(
      await tryInsert(c, "tasks", {
        title: "Odd",
        term_id: term,
        due_on: "2100-01-01",
        how: "email",
      }),
    ).toBe(CHECK);
  });

  it("Confirm a term has one dues task", async () => {
    const duesTerm = await make.term(c);
    await make.task(c, undefined, { how: "dues", dues_term_id: duesTerm });
    expect(
      await tryInsert(c, "tasks", {
        title: "Second dues task",
        term_id: await make.term(c),
        due_on: "2100-01-01",
        how: "dues",
        dues_term_id: duesTerm,
      }),
    ).toBe(UNIQUE);
  });

  it("Confirm any number of tasks can have no dues term", async () => {
    await make.task(c);
    expect(await make.task(c)).toBeTruthy();
  });

  it("Confirm a term can't be deleted while a dues task points at it", async () => {
    const duesTerm = await make.term(c);
    const task = await make.task(c, undefined, {
      how: "dues",
      dues_term_id: duesTerm,
    });
    await expectOnDelete(c, "restrict", {
      parent: { table: "terms", where: "id = $1", params: [duesTerm] },
      child: { table: "tasks", where: "id = $1", params: [task] },
    });
  });

  it("Confirm a task deletes its uploads after approval unless told otherwise", async () => {
    const row = await insert(c, "tasks", {
      title: unique("Task"),
      term_id: await make.term(c),
      due_on: "2100-01-01",
    });
    expect(row.delete_uploads).toBe("after-approval");
  });

  it("Confirm a task's upload rule is after-approval or when-task-closes", async () => {
    expect(
      await make.task(c, undefined, { delete_uploads: "when-task-closes" }),
    ).toBeTruthy();
    const term = await make.term(c);
    expect(
      await tryInsert(c, "tasks", {
        title: "Odd",
        term_id: term,
        due_on: "2100-01-01",
        delete_uploads: "never",
      }),
    ).toBe(CHECK);
  });

  it("Confirm deleting the member who approves a task keeps the task and empties its approver", async () => {
    const approver = await make.member(c);
    const task = await make.task(c, undefined, {
      approver_member_id: approver,
    });
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [approver] },
      child: {
        table: "tasks",
        where: "id = $1",
        params: [task],
        column: "approver_member_id",
      },
    });
  });
});

describe("Task forms", () => {
  async function section(taskId: string, extra: Record<string, unknown> = {}) {
    return insert(c, "task_form_sections", {
      task_id: taskId,
      position: 0,
      title: "Section",
      ...extra,
    });
  }
  async function question(taskId: string, extra: Record<string, unknown> = {}) {
    return {
      task_id: taskId,
      position: 0,
      kind: "short",
      label: "Your name",
      required: true,
      options: null,
      ...extra,
    };
  }

  it("Confirm deleting a task deletes its form's sections, questions and submissions", async () => {
    const task = await make.task(c);
    const sec = await section(task);
    const q = await insert(c, "task_questions", await question(task));
    const member = await make.member(c);
    await insert(c, "task_submissions", {
      task_id: task,
      member_id: member,
      answers: {},
      state: "submitted",
      submitted_at: "2100-01-01T12:00:00Z",
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "tasks", where: "id = $1", params: [task] },
      child: {
        table: "task_form_sections",
        where: "id = $1",
        params: [sec.id],
      },
    });
    // The question and the submission went with the task as well.
    expect(
      (await c.query("select 1 from task_questions where id = $1", [q.id]))
        .rows,
    ).toHaveLength(0);
    expect(
      (
        await c.query("select 1 from task_submissions where task_id = $1", [
          task,
        ])
      ).rows,
    ).toHaveLength(0);
  });

  it("Confirm deleting the section a section leads to empties where it leads", async () => {
    const task = await make.task(c);
    const next = await section(task, { position: 1 });
    const first = await section(task, { next_section_id: next.id });
    await expectOnDelete(c, "set null", {
      parent: {
        table: "task_form_sections",
        where: "id = $1",
        params: [next.id],
      },
      child: {
        table: "task_form_sections",
        where: "id = $1",
        params: [first.id],
        column: "next_section_id",
      },
    });
  });

  it("Confirm a question is a short answer, paragraph, choice, checkboxes, dropdown, date or file", async () => {
    const task = await make.task(c);
    for (const kind of [
      "short",
      "paragraph",
      "choice",
      "checkboxes",
      "dropdown",
      "date",
      "file",
    ]) {
      expect(
        await tryInsert(c, "task_questions", await question(task, { kind })),
      ).toBeNull();
    }
    expect(
      await tryInsert(
        c,
        "task_questions",
        await question(task, { kind: "rating" }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm a question must have a label", async () => {
    const task = await make.task(c);
    expect(
      await tryInsert(
        c,
        "task_questions",
        await question(task, { label: null }),
      ),
    ).toBe(NOT_NULL);
  });

  it("Confirm deleting a section deletes its questions", async () => {
    const task = await make.task(c);
    const sec = await section(task);
    const q = await insert(
      c,
      "task_questions",
      await question(task, { section_id: sec.id }),
    );
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "task_form_sections",
        where: "id = $1",
        params: [sec.id],
      },
      child: { table: "task_questions", where: "id = $1", params: [q.id] },
    });
  });

  it("Confirm a question needn't belong to a section", async () => {
    const task = await make.task(c);
    const q = await insert(c, "task_questions", await question(task));
    expect(q.section_id).toBeNull();
  });
});

describe("Task form submissions", () => {
  async function submission(extra: Record<string, unknown> = {}) {
    return {
      task_id: await make.task(c),
      member_id: await make.member(c),
      answers: { q1: "Yes" },
      state: "submitted",
      submitted_at: "2100-01-01T12:00:00Z",
      ...extra,
    };
  }

  it("Confirm a member has one submission per task", async () => {
    const values = await submission();
    await insert(c, "task_submissions", values);
    expect(await tryInsert(c, "task_submissions", values)).toBe(UNIQUE);
  });

  it("Confirm a submission is submitted, approved or sent back", async () => {
    for (const state of ["submitted", "approved", "sent-back"]) {
      expect(
        await tryInsert(c, "task_submissions", await submission({ state })),
      ).toBeNull();
    }
    expect(
      await tryInsert(
        c,
        "task_submissions",
        await submission({ state: "lost" }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm a submission must have answers", async () => {
    expect(
      await tryInsert(
        c,
        "task_submissions",
        await submission({ answers: null }),
      ),
    ).toBe(NOT_NULL);
  });

  it("Confirm deleting a member deletes their submissions, and deleting who decided one keeps it", async () => {
    const decider = await make.member(c);
    const a = await submission({ decided_by_member_id: decider });
    await insert(c, "task_submissions", a);
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [decider] },
      child: {
        table: "task_submissions",
        where: "task_id = $1 and member_id = $2",
        params: [a.task_id, a.member_id],
        column: "decided_by_member_id",
      },
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [a.member_id] },
      child: {
        table: "task_submissions",
        where: "task_id = $1 and member_id = $2",
        params: [a.task_id, a.member_id],
      },
    });
  });
});

describe("Transitions between terms", () => {
  async function transition(extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      position_id: await make.position(c),
      from_term_id: await make.term(c),
      to_term_id: await make.term(c),
      task_id: await make.task(c, undefined, { how: "transition" }),
      ...extra,
    };
  }

  it("Confirm a position has one transition into each term", async () => {
    const first = await transition();
    await insert(c, "position_transitions", first);
    expect(
      await tryInsert(c, "position_transitions", {
        ...(await transition()),
        position_id: first.position_id,
        to_term_id: first.to_term_id,
      }),
    ).toBe(UNIQUE);
    expect(
      await tryInsert(c, "position_transitions", {
        ...(await transition()),
        position_id: first.position_id,
      }),
    ).toBeNull();
  });

  it("Confirm a task belongs to one transition", async () => {
    const first = await transition();
    await insert(c, "position_transitions", first);
    expect(
      await tryInsert(c, "position_transitions", {
        ...(await transition()),
        task_id: first.task_id,
      }),
    ).toBe(UNIQUE);
  });

  it("Confirm deleting a transition's task deletes the transition", async () => {
    const values = await transition();
    const row = await insert(c, "position_transitions", values);
    await expectOnDelete(c, "cascade", {
      parent: { table: "tasks", where: "id = $1", params: [values.task_id] },
      child: {
        table: "position_transitions",
        where: "id = $1",
        params: [row.id],
      },
    });
  });

  it("Confirm deleting who completed a transition keeps it and empties who", async () => {
    const closer = await make.member(c);
    const row = await insert(
      c,
      "position_transitions",
      await transition({
        completed_at: "2100-01-01T12:00:00Z",
        completed_by_member_id: closer,
      }),
    );
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [closer] },
      child: {
        table: "position_transitions",
        where: "id = $1",
        params: [row.id],
        column: "completed_by_member_id",
      },
    });
  });

  it("Confirm a position or term can't be deleted while a transition points at it", async () => {
    const values = await transition();
    const row = await insert(c, "position_transitions", values);
    for (const [table, id] of [
      ["positions", values.position_id],
      ["terms", values.from_term_id],
      ["terms", values.to_term_id],
    ] as const) {
      await expectOnDelete(c, "restrict", {
        parent: { table, where: "id = $1", params: [id] },
        child: {
          table: "position_transitions",
          where: "id = $1",
          params: [row.id],
        },
      });
    }
  });

  it("Confirm a transition can't point at a position that doesn't exist", async () => {
    expect(
      await tryInsert(
        c,
        "position_transitions",
        await transition({
          position_id: "00000000-0000-4000-8000-000000000042",
        }),
      ),
    ).toBe(FOREIGN_KEY);
  });
});

describe("Member preferences", () => {
  it("Confirm a member has one value per preference name", async () => {
    const member = await make.member(c);
    const values = {
      member_id: member,
      name: "home-blocks",
      value: { order: [] },
    };
    await insert(c, "member_preferences", values);
    expect(await tryInsert(c, "member_preferences", values)).toBe(UNIQUE);
    expect(
      await tryInsert(c, "member_preferences", {
        ...values,
        name: "shared-files-view",
      }),
    ).toBeNull();
  });

  it("Confirm a preference must have a value", async () => {
    expect(
      await tryInsert(c, "member_preferences", {
        member_id: await make.member(c),
        name: "home-blocks",
        value: null,
      }),
    ).toBe(NOT_NULL);
  });

  it("Confirm deleting a member deletes their preferences", async () => {
    const member = await make.member(c);
    await insert(c, "member_preferences", {
      member_id: member,
      name: "home-blocks",
      value: {},
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [member] },
      child: {
        table: "member_preferences",
        where: "member_id = $1",
        params: [member],
      },
    });
  });
});

describe("Saved filters", () => {
  async function filter(extra: Record<string, unknown> = {}) {
    return {
      member_id: await make.member(c),
      name: "Juniors",
      filter: { pnmClass: "2027" },
      ...extra,
    };
  }

  it("Confirm an officer can't save two filters with the same name, whatever its case", async () => {
    const first = await filter();
    await insert(c, "saved_filters", first);
    expect(
      await tryInsert(c, "saved_filters", { ...first, name: "JUNIORS" }),
    ).toBe(UNIQUE);
  });

  it("Confirm two officers can each save a filter with the same name", async () => {
    await insert(c, "saved_filters", await filter());
    expect(await tryInsert(c, "saved_filters", await filter())).toBeNull();
  });

  it("Confirm a saved filter must have a name and a filter", async () => {
    expect(
      await tryInsert(c, "saved_filters", await filter({ name: null })),
    ).toBe(NOT_NULL);
    expect(
      await tryInsert(c, "saved_filters", await filter({ filter: null })),
    ).toBe(NOT_NULL);
  });

  it("Confirm deleting an officer deletes their saved filters", async () => {
    const values = await filter();
    const row = await insert(c, "saved_filters", values);
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "members",
        where: "id = $1",
        params: [values.member_id],
      },
      child: { table: "saved_filters", where: "id = $1", params: [row.id] },
    });
  });
});

describe("Saved reports", () => {
  async function report(extra: Record<string, unknown> = {}) {
    return {
      member_id: await make.member(c),
      name: "Who attended",
      subject: "attendance",
      columns: ["name"],
      filters: {},
      ...extra,
    };
  }

  it("Confirm a saved report starts on the current term, as a table", async () => {
    const row = await insert(c, "saved_reports", await report());
    expect(row.term).toBe("current");
    expect(row.view).toBe("table");
  });

  it("Confirm a report is about members, credit, events, attendance or money", async () => {
    for (const subject of [
      "members",
      "credit",
      "events",
      "attendance",
      "money",
    ]) {
      expect(
        await tryInsert(c, "saved_reports", await report({ subject })),
      ).toBeNull();
    }
    expect(
      await tryInsert(c, "saved_reports", await report({ subject: "weather" })),
    ).toBe(CHECK);
  });

  it("Confirm a report is shown as a table, bar chart or line chart", async () => {
    for (const view of ["table", "bar", "line"]) {
      expect(
        await tryInsert(c, "saved_reports", await report({ view })),
      ).toBeNull();
    }
    expect(
      await tryInsert(c, "saved_reports", await report({ view: "pie" })),
    ).toBe(CHECK);
  });

  it("Confirm a report must have a name, columns and filters", async () => {
    for (const column of ["name", "columns", "filters"]) {
      expect(
        await tryInsert(c, "saved_reports", await report({ [column]: null })),
      ).toBe(NOT_NULL);
    }
  });

  it("Confirm a saved report is private unless it is saved as shared", async () => {
    const row = await insert(c, "saved_reports", await report());
    expect(row.shared).toBe(false);
    const shared = await insert(
      c,
      "saved_reports",
      await report({ shared: true }),
    );
    expect(shared.shared).toBe(true);
  });

  it("Confirm a report must say whether it is shared", async () => {
    expect(
      await tryInsert(c, "saved_reports", await report({ shared: null })),
    ).toBe(NOT_NULL);
  });

  it("Confirm deleting a member deletes their saved reports", async () => {
    const values = await report();
    const row = await insert(c, "saved_reports", values);
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "members",
        where: "id = $1",
        params: [values.member_id],
      },
      child: { table: "saved_reports", where: "id = $1", params: [row.id] },
    });
  });
});
