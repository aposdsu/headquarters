// The event and calendar tables and columns, checked by what the database
// refuses and what it does when a parent row is deleted. There is no screen,
// so these are Vitest integration tests (PGlite), one fresh database each.
import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECK,
  FOREIGN_KEY,
  NOT_NULL,
  UNIQUE,
  count,
  expectOnDelete,
  freshDb,
  insert,
  make,
  one,
  raw,
  tryInsert,
  unique,
  type Client,
  type ForeignKeyCase,
  type OnDelete,
} from "./schema-helpers.ts";

let c: Client;
beforeEach(async () => {
  c = await freshDb();
});

const NOW = "2100-01-01T12:00:00Z";

describe("Event attendance decisions", () => {
  async function decision(extra: Record<string, unknown> = {}) {
    const event = await make.event(c);
    const member = await make.member(c);
    return {
      event,
      member,
      values: {
        event_id: event,
        member_id: member,
        decision: "approved",
        decided_at: NOW,
        ...extra,
      },
    };
  }

  it("Confirm a decision must be approved, rejected or excused", async () => {
    const { values } = await decision({ decision: "maybe" });
    expect(await tryInsert(c, "event_attendance_decisions", values)).toBe(
      CHECK,
    );
    for (const ok of ["approved", "rejected", "excused"]) {
      const next = await decision({ decision: ok });
      expect(
        await tryInsert(c, "event_attendance_decisions", next.values),
      ).toBeNull();
    }
  });

  it("Confirm a member has one decision per event", async () => {
    const { values } = await decision();
    await insert(c, "event_attendance_decisions", values);
    expect(await tryInsert(c, "event_attendance_decisions", values)).toBe(
      UNIQUE,
    );
  });

  it("Confirm a decision starts as not driving, with the event's own amounts", async () => {
    const { values } = await decision();
    const row = await insert(c, "event_attendance_decisions", values);
    expect(row.drove).toBe(false);
    expect(row.amounts).toBeNull();
  });

  it("Confirm a decision keeps its own amounts for each kind of credit", async () => {
    const { values } = await decision({ amounts: { "attending:0": 90 } });
    const row = await insert(c, "event_attendance_decisions", values);
    expect(row.amounts).toEqual({ "attending:0": 90 });
  });

  it("Confirm every foreign key on a decision does what the design says", async () => {
    const cases: [OnDelete, () => Promise<ForeignKeyCase>][] = [
      [
        "cascade",
        async () => {
          const { event, member, values } = await decision();
          await insert(c, "event_attendance_decisions", values);
          return {
            parent: { table: "events", where: "id = $1", params: [event] },
            child: {
              table: "event_attendance_decisions",
              where: "event_id = $1 and member_id = $2",
              params: [event, member],
            },
          };
        },
      ],
      [
        "cascade",
        async () => {
          const { event, member, values } = await decision();
          await insert(c, "event_attendance_decisions", values);
          return {
            parent: { table: "members", where: "id = $1", params: [member] },
            child: {
              table: "event_attendance_decisions",
              where: "event_id = $1 and member_id = $2",
              params: [event, member],
            },
          };
        },
      ],
      [
        "set null",
        async () => {
          const closer = await make.member(c);
          const { event, member, values } = await decision({
            decided_by_member_id: closer,
          });
          await insert(c, "event_attendance_decisions", values);
          return {
            parent: { table: "members", where: "id = $1", params: [closer] },
            child: {
              table: "event_attendance_decisions",
              where: "event_id = $1 and member_id = $2",
              params: [event, member],
              column: "decided_by_member_id",
            },
          };
        },
      ],
    ];
    for (const [rule, setup] of cases) {
      await expectOnDelete(c, rule, await setup());
    }
  });
});

describe("Event reminders", () => {
  const event = (extra: Record<string, unknown> = {}) => ({
    title: unique("Event"),
    starts_at: "2100-01-01T10:00:00Z",
    ends_at: "2100-01-01T11:00:00Z",
    ...extra,
  });

  it("Confirm an event's reminder starts as the evening before", async () => {
    expect((await insert(c, "events", event())).reminder).toBe(
      "evening-before",
    );
  });

  it("Confirm a reminder can be none, the evening before, 24 hours before or 2 hours before", async () => {
    for (const reminder of [
      "none",
      "evening-before",
      "24-hours-before",
      "2-hours-before",
    ]) {
      expect(await tryInsert(c, "events", event({ reminder }))).toBeNull();
    }
  });

  it("Confirm any other reminder is refused", async () => {
    for (const reminder of ["", "1-hour-before", "Evening-Before"]) {
      expect(await tryInsert(c, "events", event({ reminder }))).toBe(CHECK);
    }
  });

  it("Confirm an event must have a reminder setting", async () => {
    expect(await tryInsert(c, "events", event({ reminder: null }))).toBe(
      NOT_NULL,
    );
  });
});

