// The verdict on a rehearsed week: a small healthy one passes, and each thing
// broken in it, one at a time, fails. Numbers are tried at their edge and just
// past it.
import { describe, expect, it } from "vitest";
import { judge, type Typed, type Week } from "../../load/week/judge.ts";

type Mutable<T> = T extends readonly (infer Item)[]
  ? Mutable<Item>[]
  : T extends object
    ? { -readonly [Key in keyof T]: Mutable<T[Key]> }
    : T;

const SEED = 918_273_645;

const ANA = "member-ana";
const BEN = "member-ben";
// Removed from the drivers' chat after its second message, and keeps those two.
const CAL = "member-cal";

const DRIVERS = "chat-drivers";
const PAIR = "chat-pair";

const ANA_PHONE = "device-ana-phone";
const ANA_LAPTOP = "device-ana-laptop";
const BEN_PHONE = "device-ben-phone";
const CAL_PHONE = "device-cal-phone";

/** A week with nothing wrong in it, made afresh so a test can break it. */
function healthy(): Mutable<Week> {
  const saved = (
    id: string,
    chatId: string,
    n: number,
    ...readers: string[]
  ) => ({ id, chatId, n, readers });
  const anasChats = () => [
    { chatId: DRIVERS, messages: ["msg-1", "msg-2", "msg-3"], unread: 2 },
    { chatId: PAIR, messages: ["msg-4", "msg-5"], unread: 0 },
  ];
  const device = (
    id: string,
    memberId: string,
    unreadChats: number,
    chats: Mutable<Week>["devices"][number]["chats"],
  ) => ({ id, memberId, chats, unreadChats, repeats: 0 });
  const typed = (id: string, memberId: string, end: Typed["end"]) => ({
    id,
    memberId,
    end,
  });
  return {
    seed: SEED,
    // Numbers have gaps, as the lines that aren't messages take some.
    saved: [
      saved("msg-1", DRIVERS, 1, ANA, BEN, CAL),
      saved("msg-2", DRIVERS, 2, ANA, BEN, CAL),
      saved("msg-3", DRIVERS, 4, ANA, BEN),
      saved("msg-4", PAIR, 1, ANA, BEN),
      saved("msg-5", PAIR, 2, ANA, BEN),
    ],
    devices: [
      device(ANA_PHONE, ANA, 1, anasChats()),
      device(ANA_LAPTOP, ANA, 1, anasChats()),
      device(BEN_PHONE, BEN, 1, [
        { chatId: DRIVERS, messages: ["msg-1", "msg-2", "msg-3"], unread: 0 },
        { chatId: PAIR, messages: ["msg-4", "msg-5"], unread: 1 },
      ]),
      // The drivers' chat is muted, so the menu doesn't count it.
      device(CAL_PHONE, CAL, 0, [
        { chatId: DRIVERS, messages: ["msg-1", "msg-2"], unread: 1 },
      ]),
    ],
    unread: [
      { memberId: ANA, chats: { [DRIVERS]: 2 }, counted: 1 },
      { memberId: BEN, chats: { [PAIR]: 1 }, counted: 1 },
      { memberId: CAL, chats: { [DRIVERS]: 1 }, counted: 0 },
    ],
    typed: [
      typed("msg-1", ANA, "sent"),
      typed("msg-2", BEN, "sent"),
      typed("msg-3", ANA, "sent"),
      typed("msg-4", BEN, "sent"),
      typed("msg-5", ANA, "sent"),
      typed("typed-refused", CAL, "not-sent"),
      typed("typed-draft", BEN, "in-box"),
      typed("typed-thrown-away", ANA, "deleted"),
      typed("typed-signed-out", BEN, "dropped"),
    ],
    twins: [
      {
        blocked: ["message", "read", "refused"],
        other: ["message", "read", "sent"],
        meant: [2],
      },
      { blocked: ["list", "message"], other: ["list", "message"], meant: [] },
    ],
    pause: { devices: 4, said: 4, typed: 3, kept: 3, sentAfter: 3, back: 4 },
    days: [
      {
        name: "estimate",
        held: true,
        members: 100,
        messages: 1_600,
        uses: [
          { what: "rows written", used: 20_000, limit: 100_000 },
          { what: "duration", used: 2_000, limit: 13_000 },
        ],
      },
      {
        name: "everyone active",
        held: false,
        members: 600,
        messages: 9_600,
        uses: [{ what: "rows written", used: 250_000, limit: 100_000 }],
      },
    ],
    happened: {
      "lost connection": 3,
      "slept phone": 2,
      "removed halfway": 1,
      "blocked halfway": 1,
      "deleted account": 1,
      restart: 1,
      "daily limit": 1,
    },
    problems: [],
  };
}

