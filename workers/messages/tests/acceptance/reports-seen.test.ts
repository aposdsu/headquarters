// A report's copy holds what the reporter's screen showed when they reported,
// never wording from an edit that came after it.
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { callPath, type CallBody } from "../../../../lib/messages/contract.ts";
import { connect, person, signed, uuid, type Person } from "./service.ts";
import {
  begin,
  chatOf,
  end,
  MINUTE,
  newChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
} from "./helpers.ts";
import { done, editTo } from "./changing.ts";

beforeEach(begin);
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const [ana, ben, me] = [
  person("Made Up Ana"),
  person("Made Up Ben"),
  person("Made Up Reporter"),
];

type Seen = Record<string, number | null>;
type Copy = {
  id: string;
  text: string;
  earlier: { text: string; until: number }[];
};

async function reportSeeing(
  chatId: string,
  messageId: string,
  seenEdits: Seen,
  reporter: Person = me,
): Promise<{ found: boolean; messages: Copy[] }> {
  const body = {
    reportId: uuid(),
    messageId,
    reporterId: reporter.memberId,
    photoId: null,
    seenEdits,
  } as CallBody<"report">;
  const response = await signed("POST", callPath("report", chatId), body);
  const text = await response.text();
  expect(response.status, text).toBe(200);
  return JSON.parse(text);
}

const wording = (copy: { messages: Copy[] }, id: string) => {
  const one = copy.messages.find((m) => m.id === id);
  expect(one, `message ${id} in the copy`).toBeDefined();
  return { text: one!.text, earlier: one!.earlier };
};

/** A message edited twice, with the moment of each edit. */
async function editedTwice(
  tab: Awaited<ReturnType<typeof connect>>,
  chatId: string,
  base: string,
) {
  const message = await say(tab, chatId, `${base} first`);
  tick(MINUTE);
  const firstEdit = Date.now();
  await done(tab, editTo(chatId, message.id, `${base} second`));
  tick(MINUTE);
  const secondEdit = Date.now();
  await done(tab, editTo(chatId, message.id, `${base} third`));
  return { message, firstEdit, secondEdit };
}

async function group() {
  const chatId = await newChat([ana, ben, me]);
  return { chatId, a: await connect(ana), b: await connect(ben) };
}

it("Confirm a report copies a message as the reporter's screen showed it, without an edit made after", async () => {
  startClock();
  const { chatId, a } = await group();
  const { message, firstEdit, secondEdit } = await editedTwice(
    a,
    chatId,
    "Kumquat",
  );

  const copy = await reportSeeing(chatId, message.id, {
    [message.id]: firstEdit,
  });

  expect(wording(copy, message.id)).toEqual({
    text: "Kumquat second",
    earlier: [{ text: "Kumquat first", until: firstEdit }],
  });
  expect(JSON.stringify(copy)).not.toContain("Kumquat third");
  // Seeing the latest edit is the whole history.
  const all = await reportSeeing(chatId, message.id, {
    [message.id]: secondEdit,
  });
  expect(wording(all, message.id).text).toBe("Kumquat third");
});

it("Confirm a message shown unedited is copied with its original wording and no earlier wording", async () => {
  startClock();
  const { chatId, a } = await group();
  const { message } = await editedTwice(a, chatId, "Persimmon");

  const copy = await reportSeeing(chatId, message.id, { [message.id]: null });

  expect(wording(copy, message.id)).toEqual({
    text: "Persimmon first",
    earlier: [],
  });
  expect(JSON.stringify(copy)).not.toMatch(/Persimmon (second|third)/);
});

it("Confirm a seen edit time that matches no edit is treated as that moment", async () => {
  startClock();
  const { chatId, a } = await group();
  const { message, firstEdit, secondEdit } = await editedTwice(
    a,
    chatId,
    "Quince",
  );
  const between = firstEdit + (secondEdit - firstEdit) / 2;

  const copy = await reportSeeing(chatId, message.id, {
    [message.id]: between,
  });

  expect(wording(copy, message.id)).toEqual({
    text: "Quince second",
    earlier: [{ text: "Quince first", until: firstEdit }],
  });
});

it("Confirm the messages before the reported one are also copied as the reporter's screen showed them", async () => {
  startClock();
  const { chatId, a, b } = await group();
  const context = await editedTwice(a, chatId, "Context");
  const reported = await editedTwice(b, chatId, "Reported");

  const copy = await reportSeeing(chatId, reported.message.id, {
    [context.message.id]: context.firstEdit,
    [reported.message.id]: null,
  });

  expect(wording(copy, context.message.id)).toEqual({
    text: "Context second",
    earlier: [{ text: "Context first", until: context.firstEdit }],
  });
  expect(wording(copy, reported.message.id)).toEqual({
    text: "Reported first",
    earlier: [],
  });
  expect(JSON.stringify(copy)).not.toMatch(
    /(Context|Reported) third|Reported second/,
  );
});

it("Confirm a message the reporter's screen did not list is copied as it is now", async () => {
  startClock();
  const { chatId, a, b } = await group();
  const context = await editedTwice(a, chatId, "Unlisted");
  const reported = await editedTwice(b, chatId, "Listed");

  const copy = await reportSeeing(chatId, reported.message.id, {
    [reported.message.id]: reported.firstEdit,
  });

  expect(wording(copy, context.message.id).text).toBe("Unlisted third");
  expect(wording(copy, reported.message.id).text).toBe("Listed second");
});

it("Confirm someone who left reports the older of what they saw and when they left", async () => {
  startClock();
  const { chatId, a } = await group();
  const message = await say(a, chatId, "Fig first");
  tick(MINUTE);
  const firstEdit = Date.now();
  await done(a, editTo(chatId, message.id, "Fig second"));
  tick(MINUTE);
  const secondEdit = Date.now();
  await done(a, editTo(chatId, message.id, "Fig third"));
  tick(MINUTE);
  const left = Date.now();
  await putChat(
    chatId,
    chatOf(
      [
        seat(ana),
        seat(ben),
        seat(me, {
          periods: [{ from: 1_000, until: secondEdit + 1 }],
          inChat: false,
          leftHow: "left",
        }),
      ],
      { version: 2 },
    ),
  );
  tick(MINUTE);
  await done(a, editTo(chatId, message.id, "Fig fourth"));

  // Saw a later moment than they left: the time they left wins.
  const late = await reportSeeing(chatId, message.id, {
    [message.id]: left + MINUTE,
  });
  expect(wording(late, message.id)).toEqual({
    text: "Fig third",
    earlier: [
      { text: "Fig first", until: firstEdit },
      { text: "Fig second", until: secondEdit },
    ],
  });
  // Saw an earlier moment than they left: what they saw wins.
  const early = await reportSeeing(chatId, message.id, {
    [message.id]: firstEdit,
  });
  expect(wording(early, message.id)).toEqual({
    text: "Fig second",
    earlier: [{ text: "Fig first", until: firstEdit }],
  });
  expect(JSON.stringify(early)).not.toMatch(/Fig (third|fourth)/);
});