describe("Approving the closing of an event", () => {
  const event = (extra: Record<string, unknown> = {}) => ({
    title: unique("Event"),
    starts_at: "2100-01-01T10:00:00Z",
    ends_at: "2100-01-01T11:00:00Z",
    ...extra,
  });

  it("Confirm an event starts with no approval", async () => {
    const row = await insert(c, "events", event());
    expect(row.close_approved_at).toBeNull();
    expect(row.close_approved_by_member_id).toBeNull();
  });

  it("Confirm an event can't be approved before it is closed", async () => {
    expect(
      await tryInsert(c, "events", event({ close_approved_at: NOW })),
    ).toBe(CHECK);
    expect(
      await tryInsert(
        c,
        "events",
        event({
          close_approved_at: NOW,
          close_approved_by_member_id: await make.member(c),
        }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm an approver needs a time of approval", async () => {
    expect(
      await tryInsert(
        c,
        "events",
        event({
          closed_at: NOW,
          closed_by_member_id: await make.member(c),
          close_approved_by_member_id: await make.member(c),
        }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm the member who closed an event can't be the one who approves it", async () => {
    const closer = await make.member(c);
    expect(
      await tryInsert(
        c,
        "events",
        event({
          closed_at: NOW,
          closed_by_member_id: closer,
          close_approved_at: NOW,
          close_approved_by_member_id: closer,
        }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm another member can approve a closed event", async () => {
    expect(
      await tryInsert(
        c,
        "events",
        event({
          closed_at: NOW,
          closed_by_member_id: await make.member(c),
          close_approved_at: NOW,
          close_approved_by_member_id: await make.member(c),
        }),
      ),
    ).toBeNull();
  });

  it("Confirm a closed event can be approved with a time and no approver", async () => {
    expect(
      await tryInsert(
        c,
        "events",
        event({
          closed_at: NOW,
          closed_by_member_id: await make.member(c),
          close_approved_at: NOW,
        }),
      ),
    ).toBeNull();
  });

  it("Confirm deleting the approver keeps the time of approval and empties who approved", async () => {
    const approver = await make.member(c);
    const row = await insert(
      c,
      "events",
      event({
        closed_at: NOW,
        closed_by_member_id: await make.member(c),
        close_approved_at: NOW,
        close_approved_by_member_id: approver,
      }),
    );
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [approver] },
      child: {
        table: "events",
        where: "id = $1",
        params: [row.id],
        column: "close_approved_by_member_id",
      },
    });
    expect(
      (
        await one(c, "select close_approved_at from events where id = $1", [
          row.id,
        ])
      ).close_approved_at,
    ).not.toBeNull();
  });
});

describe("Closing an event, guest answers and linked events", () => {
  it("Confirm deleting the member who closed an event keeps the event and empties who closed it", async () => {
    const closer = await make.member(c);
    const event = await make.event(c, {
      closed_at: NOW,
      closed_by_member_id: closer,
    });
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [closer] },
      child: {
        table: "events",
        where: "id = $1",
        params: [event],
        column: "closed_by_member_id",
      },
    });
  });

  it("Confirm an event remembers when its guests' answers were last read", async () => {
    const event = await make.event(c);
    expect(
      (
        await one(c, "select guest_answers_read_at from events where id = $1", [
          event,
        ])
      ).guest_answers_read_at,
    ).toBeNull();
    await c.query(
      "update events set guest_answers_read_at = $2 where id = $1",
      [event, NOW],
    );
    const read = await one(
      c,
      "select guest_answers_read_at from events where id = $1",
      [event],
    );
    expect(new Date(read.guest_answers_read_at).toISOString()).toBe(
      "2100-01-01T12:00:00.000Z",
    );
  });

  it("Confirm deleting a link between events leaves the events and empties their link", async () => {
    const link = await insert(c, "event_links", { name: "Rush week" });
    const event = await make.event(c, { link_id: link.id });
    await expectOnDelete(c, "set null", {
      parent: { table: "event_links", where: "id = $1", params: [link.id] },
      child: {
        table: "events",
        where: "id = $1",
        params: [event],
        column: "link_id",
      },
    });
  });

  it("Confirm deleting the member who linked events keeps the link and empties who made it", async () => {
    const maker = await make.member(c);
    const link = await insert(c, "event_links", {
      name: "Rush week",
      created_by_member_id: maker,
    });
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [maker] },
      child: {
        table: "event_links",
        where: "id = $1",
        params: [link.id],
        column: "created_by_member_id",
      },
    });
  });
});