function broken(change: (week: Mutable<Week>) => void): Week {
  const week = healthy();
  change(week);
  return week;
}

const deviceOf = (week: Mutable<Week>, id: string) =>
  week.devices.find((device) => device.id === id)!;
const chatOf = (week: Mutable<Week>, device: string, chat: string) =>
  deviceOf(week, device).chats.find((shown) => shown.chatId === chat)!;

/** The failed checks, after holding the verdict to its own checks. */
function expectVerdict(week: Week, passed: boolean, why: string) {
  const verdict = judge(week);
  const failed = verdict.checks.filter((check) => !check.passed);
  expect(verdict.passed, `${why}: ${JSON.stringify(failed)}`).toBe(passed);
  expect(verdict.checks.length, why).toBeGreaterThan(0);
  expect(failed.length === 0, `${why}: the checks agree`).toBe(passed);
  for (const check of verdict.checks) {
    expect(check.name, why).not.toBe("");
    expect(check.found, `${why}: ${check.name}`).not.toBe("");
  }
  expect(JSON.stringify(verdict), `${why}: says the seed`).toContain(
    String(week.seed),
  );
  return failed;
}

const passes = (week: Week, why: string) => void expectVerdict(week, true, why);

/** Fails, and one failed check names all of these together. */
function fails(week: Week, why: string, ...names: string[]) {
  const failed = expectVerdict(week, false, why);
  expect(
    failed.some((check) => names.every((name) => check.found.includes(name))),
    `${why}: names ${names.join(", ")} in ${JSON.stringify(failed)}`,
  ).toBe(true);
}

describe("Judging a rehearsed week", () => {
  it("Confirm a healthy week passes and says its seed, and a failed one says it too", () => {
    passes(healthy(), "a healthy week");
    passes({ ...healthy(), seed: 7_654_321 }, "another seed");
    fails(
      broken((week) => void week.problems.push("a connection closed")),
      "a failed week",
    );
  });
});