describe("Credit that comes from events", () => {
  async function creditValues(extra: Record<string, unknown> = {}) {
    const term = await make.term(c);
    const requirement = await make.requirement(c, term);
    const member = await make.member(c);
    return {
      requirement_id: requirement,
      term_id: term,
      member_id: member,
      amount: 60,
      ...extra,
    };
  }

  it("Confirm credit added by hand starts with source hand and no event", async () => {
    const row = await insert(c, "credits", await creditValues());
    expect(row.source).toBe("hand");
    expect(row.event_id).toBeNull();
  });

  it("Confirm credit's source is hand, event or linked and nothing else", async () => {
    const event = await make.event(c);
    expect(
      await tryInsert(
        c,
        "credits",
        await creditValues({ source: "automatic", event_id: event }),
      ),
    ).toBe(CHECK);
    for (const source of ["event", "linked"]) {
      expect(
        await tryInsert(
          c,
          "credits",
          await creditValues({ source, event_id: event }),
        ),
      ).toBeNull();
    }
  });

  it("Confirm credit from an event must name its event, and hand credit must not", async () => {
    const event = await make.event(c);
    expect(
      await tryInsert(c, "credits", await creditValues({ source: "event" })),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "credits", await creditValues({ source: "linked" })),
    ).toBe(CHECK);
    expect(
      await tryInsert(
        c,
        "credits",
        await creditValues({ source: "hand", event_id: event }),
      ),
    ).toBe(CHECK);
  });

  it("Confirm deleting an event deletes the credit it gave and keeps hand credit", async () => {
    const event = await make.event(c);
    const given = await insert(
      c,
      "credits",
      await creditValues({ source: "event", event_id: event }),
    );
    const byHand = await insert(c, "credits", await creditValues());
    await expectOnDelete(c, "cascade", {
      parent: { table: "events", where: "id = $1", params: [event] },
      child: { table: "credits", where: "id = $1", params: [given.id] },
    });
    expect(await count(c, "credits", "id = $1", [byHand.id])).toBe(1);
  });
});

describe("Check-in by photo or typed code", () => {
  async function checkIn(extra: Record<string, unknown> = {}) {
    return {
      event_id: await make.event(c),
      member_id: await make.member(c),
      ...extra,
    };
  }

  it("Confirm check-in methods are qr, hand, photo and typed", async () => {
    for (const method of ["qr", "hand", "typed"]) {
      expect(
        await tryInsert(c, "event_check_ins", await checkIn({ method })),
      ).toBeNull();
    }
    expect(
      await tryInsert(c, "event_check_ins", await checkIn({ method: "email" })),
    ).toBe(CHECK);
  });

  it("Confirm a photo check-in names its photo and no other method does", async () => {
    const photo = await make.storedFile(c, "check-in-photo");
    expect(
      await tryInsert(
        c,
        "event_check_ins",
        await checkIn({ method: "photo", photo_file_id: photo }),
      ),
    ).toBeNull();
    expect(
      await tryInsert(c, "event_check_ins", await checkIn({ method: "photo" })),
    ).toBe(CHECK);
    for (const method of ["qr", "hand", "typed"]) {
      expect(
        await tryInsert(
          c,
          "event_check_ins",
          await checkIn({ method, photo_file_id: photo }),
        ),
      ).toBe(CHECK);
    }
  });

  it("Confirm a stored photo can't be deleted while a check-in uses it", async () => {
    const photo = await make.storedFile(c, "check-in-photo");
    const values = await checkIn({ method: "photo", photo_file_id: photo });
    await insert(c, "event_check_ins", values);
    await expectOnDelete(c, "restrict", {
      parent: { table: "stored_files", where: "id = $1", params: [photo] },
      child: {
        table: "event_check_ins",
        where: "event_id = $1 and member_id = $2",
        params: [values.event_id, values.member_id],
      },
    });
  });
});

describe("Guests added by organisers", () => {
  async function guest(extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      event_id: await make.event(c),
      name: "Pat Guest",
      ...extra,
    };
  }

  it("Confirm a guest starts as needs-action", async () => {
    const row = await insert(c, "event_guests", await guest());
    expect(row.answer).toBe("needs-action");
    expect(row.email).toBeNull();
  });

  it("Confirm a guest's answer is needs-action, yes, no or maybe", async () => {
    for (const answer of ["needs-action", "yes", "no", "maybe"]) {
      expect(
        await tryInsert(c, "event_guests", await guest({ answer })),
      ).toBeNull();
    }
    expect(
      await tryInsert(c, "event_guests", await guest({ answer: "later" })),
    ).toBe(CHECK);
  });

  it("Confirm a guest must have a name", async () => {
    expect(
      await tryInsert(c, "event_guests", await guest({ name: null })),
    ).toBe(NOT_NULL);
  });

  it("Confirm an event refuses the same email twice, whatever its case, and allows many guests with no email", async () => {
    const first = await guest({ email: "pat@example.com" });
    await insert(c, "event_guests", first);
    expect(
      await tryInsert(c, "event_guests", {
        ...first,
        id: raw("gen_random_uuid()"),
        email: "PAT@Example.com",
      }),
    ).toBe(UNIQUE);
    expect(
      await tryInsert(c, "event_guests", {
        ...first,
        id: raw("gen_random_uuid()"),
        name: "Someone else",
        email: "other@example.com",
      }),
    ).toBeNull();
    const noEmail = await guest();
    await insert(c, "event_guests", noEmail);
    expect(
      await tryInsert(c, "event_guests", {
        ...noEmail,
        id: raw("gen_random_uuid()"),
        name: "Another name-only guest",
      }),
    ).toBeNull();
  });

  it("Confirm two events can each have a guest with the same email", async () => {
    await insert(c, "event_guests", await guest({ email: "pat@example.com" }));
    expect(
      await tryInsert(
        c,
        "event_guests",
        await guest({ email: "pat@example.com" }),
      ),
    ).toBeNull();
  });

  it("Confirm deleting an event deletes its guests, and deleting who added a guest keeps the guest", async () => {
    const adder = await make.member(c);
    const a = await insert(
      c,
      "event_guests",
      await guest({ added_by_member_id: adder }),
    );
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [adder] },
      child: {
        table: "event_guests",
        where: "id = $1",
        params: [a.id],
        column: "added_by_member_id",
      },
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "events", where: "id = $1", params: [a.event_id] },
      child: { table: "event_guests", where: "id = $1", params: [a.id] },
    });
  });
});

describe("Waiting list", () => {
  async function waiting(extra: Record<string, unknown> = {}) {
    return {
      event_id: await make.event(c),
      member_id: await make.member(c),
      joined_at: NOW,
      ...extra,
    };
  }

  it("Confirm a member joins an event's waiting list once", async () => {
    const values = await waiting();
    const row = await insert(c, "event_waitlist", values);
    expect(row.ask_first).toBe(false);
    expect(await tryInsert(c, "event_waitlist", values)).toBe(UNIQUE);
  });

  it("Confirm the waiting list keeps the order people joined in", async () => {
    expect(
      await tryInsert(c, "event_waitlist", await waiting({ joined_at: null })),
    ).toBe(NOT_NULL);
  });

  it("Confirm deleting an event or a member takes them off the waiting list", async () => {
    const a = await waiting();
    await insert(c, "event_waitlist", a);
    await expectOnDelete(c, "cascade", {
      parent: { table: "events", where: "id = $1", params: [a.event_id] },
      child: {
        table: "event_waitlist",
        where: "event_id = $1 and member_id = $2",
        params: [a.event_id, a.member_id],
      },
    });
    const b = await waiting();
    await insert(c, "event_waitlist", b);
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [b.member_id] },
      child: {
        table: "event_waitlist",
        where: "event_id = $1 and member_id = $2",
        params: [b.event_id, b.member_id],
      },
    });
  });
});