describe("Every message, once, in order, to its readers only", () => {
  it.each([ANA_PHONE, ANA_LAPTOP, BEN_PHONE])(
    "Confirm one message missing from %s fails, naming the message, chat and device",
    (device) => {
      fails(
        broken((week) => {
          chatOf(week, device, DRIVERS).messages.splice(1, 1);
        }),
        "dropped",
        "msg-2",
        DRIVERS,
        device,
      );
    },
  );

  it("Confirm one message shown twice fails, naming the message, chat and device", () => {
    fails(
      broken((week) => {
        chatOf(week, BEN_PHONE, DRIVERS).messages.splice(1, 0, "msg-2");
      }),
      "doubled",
      "msg-2",
      DRIVERS,
      BEN_PHONE,
    );
  });

  it("Confirm two messages the wrong way round fail, naming one of them, the chat and the device", () => {
    const week = broken((made) => {
      chatOf(made, ANA_LAPTOP, PAIR).messages.reverse();
    });
    const failed = expectVerdict(week, false, "out of order");
    expect(
      failed.some(
        ({ found }) =>
          found.includes(PAIR) &&
          found.includes(ANA_LAPTOP) &&
          /msg-[45]/.test(found),
      ),
      JSON.stringify(failed),
    ).toBe(true);
  });

  it("Confirm order goes by each message's number, whatever order they were recorded in", () => {
    passes(
      broken((week) => void week.saved.reverse()),
      "recorded backwards",
    );
    passes(
      broken((week) => {
        // Ranked as text, 10 would come before 2.
        week.saved[2]!.n = 10;
      }),
      "a tenth after a second",
    );
  });

  it("Confirm a message shown to someone removed before it was sent fails", () => {
    fails(
      broken((week) => {
        chatOf(week, CAL_PHONE, DRIVERS).messages.push("msg-3");
      }),
      "shown after removal",
      "msg-3",
      DRIVERS,
      CAL_PHONE,
    );
  });

  it("Confirm a chat shown to someone who was never in it fails", () => {
    fails(
      broken((week) => {
        deviceOf(week, CAL_PHONE).chats.push({
          chatId: PAIR,
          messages: ["msg-4"],
          unread: 0,
        });
      }),
      "a stranger's chat",
      "msg-4",
      PAIR,
      CAL_PHONE,
    );
  });

  it("Confirm a message the service never saved fails", () => {
    fails(
      broken((week) => {
        chatOf(week, BEN_PHONE, PAIR).messages.push("msg-never-saved");
      }),
      "never saved",
      "msg-never-saved",
      PAIR,
      BEN_PHONE,
    );
  });

  it("Confirm a message shown in another chat than its own fails", () => {
    fails(
      broken((week) => {
        chatOf(week, ANA_PHONE, DRIVERS).messages.pop();
        chatOf(week, ANA_PHONE, PAIR).messages.push("msg-3");
      }),
      "the wrong chat",
      "msg-3",
      ANA_PHONE,
    );
  });

  it("Confirm a whole chat missing from a device, or listed twice, fails", () => {
    fails(
      broken((week) => {
        deviceOf(week, ANA_LAPTOP).chats.pop();
      }),
      "a chat missing",
      PAIR,
      ANA_LAPTOP,
    );
    fails(
      broken((week) => {
        const chats = deviceOf(week, ANA_LAPTOP).chats;
        chats.push(structuredClone(chats[1]!));
      }),
      "a chat twice",
      PAIR,
      ANA_LAPTOP,
    );
  });

  it("Confirm a reader with no device to look at fails, since nothing shows they got it", () => {
    fails(
      broken((week) => void week.devices.pop()),
      "no device",
      CAL,
    );
  });

  it("Confirm a message that came as new twice over one connection fails", () => {
    fails(
      broken((week) => {
        deviceOf(week, BEN_PHONE).repeats = 1;
      }),
      "one repeat",
      BEN_PHONE,
    );
  });

  it("Confirm a record with one id or one number used twice fails", () => {
    fails(
      broken((week) => void week.saved.push(structuredClone(week.saved[0]!))),
      "one id twice",
      "msg-1",
    );
    fails(
      broken((week) => {
        week.saved[1]!.n = 1;
      }),
      "one number twice",
      DRIVERS,
    );
  });
});

describe("Unread counts", () => {
  it.each([-1, 1])(
    "Confirm a chat's count off by %i on one of a member's devices fails",
    (by) => {
      fails(
        broken((week) => {
          chatOf(week, ANA_LAPTOP, DRIVERS).unread += by;
        }),
        "a chat's count",
        DRIVERS,
        ANA_LAPTOP,
      );
    },
  );

  it("Confirm something unread on a device that the record has as read fails", () => {
    fails(
      broken((week) => {
        chatOf(week, ANA_PHONE, PAIR).unread = 1;
      }),
      "read in the record",
      PAIR,
      ANA_PHONE,
    );
    passes(
      broken((week) => {
        week.unread[0]!.chats[PAIR] = 0;
      }),
      "a nought written out",
    );
  });

  it("Confirm an unread chat the device doesn't show fails", () => {
    fails(
      broken((week) => {
        week.unread[2]!.chats["chat-unseen"] = 1;
      }),
      "not shown",
      "chat-unseen",
      CAL_PHONE,
    );
  });

  it.each([
    [ANA_PHONE, 0],
    [ANA_LAPTOP, 2],
    [CAL_PHONE, 1],
  ])("Confirm the menu on %s showing %i instead fails", (device, shown) => {
    fails(
      broken((week) => {
        deviceOf(week, device).unreadChats = shown;
      }),
      "the menu's number",
      device,
    );
  });

  it("Confirm a member with a device and no record of what's unread fails", () => {
    fails(
      broken((week) => void week.unread.pop()),
      "no record",
      CAL,
    );
  });
});