describe("Carpools", () => {
  async function car(extra: Record<string, unknown> = {}) {
    return {
      event_id: await make.event(c),
      driver_id: await make.member(c),
      seats: 4,
      ...extra,
    };
  }

  it("Confirm a member offers one car per event", async () => {
    const values = await car();
    await insert(c, "event_cars", values);
    expect(await tryInsert(c, "event_cars", values)).toBe(UNIQUE);
  });

  it("Confirm a car has 1 to 20 seats", async () => {
    for (const seats of [0, 21, -1]) {
      expect(await tryInsert(c, "event_cars", await car({ seats }))).toBe(
        CHECK,
      );
    }
    for (const seats of [1, 20]) {
      expect(await tryInsert(c, "event_cars", await car({ seats }))).toBeNull();
    }
  });

  it("Confirm a car leaves at a minute of the day from 0 to 1439", async () => {
    for (const leaving_at of [-1, 1440]) {
      expect(await tryInsert(c, "event_cars", await car({ leaving_at }))).toBe(
        CHECK,
      );
    }
    for (const leaving_at of [0, 1439]) {
      expect(
        await tryInsert(c, "event_cars", await car({ leaving_at })),
      ).toBeNull();
    }
  });

  it("Confirm deleting an event or its driver deletes the car", async () => {
    const a = await car();
    await insert(c, "event_cars", a);
    await expectOnDelete(c, "cascade", {
      parent: { table: "events", where: "id = $1", params: [a.event_id] },
      child: {
        table: "event_cars",
        where: "event_id = $1 and driver_id = $2",
        params: [a.event_id, a.driver_id],
      },
    });
    const b = await car();
    await insert(c, "event_cars", b);
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [b.driver_id] },
      child: {
        table: "event_cars",
        where: "event_id = $1 and driver_id = $2",
        params: [b.event_id, b.driver_id],
      },
    });
  });

  describe("riders", () => {
    async function rider(extra: Record<string, unknown> = {}) {
      const values = await car();
      await insert(c, "event_cars", values);
      return {
        event_id: values.event_id,
        member_id: await make.member(c),
        driver_id: values.driver_id,
        ...extra,
      };
    }

    it("Confirm a rider has exactly one of a driver or who dropped them", async () => {
      const other = await make.member(c);
      const both = await rider({ dropped_by_id: other });
      expect(await tryInsert(c, "event_car_riders", both)).toBe(CHECK);
      const neither = await rider({ driver_id: null });
      expect(await tryInsert(c, "event_car_riders", neither)).toBe(CHECK);
      expect(await tryInsert(c, "event_car_riders", await rider())).toBeNull();
      const dropped = await rider({ driver_id: null, dropped_by_id: other });
      expect(await tryInsert(c, "event_car_riders", dropped)).toBeNull();
    });

    it("Confirm a member rides in one car per event", async () => {
      const values = await rider();
      await insert(c, "event_car_riders", values);
      expect(await tryInsert(c, "event_car_riders", values)).toBe(UNIQUE);
    });

    it("Confirm a rider can't sit in a car that doesn't exist for the event", async () => {
      const values = await rider();
      const stranger = await make.member(c);
      expect(
        await tryInsert(c, "event_car_riders", {
          ...values,
          driver_id: stranger,
        }),
      ).toBe(FOREIGN_KEY);
    });

    it("Confirm deleting a car, its event, the rider or the member who dropped them removes the rider's row", async () => {
      const cases: ((v: Record<string, unknown>) => ForeignKeyCase)[] = [
        (v) => ({
          parent: {
            table: "event_cars",
            where: "event_id = $1 and driver_id = $2",
            params: [v.event_id, v.driver_id],
          },
          child: riderRow(v),
        }),
        (v) => ({
          parent: { table: "events", where: "id = $1", params: [v.event_id] },
          child: riderRow(v),
        }),
        (v) => ({
          parent: { table: "members", where: "id = $1", params: [v.member_id] },
          child: riderRow(v),
        }),
      ];
      for (const build of cases) {
        const values = await rider();
        await insert(c, "event_car_riders", values);
        await expectOnDelete(c, "cascade", build(values));
      }
      const dropper = await make.member(c);
      const dropped = await rider({ driver_id: null, dropped_by_id: dropper });
      await insert(c, "event_car_riders", dropped);
      await expectOnDelete(c, "cascade", {
        parent: { table: "members", where: "id = $1", params: [dropper] },
        child: riderRow(dropped),
      });
    });

    function riderRow(v: Record<string, unknown>) {
      return {
        table: "event_car_riders",
        where: "event_id = $1 and member_id = $2",
        params: [v.event_id, v.member_id],
      };
    }
  });
});

describe("Meeting minutes", () => {
  async function minutes(extra: Record<string, unknown> = {}) {
    return {
      event_id: await make.event(c),
      drive_file_id: unique("doc"),
      url: "https://docs.google.com/document/d/abc",
      name: "Minutes",
      ...extra,
    };
  }

  it("Confirm an event has one set of minutes", async () => {
    const values = await minutes();
    await insert(c, "event_minutes", values);
    expect(await tryInsert(c, "event_minutes", values)).toBe(UNIQUE);
  });

  it("Confirm minutes must name their Drive file, address and name", async () => {
    for (const column of ["drive_file_id", "url", "name"]) {
      expect(
        await tryInsert(c, "event_minutes", await minutes({ [column]: null })),
      ).toBe(NOT_NULL);
    }
  });

  it("Confirm deleting an event deletes its minutes, and deleting who linked them keeps them", async () => {
    const linker = await make.member(c);
    const values = await minutes({ linked_by_member_id: linker });
    await insert(c, "event_minutes", values);
    await expectOnDelete(c, "set null", {
      parent: { table: "members", where: "id = $1", params: [linker] },
      child: {
        table: "event_minutes",
        where: "event_id = $1",
        params: [values.event_id],
        column: "linked_by_member_id",
      },
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "events", where: "id = $1", params: [values.event_id] },
      child: {
        table: "event_minutes",
        where: "event_id = $1",
        params: [values.event_id],
      },
    });
  });
});

describe("Who can see a calendar", () => {
  const targets = ["account_type_id", "group_id", "position_id", "member_id"];

  async function target(column: string) {
    switch (column) {
      case "account_type_id":
        return make.accountType(c);
      case "group_id":
        return make.group(c);
      case "position_id":
        return make.position(c);
      default:
        return make.member(c);
    }
  }

  it("Confirm each row of who can see a calendar names exactly one target", async () => {
    const calendar = await make.calendar(c);
    expect(
      await tryInsert(c, "calendar_audiences", { calendar_id: calendar }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "calendar_audiences", {
        calendar_id: calendar,
        group_id: await make.group(c),
        member_id: await make.member(c),
      }),
    ).toBe(CHECK);
    for (const column of targets) {
      expect(
        await tryInsert(c, "calendar_audiences", {
          calendar_id: calendar,
          [column]: await target(column),
        }),
      ).toBeNull();
    }
  });

  it("Confirm deleting a calendar or a member removes that audience row", async () => {
    const calendar = await make.calendar(c);
    const member = await make.member(c);
    const byMember = await insert(c, "calendar_audiences", {
      calendar_id: calendar,
      member_id: member,
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "members", where: "id = $1", params: [member] },
      child: {
        table: "calendar_audiences",
        where: "id = $1",
        params: [byMember.id],
      },
    });
    const other = await insert(c, "calendar_audiences", {
      calendar_id: calendar,
      group_id: await make.group(c),
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "calendars", where: "id = $1", params: [calendar] },
      child: {
        table: "calendar_audiences",
        where: "id = $1",
        params: [other.id],
      },
    });
  });

  it("Confirm a group, position or account type can't be deleted while a calendar is shown to it", async () => {
    for (const [table, column] of [
      ["groups", "group_id"],
      ["positions", "position_id"],
      ["account_types", "account_type_id"],
    ]) {
      const parent = await target(column);
      const row = await insert(c, "calendar_audiences", {
        calendar_id: await make.calendar(c),
        [column]: parent,
      });
      await expectOnDelete(c, "restrict", {
        parent: { table, where: "id = $1", params: [parent] },
        child: {
          table: "calendar_audiences",
          where: "id = $1",
          params: [row.id],
        },
      });
    }
  });
});

describe("Subscribed calendars", () => {
  it("Confirm a subscribed calendar keeps what HQ read from Google", async () => {
    const id = await make.calendar(c, {
      subscribed_google_id: "abc@group.calendar.google.com",
      google_name: "Campus events",
      sync_token: "token-1",
      read_at: NOW,
      read_failed_at: NOW,
    });
    const row = await one(c, "select * from calendars where id = $1", [id]);
    expect(row.google_name).toBe("Campus events");
    expect(row.sync_token).toBe("token-1");
    expect(new Date(row.read_at).toISOString()).toBe(
      "2100-01-01T12:00:00.000Z",
    );
  });

  it("Confirm two calendars can't subscribe to the same Google calendar", async () => {
    await make.calendar(c, { subscribed_google_id: "same@example.com" });
    expect(
      await tryInsert(c, "calendars", {
        name: unique("Calendar"),
        color: "red",
        subscribed_google_id: "same@example.com",
      }),
    ).toBe(UNIQUE);
  });

  it("Confirm many HQ's own calendars can have no Google calendar to read", async () => {
    await make.calendar(c);
    expect(
      await tryInsert(c, "calendars", {
        name: unique("Calendar"),
        color: "red",
      }),
    ).toBeNull();
  });

  it("Confirm a calendar is never both subscribed and a requirement's", async () => {
    const term = await make.term(c);
    const requirement = await make.requirement(c, term);
    expect(
      await tryInsert(c, "calendars", {
        name: unique("Calendar"),
        color: "red",
        requirement_id: requirement,
        subscribed_google_id: "both@example.com",
      }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "calendars", {
        name: unique("Calendar"),
        color: "red",
        requirement_id: requirement,
      }),
    ).toBeNull();
  });
});