describe("What was typed", () => {
  it.each(["gone", "waiting"] as const)(
    "Confirm one thing typed that ends as %s fails, naming it",
    (end) => {
      fails(
        broken((week) => {
          week.typed.push({ id: "typed-last", memberId: BEN, end });
        }),
        end,
        "typed-last",
      );
    },
  );

  it.each(["not-sent", "in-box", "deleted", "dropped"] as const)(
    "Confirm something typed that ends as %s passes",
    (end) => {
      passes(
        broken((week) => {
          week.typed.push({ id: "typed-last", memberId: BEN, end });
        }),
        end,
      );
    },
  );

  it("Confirm something called sent that was never saved fails", () => {
    fails(
      broken((week) => {
        week.typed.push({ id: "typed-last", memberId: BEN, end: "sent" });
      }),
      "sent, not saved",
      "typed-last",
    );
  });

  it.each(["not-sent", "in-box"] as const)(
    "Confirm a saved message its writer still sees as %s fails",
    (end) => {
      fails(
        broken((week) => {
          week.typed[0]!.end = end;
        }),
        "saved but not shown so",
        "msg-1",
      );
    },
  );
});

describe("A blocked member's twin", () => {
  const cases: [string, (week: Mutable<Week>) => void][] = [
    ["something else", (week) => void (week.twins[0]!.blocked[1] = "typing")],
    ["one more", (week) => void week.twins[0]!.blocked.push("seen")],
    ["one less", (week) => void week.twins[0]!.other.splice(0, 1)],
    ["no meant place", (week) => void (week.twins[0]!.meant = [])],
    ["the second pair", (week) => void (week.twins[1]!.other[1] = "sent")],
    [
      "another order",
      (week) => void (week.twins[1]!.other = ["message", "list"]),
    ],
  ];
  it.each(cases)(
    "Confirm twins sent different things fail: %s",
    (why, change) => {
      fails(broken(change), why);
    },
  );

  it("Confirm a difference passes only at a place listed as meant", () => {
    passes(
      broken((week) => {
        week.twins[0]!.blocked.push("notice");
        week.twins[0]!.meant.push(3);
      }),
      "an extra one, meant",
    );
    fails(
      broken((week) => {
        week.twins[0]!.meant = [1];
      }),
      "meant at another place",
    );
  });

  it("Confirm no twins, or twins that were sent nothing, fail", () => {
    fails(
      broken((week) => void (week.twins = [])),
      "no twins",
    );
    fails(
      broken((week) => {
        week.twins = [{ blocked: [], other: [], meant: [] }];
      }),
      "nothing sent",
    );
  });
});

describe("The day the limit was reached", () => {
  it.each([
    ["said", 3],
    ["kept", 2],
    ["sentAfter", 2],
    ["sentAfter", 4],
    ["back", 3],
  ] as const)("Confirm the pause fails with %s at %i", (what, count) => {
    fails(
      broken((week) => {
        week.pause[what] = count;
      }),
      `${what} ${count}`,
    );
  });

  it("Confirm a pause with no device on, or nothing typed, fails, and one of each is enough", () => {
    fails(
      broken((week) => {
        week.pause = { ...week.pause, devices: 0, said: 0, back: 0 };
      }),
      "no device",
    );
    fails(
      broken((week) => {
        week.pause = { ...week.pause, typed: 0, kept: 0, sentAfter: 0 };
      }),
      "nothing typed",
    );
    passes(
      broken((week) => {
        week.pause = {
          devices: 1,
          said: 1,
          typed: 1,
          kept: 1,
          sentAfter: 1,
          back: 1,
        };
      }),
      "one of each",
    );
  });
});