describe("Events read from subscribed calendars", () => {
  async function subscribedEvent(extra: Record<string, unknown> = {}) {
    return {
      id: raw("gen_random_uuid()"),
      calendar_id: await make.calendar(c, {
        subscribed_google_id: unique("g") + "@example.com",
      }),
      google_event_id: unique("ev"),
      title: "Open house",
      starts_at: "2100-01-01T10:00:00Z",
      ends_at: "2100-01-01T11:00:00Z",
      all_day: false,
      location: null,
      description: null,
      html_link: "https://calendar.google.com/event?eid=1",
      ...extra,
    };
  }

  it("Confirm a calendar holds each Google event once", async () => {
    const values = await subscribedEvent();
    await insert(c, "subscribed_calendar_events", values);
    expect(
      await tryInsert(c, "subscribed_calendar_events", {
        ...values,
        id: raw("gen_random_uuid()"),
      }),
    ).toBe(UNIQUE);
    expect(
      await tryInsert(
        c,
        "subscribed_calendar_events",
        await subscribedEvent({ google_event_id: values.google_event_id }),
      ),
    ).toBeNull();
  });

  it("Confirm deleting a calendar deletes the events read from it", async () => {
    const row = await insert(
      c,
      "subscribed_calendar_events",
      await subscribedEvent(),
    );
    await expectOnDelete(c, "cascade", {
      parent: {
        table: "calendars",
        where: "id = $1",
        params: [row.calendar_id],
      },
      child: {
        table: "subscribed_calendar_events",
        where: "id = $1",
        params: [row.id],
      },
    });
  });
});

describe("Who can edit a calendar", () => {
  const MISSING = "00000000-0000-4000-8000-000000000042";
  const kinds = ["role_id", "group_id", "position_id", "member_id"] as const;

  async function makeRole() {
    return (await insert(c, "roles", { name: unique("Role") })).id as string;
  }
  async function makeTarget(column: (typeof kinds)[number]) {
    switch (column) {
      case "role_id":
        return makeRole();
      case "group_id":
        return make.group(c);
      case "position_id":
        return make.position(c);
      default:
        return make.member(c);
    }
  }

  it("Confirm a calendar's editors can be a role, a group, a position or a member", async () => {
    const calendar = await make.calendar(c);
    for (const column of kinds) {
      expect(
        await tryInsert(c, "calendar_editors", {
          calendar_id: calendar,
          [column]: await makeTarget(column),
        }),
      ).toBeNull();
    }
  });

  it("Confirm each row of editors names exactly one target", async () => {
    const calendar = await make.calendar(c);
    expect(
      await tryInsert(c, "calendar_editors", { calendar_id: calendar }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "calendar_editors", {
        calendar_id: calendar,
        role_id: await makeRole(),
        member_id: await make.member(c),
      }),
    ).toBe(CHECK);
    expect(
      await tryInsert(c, "calendar_editors", {
        calendar_id: calendar,
        group_id: await make.group(c),
        position_id: await make.position(c),
      }),
    ).toBe(CHECK);
  });

  it("Confirm an editor row can't name a calendar, role, group, position or member that doesn't exist", async () => {
    const calendar = await make.calendar(c);
    expect(
      await tryInsert(c, "calendar_editors", {
        calendar_id: MISSING,
        member_id: await make.member(c),
      }),
    ).toBe(FOREIGN_KEY);
    for (const column of kinds) {
      expect(
        await tryInsert(c, "calendar_editors", {
          calendar_id: calendar,
          [column]: MISSING,
        }),
      ).toBe(FOREIGN_KEY);
    }
  });

  it("Confirm deleting a calendar, a role or a member removes that editor row", async () => {
    const calendar = await make.calendar(c);
    const cases: [string, (typeof kinds)[number]][] = [
      ["roles", "role_id"],
      ["members", "member_id"],
    ];
    for (const [table, column] of cases) {
      const parent = await makeTarget(column);
      const row = await insert(c, "calendar_editors", {
        calendar_id: calendar,
        [column]: parent,
      });
      await expectOnDelete(c, "cascade", {
        parent: { table, where: "id = $1", params: [parent] },
        child: {
          table: "calendar_editors",
          where: "id = $1",
          params: [row.id],
        },
      });
    }
    const other = await insert(c, "calendar_editors", {
      calendar_id: calendar,
      group_id: await make.group(c),
    });
    await expectOnDelete(c, "cascade", {
      parent: { table: "calendars", where: "id = $1", params: [calendar] },
      child: {
        table: "calendar_editors",
        where: "id = $1",
        params: [other.id],
      },
    });
  });

  it("Confirm a group or position can't be deleted while it can edit a calendar", async () => {
    for (const [table, column] of [
      ["groups", "group_id"],
      ["positions", "position_id"],
    ] as const) {
      const parent = await makeTarget(column);
      const row = await insert(c, "calendar_editors", {
        calendar_id: await make.calendar(c),
        [column]: parent,
      });
      await expectOnDelete(c, "restrict", {
        parent: { table, where: "id = $1", params: [parent] },
        child: {
          table: "calendar_editors",
          where: "id = $1",
          params: [row.id],
        },
      });
    }
  });
});