describe("Each day's use of the free plan", () => {
  it.each([
    [100_000, 59_999, true],
    [100_000, 60_000, false],
    [100_000, 60_001, false],
    [13_000, 7_799, true],
    [13_000, 7_800, false],
  ])(
    "Confirm a held day's limit of %i with %i used passes: %s",
    (limit, used, passed) => {
      for (const at of [0, 1]) {
        const week = broken((made) => {
          made.days[0]!.uses[at] = { what: "rows read", used, limit };
        });
        if (passed) passes(week, `${used} of ${limit}`);
        else fails(week, `${used} of ${limit}`, "rows read");
      }
    },
  );

  it("Confirm every held day is held to it, not only the first", () => {
    fails(
      broken((week) => {
        week.days[1]!.held = true;
      }),
      "a second held day",
      "everyone active",
    );
  });

  it("Confirm a day that isn't held is told and never fails the run", () => {
    const verdict = judge(healthy());
    expect(verdict.passed).toBe(true);
    expect(
      verdict.checks.some(({ found }) => found.includes("everyone active")),
      JSON.stringify(verdict.checks),
    ).toBe(true);
  });

  it("Confirm the estimate's day has to be there and held, with at least 100 members and 1,600 messages", () => {
    fails(
      broken((week) => void week.days.shift()),
      "no held day",
    );
    fails(
      broken((week) => {
        week.days[0]!.held = false;
      }),
      "not held",
    );
    fails(
      broken((week) => {
        week.days[1] = { ...week.days[0]!, name: "a quiet day" };
        week.days.shift();
      }),
      "only another day held",
    );
    fails(
      broken((week) => {
        week.days[0]!.members = 99;
      }),
      "99 members",
    );
    fails(
      broken((week) => {
        week.days[0]!.messages = 1_599;
      }),
      "1,599 messages",
    );
    passes(
      broken((week) => {
        week.days[0]!.members = 101;
        week.days[0]!.messages = 1_601;
      }),
      "a busier day",
    );
  });

  it("Confirm a held day with nothing counted, or a limit of nought, fails", () => {
    fails(
      broken((week) => void (week.days[0]!.uses = [])),
      "no uses",
    );
    fails(
      broken((week) => {
        week.days[0]!.uses[0] = { what: "rows read", used: 0, limit: 0 };
      }),
      "no limit",
    );
  });
});

describe("The week as a whole", () => {
  it("Confirm any problem fails the run, and is said", () => {
    fails(
      broken((week) => void week.problems.push("the object did not restart")),
      "one problem",
      "the object did not restart",
    );
  });

  it("Confirm something that had to happen and didn't fails, naming it", () => {
    fails(
      broken((week) => {
        week.happened.restart = 0;
      }),
      "no restart",
      "restart",
    );
    fails(
      broken((week) => void (week.happened = {})),
      "nothing happened",
    );
  });

  it("Confirm a week with nothing saved fails", () => {
    fails(
      broken((week) => {
        week.saved = [];
        week.typed = week.typed.filter((typed) => typed.end !== "sent");
        for (const device of week.devices) {
          device.unreadChats = 0;
          for (const chat of device.chats) {
            chat.messages = [];
            chat.unread = 0;
          }
        }
        for (const record of week.unread) {
          record.chats = {};
          record.counted = 0;
        }
      }),
      "nothing saved",
    );
  });

  it("Confirm a week with no devices fails", () => {
    fails(
      broken((week) => void (week.devices = [])),
      "no devices",
    );
  });
});