describe("Extra credit for chairs", () => {
  async function chair() {
    const event = await make.event(c);
    const member = await make.member(c);
    await insert(c, "event_chairs", { event_id: event, member_id: member });
    const requirement = await make.requirement(c, await make.term(c));
    return { event, member, requirement };
  }
  function extra(
    v: { event: string; member: string; requirement: string },
    more: Record<string, unknown> = {},
  ) {
    return {
      event_id: v.event,
      member_id: v.member,
      requirement_id: v.requirement,
      amount: 30,
      ...more,
    };
  }
  const where = (v: {
    event: string;
    member: string;
    requirement: string;
  }) => ({
    table: "event_chair_credits",
    where: "event_id = $1 and member_id = $2 and requirement_id = $3",
    params: [v.event, v.member, v.requirement],
  });

  it("Confirm an event's chair can be given extra credit for a requirement", async () => {
    const v = await chair();
    expect(await tryInsert(c, "event_chair_credits", extra(v))).toBeNull();
  });

  it("Confirm a member who isn't a chair of the event can't be given extra credit, even if they chair another event", async () => {
    const v = await chair();
    const other = await chair();
    expect(
      await tryInsert(
        c,
        "event_chair_credits",
        extra(v, { member_id: other.member }),
      ),
    ).toBe(FOREIGN_KEY);
    expect(
      await tryInsert(
        c,
        "event_chair_credits",
        extra(v, { member_id: await make.member(c) }),
      ),
    ).toBe(FOREIGN_KEY);
  });

  it("Confirm extra credit is more than zero", async () => {
    const v = await chair();
    for (const amount of [0, -5]) {
      expect(
        await tryInsert(c, "event_chair_credits", extra(v, { amount })),
      ).toBe(CHECK);
    }
  });

  it("Confirm a chair has one extra credit per requirement", async () => {
    const v = await chair();
    await insert(c, "event_chair_credits", extra(v));
    expect(await tryInsert(c, "event_chair_credits", extra(v))).toBe(UNIQUE);
  });

  it("Confirm a chair can have extra credit for two requirements", async () => {
    const v = await chair();
    await insert(c, "event_chair_credits", extra(v));
    const second = await make.requirement(c, await make.term(c));
    expect(
      await tryInsert(
        c,
        "event_chair_credits",
        extra(v, { requirement_id: second }),
      ),
    ).toBeNull();
  });

  it("Confirm removing the chair, deleting the event, the requirement or the member removes the extra credit", async () => {
    const cases: [
      string,
      string,
      (v: { event: string; member: string; requirement: string }) => unknown,
    ][] = [
      [
        "event_chairs",
        "event_id = $1 and member_id = $2",
        (v) => [v.event, v.member],
      ],
      ["events", "id = $1", (v) => [v.event]],
      ["requirements", "id = $1", (v) => [v.requirement]],
      ["members", "id = $1", (v) => [v.member]],
    ];
    for (const [table, parentWhere, params] of cases) {
      const v = await chair();
      await insert(c, "event_chair_credits", extra(v));
      await expectOnDelete(c, "cascade", {
        parent: { table, where: parentWhere, params: params(v) as unknown[] },
        child: where(v),
      });
    }
  });
});

describe("Typed check-in code", () => {
  const event = (extra: Record<string, unknown> = {}) => ({
    title: unique("Event"),
    starts_at: "2100-01-01T10:00:00Z",
    ends_at: "2100-01-01T11:00:00Z",
    ...extra,
  });

  it("Confirm an event doesn't offer a typed check-in code unless told to", async () => {
    expect((await insert(c, "events", event())).offers_typed_code).toBe(false);
  });

  it("Confirm an event can offer a typed check-in code", async () => {
    expect(
      await tryInsert(c, "events", event({ offers_typed_code: true })),
    ).toBeNull();
  });

  it("Confirm an event must say whether it offers a typed check-in code", async () => {
    expect(
      await tryInsert(c, "events", event({ offers_typed_code: null })),
    ).toBe(NOT_NULL);
  });
});
