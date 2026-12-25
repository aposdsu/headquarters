// Searching one chat: what's found and in what order, what nobody may find, the
// day's limits, a big chat, and that what was searched for is kept nowhere.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  callPath,
  type MessagesEvent,
} from "../../../../lib/messages/contract.ts";
import { signCall } from "../../../../lib/messages/sign.ts";
import {
  connect,
  everything,
  inObject,
  memberState,
  person,
  request,
  SECRETS,
  sendCommand,
  uuid,
  type Person,
  type Tab,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  list,
  MINUTE,
  newChat,
  openChat,
  putChat,
  say,
  seat,
  SECOND,
  startClock,
  tick,
  type Said,
} from "./helpers.ts";
import { deletion, done, editTo } from "./changing.ts";
import { ask } from "./polling.ts";
import {
  block,
  COMMON,
  FILE_WAYS,
  namedPhoto,
  shareFiles,
  found,
  links,
  linksOf,
  search,
  searching,
  SECRET_WORD,
  spaced,
  WAYS,
} from "./finding.ts";
import { file } from "./uploading.ts";

beforeEach(begin);
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

const DAY = 24 * 60 * MINUTE;
const nextReset = () => (Math.floor(Date.now() / DAY) + 1) * DAY;

/** Me, someone who writes, a group of the two and a tab each. */
async function pair() {
  const me = person("Made Up Me");
  const writer = person("Made Up Writer");
  const chatId = await newChat([me, writer]);
  return {
    me,
    writer,
    chatId,
    tab: await connect(me),
    w: await connect(writer),
  };
}

/** Puts made-up messages straight into a chat, for a search to go through. */
const fill = (chatId: string, sender: Person, count: number, size = 30) =>
  inObject((state) => {
    state.storage.sql.exec(
      `WITH RECURSIVE made(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM made WHERE i < ?3)
       INSERT INTO messages (chat_id, n, id, kind, sender_id, text, sent_at)
       SELECT ?1, base + i, lower(hex(randomblob(16))), 'message', ?2,
         'Made-up message ' || (base + i) || ' ' || hex(randomblob(?5)), ?4
       FROM made, (SELECT COALESCE(MAX(n), 0) AS base FROM messages WHERE chat_id = ?1)`,
      chatId,
      sender.memberId,
      count,
      Date.now(),
      size,
    );
  });

describe("What a search finds", () => {
  it("Confirm a search answers the newest 50 messages that hold the words, newest first, each as the chat shows it, capitals ignored", async () => {
    startClock();
    const { chatId, tab, w } = await pair();
    const said: Said[] = [];
    for (let i = 0; i < 60; i += 1) {
      said.push(await spaced(i % 2 ? tab : w, chatId, `Zebrawood bench ${i}`));
      if (i % 20 === 0) await spaced(w, chatId, `Nothing to do with it ${i}`);
    }
    await done(tab, {
      type: "react",
      requestId: uuid(),
      chatId,
      messageId: said.at(-1)!.id,
      emoji: "👍",
    });
    const newest = said.map((one) => one.id).reverse();

    const answer = await search(tab, chatId, "zebraWOOD");
    expect(answer.map((one) => one.id)).toEqual(newest.slice(0, 50));
    const opened = await openChat(tab, chatId);
    expect(answer[0]).toEqual(
      opened.items.find((one) => one.id === said.at(-1)!.id),
    );
    expect(await found(tab, chatId, "OOD BEN")).toEqual(newest.slice(0, 50));
    expect(await found(tab, chatId, "walrus")).toEqual([]);
  }, 60_000);

  it.each([
    ["a percent sign", "0%", ["100% sure"], ["100 sure"]],
    ["an underscore", "e_c", ["snake_case"], ["snakexcase"]],
    ["a double quote", '"h', ['say "hi"'], ["say hi"]],
    ["an apostrophe", "t's", ["it's on"], ["its on"]],
    ["a backslash", "k\\s", ["back\\slash"], ["backslash"]],
    ["an emoji", "🎉 t", ["party 🎉 time"], ["party time"]],
    ["a capital É", "Él", ["Élan vital", "bel élan"], ["elan", "Elan"]],
    ["a small é", "él", ["ÉLAN", "élan"], ["elan"]],
  ])(
    "Confirm %s is looked for as typed",
    async (_, typed, holding, without) => {
      startClock();
      const { chatId, tab, w } = await pair();
      const wanted = [];
      for (const text of holding) wanted.push(await say(w, chatId, text));
      for (const text of without) await say(w, chatId, text);

      expect(await found(tab, chatId, typed)).toEqual(
        wanted.map((one) => one.id).reverse(),
      );
    },
  );

  it("Confirm a poll is found by its question and its options, and a gray line never is", async () => {
    startClock();
    const { me, writer, chatId, tab, w } = await pair();
    const poll = await ask(w, chatId, "Where should we eat?", [
      "Zebrawood Cafe",
      "Pho",
    ]);
    tick();
    await putChat(
      chatId,
      chatOf([seat(me), seat(writer)], {
        version: 2,
        name: "Walrus Club",
      }),
      [
        {
          key: "made-up:named",
          at: Date.now(),
          byMemberId: writer.memberId,
          what: "named",
          value: "Walrus Club",
        },
      ],
    );

    expect(await found(tab, chatId, "zebrawood cafe")).toEqual([poll.id]);
    expect(await found(tab, chatId, "should we")).toEqual([poll.id]);
    expect(await found(tab, chatId, "walrus")).toEqual([]);
  });

  it("Confirm a search takes 2 to 100 characters and refuses less or more", async () => {
    startClock();
    const { chatId, tab, w } = await pair();
    const long = await say(w, chatId, "z".repeat(150));

    expect(await found(tab, chatId, "zz")).toEqual([long.id]);
    expect(await found(tab, chatId, "z".repeat(100))).toEqual([long.id]);
    for (const text of ["", "z", "  z  ", "    ", "z".repeat(101)]) {
      expect(await tab.ask(searching(chatId, text)), `"${text}"`).toMatchObject(
        { type: "refused" },
      );
    }
  });
});

describe("What nobody may find", () => {
  it.each(WAYS)(
    "Confirm a search answers as if a message had never been there when it's $what",
    async ({ make }) => {
      startClock();
      const world = await make();
      const { tab, chatId, seen } = world;

      expect(await search(tab, chatId, SECRET_WORD)).toEqual([]);
      const answer = await search(tab, chatId, COMMON);
      expect(answer.map((one) => one.id)).toEqual(
        seen.map((one) => one.id).reverse(),
      );
      expect(JSON.stringify(answer)).not.toContain(SECRET_WORD);
    },
    60_000,
  );

  it.each(["group", "direct"] as const)(
    "Confirm unblocking someone brings their messages back to a search of a %s chat",
    async (kind) => {
      startClock();
      const me = person("Made Up Me");
      const writer = person("Made Up Writer");
      const chatId = await newChat([me, writer], {
        kind,
        ...(kind === "direct" && { name: null }),
      });
      const w = await connect(writer);
      const theirs = await say(w, chatId, "Zebrawood from them");
      await block(me, [writer], 2);
      const tab = await connect(me);
      expect(await found(tab, chatId, "zebrawood")).toEqual([]);

      await block(me, [], 3);
      expect(await found(tab, chatId, "zebrawood")).toEqual([theirs.id]);
    },
  );

  it("Confirm someone who's out of a chat finds the words as they were when they went, and not a later edit", async () => {
    startClock();
    const { me, writer, chatId, tab, w } = await pair();
    const one = await say(w, chatId, "Zebrawood plan");
    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(me, {
            inChat: false,
            leftHow: "removed",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
          seat(writer),
        ],
        { version: 2 },
      ),
    );
    tick();
    await done(w, editTo(chatId, one.id, "Walrus plan"));

    const theirs = await search(tab, chatId, "zebrawood");
    expect(theirs.map((m) => [m.id, m.text])).toEqual([
      [one.id, "Zebrawood plan"],
    ]);
    expect(await search(tab, chatId, "walrus")).toEqual([]);
    expect(await found(w, chatId, "walrus")).toEqual([one.id]);
    expect(await found(w, chatId, "zebrawood")).toEqual([]);
  });

  it.each(["deleted", "blocked"] as const)(
    "Confirm a found reply doesn't bring back the words of a quoted message that's %s",
    async (how) => {
      startClock();
      const me = person("Made Up Me");
      const writer = person("Made Up Writer");
      const friend = person("Made Up Friend");
      const chatId = await newChat([me, writer, friend]);
      const w = await connect(writer);
      const f = await connect(friend);
      const original = await say(w, chatId, `The ${SECRET_WORD} original`);
      tick();
      const reply = {
        ...sendCommand(chatId, "Zebrawood answer"),
        replyTo: original.id,
      };
      expect(await f.ask(reply)).toMatchObject({ type: "sent" });
      const tab = await connect(me);
      expect(await found(tab, chatId, SECRET_WORD)).toEqual([original.id]);

      if (how === "deleted") await done(w, deletion(chatId, original.id));
      else await block(me, [writer], 2);

      expect(await found(tab, chatId, SECRET_WORD)).toEqual([]);
      const answer = await search(tab, chatId, "zebrawood");
      expect(answer.map((one) => one.id)).toEqual([reply.messageId]);
      expect(answer[0]!.replyTo).toEqual({
        state: how,
        messageId: original.id,
      });
      expect(JSON.stringify(answer)).not.toContain(SECRET_WORD);
    },
  );
});

describe("Searching by the name of a photo or file", () => {
  it("Confirm a message with no words is found by the name of a photo or file in it, capitals ignored, and once when its words hold it too", async () => {
    startClock();
    const { chatId, tab, w } = await pair();
    const picture = await shareFiles(w, chatId, [
      namedPhoto("Zebrawood bench.jpg"),
    ]);
    const paper = await shareFiles(w, chatId, [
      file("other.pdf"),
      file("ZEBRAWOOD plan.pdf"),
    ]);
    const both = await shareFiles(
      w,
      chatId,
      [file("zebrawood.pdf")],
      "The zebrawood list",
    );
    await shareFiles(w, chatId, [file("walrus.pdf")]);

    const answer = await search(tab, chatId, "zebraWOOD");
    expect(answer.map((one) => one.id)).toEqual([
      both.id,
      paper.id,
      picture.id,
    ]);
    const opened = await openChat(tab, chatId);
    expect(answer[1]).toMatchObject({
      text: "",
      files: [{ name: "other.pdf" }, { name: "ZEBRAWOOD plan.pdf" }],
    });
    expect(answer[1]!.files.map((one) => one.id)).toEqual(
      (
        opened.items.find(
          (one) => one.id === paper.id,
        ) as (typeof answer)[number]
      ).files.map((one) => one.id),
    );
    expect(await found(tab, chatId, "bench.JPG")).toEqual([picture.id]);
  });

  it.each([
    ["a percent sign", "0%", "100% sure.pdf", "100 sure.pdf"],
    ["an underscore", "e_c", "snake_case.pdf", "snakexcase.pdf"],
    ["a double quote", '"h', 'say "hi".pdf', "say hi.pdf"],
    ["an apostrophe", "t's", "it's on.pdf", "its on.pdf"],
    ["an emoji", "🎉 t", "party 🎉 time.pdf", "party time.pdf"],
    ["a capital É", "Él", "élan vital.pdf", "elan.pdf"],
    ["a small é", "él", "ÉLAN.pdf", "elan.pdf"],
  ])(
    "Confirm %s in a file's name is looked for as typed",
    async (_, typed, holding, without) => {
      startClock();
      const { chatId, tab, w } = await pair();
      const wanted = await shareFiles(w, chatId, [file(holding)]);
      await shareFiles(w, chatId, [file(without)]);

      expect(await found(tab, chatId, typed)).toEqual([wanted.id]);
    },
  );

  it.each(FILE_WAYS)(
    "Confirm a search by file name answers as if a message had never been there when it's $what",
    async ({ make }) => {
      startClock();
      const { tab, chatId, seen } = await make();
      const sent = seen.flatMap(({ photos, files }) => [...photos, ...files]);

      expect(await search(tab, chatId, SECRET_WORD)).toEqual([]);
      const answer = await search(tab, chatId, COMMON);
      expect(answer.map((one) => one.id)).toEqual(
        sent.map((one) => one.id).reverse(),
      );
      expect(JSON.stringify(answer)).not.toContain(SECRET_WORD);
    },
    60_000,
  );
});

/** Uses up the day's 200 searches, slowly enough for the connection. */
async function searchADay(tab: Tab, chatId: string) {
  for (let i = 0; i < 200; i += 1) {
    tick(SECOND);
    await search(tab, chatId, "zebrawood");
  }
}

const withoutRequest = (answer: MessagesEvent) => ({
  ...answer,
  requestId: null,
});

describe("The day's limits", () => {
  it("Confirm the 201st search in a day is refused until 00:00 UTC, everything else and everyone else go on, and then it works again", async () => {
    startClock();
    const { me, chatId, tab, w } = await pair();
    const theirs = await say(w, chatId, "Zebrawood");
    const reset = nextReset();
    await searchADay(tab, chatId);

    const one = searching(chatId, "zebrawood");
    expect(await tab.ask(one)).toEqual({
      type: "refused",
      requestId: one.requestId,
      why: "search-day-limit",
      until: reset,
    });
    const second = await connect(me);
    expect(await second.ask(searching(chatId, "zebrawood"))).toMatchObject({
      type: "refused",
      why: "search-day-limit",
    });

    await say(tab, chatId, "Still writing");
    await openChat(tab, chatId);
    await list(tab);
    await links(tab, chatId);
    expect(await found(w, chatId, "zebrawood")).toEqual([theirs.id]);

    vi.setSystemTime(reset + SECOND);
    expect(await found(await connect(me), chatId, "zebrawood")).toEqual([
      theirs.id,
    ]);
  }, 60_000);

  it("Confirm a member who has had 300,000 rows read by searching in a day is refused until 00:00 UTC, and others can still search", async () => {
    startClock();
    const { me, writer, chatId, tab, w } = await pair();
    const oldest = await say(w, chatId, "Zebrawood first");
    // Just under the 20,000 that are searched, so the oldest stays among them
    // after one more is written below.
    await fill(chatId, writer, 19_998);
    const reset = nextReset();

    let answered = 0;
    let refusal: MessagesEvent | undefined;
    while (!refusal && answered < 30) {
      tick();
      const answer = await tab.ask(searching(chatId, "zebrawood"));
      if (answer.type === "found") answered += 1;
      else refusal = answer;
    }

    expect(refusal, `after ${answered} searches`).toMatchObject({
      type: "refused",
      why: "search-day-limit",
      until: reset,
    });
    // Each search of this chat reads about 20,000.
    expect(answered).toBeGreaterThanOrEqual(12);
    expect(answered).toBeLessThanOrEqual(16);
    await say(tab, chatId, "Still writing");
    expect(await found(w, chatId, "zebrawood")).toEqual([oldest.id]);

    vi.setSystemTime(reset + SECOND);
    expect(await found(await connect(me), chatId, "zebrawood")).toEqual([
      oldest.id,
    ]);
  }, 120_000);

  it("Confirm someone never in a chat is answered as for a chat that doesn't exist, past their limit too", async () => {
    startClock();
    const { chatId, w } = await pair();
    await say(w, chatId, "Zebrawood https://made-up.org/a");
    const outsider = person("Made Up Outsider");
    const own = await newChat([outsider]);
    const tab = await connect(outsider);

    const both = async () => {
      for (const command of [
        (id: string) => searching(id, "zebrawood"),
        (id: string) => linksOf(id),
      ]) {
        const real = withoutRequest(await tab.ask(command(chatId)));
        expect(real).toEqual(withoutRequest(await tab.ask(command(uuid()))));
        expect(real).toMatchObject({ type: "refused", why: "not-found" });
      }
    };
    await both();

    await searchADay(tab, own);
    expect(await tab.ask(searching(own, "zebrawood"))).toMatchObject({
      why: "search-day-limit",
    });
    const real = withoutRequest(await tab.ask(searching(chatId, "zebrawood")));
    expect(real).toEqual(
      withoutRequest(await tab.ask(searching(uuid(), "zebrawood"))),
    );
    expect(real).toMatchObject({ type: "refused" });
  }, 60_000);
});

describe("A chat of 20,000 messages", () => {
  /** The oldest and the newest of 20,000 are the only ones with the word. */
  async function big(size?: number) {
    const all = await pair();
    const { writer, chatId, w } = all;
    const oldest = await say(w, chatId, "Zebrawood first");
    await fill(chatId, writer, 19_998, size);
    const newest = await say(w, chatId, "Zebrawood last");
    return { ...all, oldest, newest };
  }

  it("Confirm it's searched in under a second, and someone else's message sent meanwhile is answered first", async () => {
    // The real clock, since this is what's measured.
    const { chatId, tab, oldest, newest } = await big();
    const other = person("Made Up Other");
    const elsewhere = await newChat([other]);
    const theirs = await connect(other);

    const order: string[] = [];
    const began = Date.now();
    const searched = found(tab, chatId, "zebrawood").then((ids) => {
      order.push("search");
      return { ids, took: Date.now() - began };
    });
    const sent = theirs
      .ask(sendCommand(elsewhere, "Meanwhile"))
      .then((answer) => {
        order.push("message");
        return answer;
      });

    const { ids, took } = await searched;
    expect(await sent).toMatchObject({ type: "sent" });
    expect(ids).toEqual([newest.id, oldest.id]);
    expect(took).toBeLessThan(1_000);
    expect(order).toEqual(["message", "search"]);
  }, 60_000);

  /**
   * Starts a search, has something happen while it runs, and says what was
   * found. The search is held up where it stops to let others in, after its
   * first messages, until the change is done: it's running when the change
   * happens however fast or slow the runner is.
   */
  async function during(
    tab: Tab,
    chatId: string,
    happens: () => Promise<unknown>,
  ) {
    let resume!: () => void;
    const held = new Promise<void>((resolve) => (resume = resolve));
    // A flag, not a promise: what the object resolves goes on in the object.
    let stopped = false;
    const wait = scheduler.wait.bind(scheduler);
    vi.spyOn(scheduler, "wait").mockImplementationOnce(async (ms) => {
      stopped = true;
      await held;
      return wait(ms);
    });

    const order: string[] = [];
    const searched = found(tab, chatId, "zebrawood").then((ids) => {
      order.push("search");
      return ids;
    });
    for (let tries = 0; !stopped && order.length === 0; tries++) {
      expect(tries, "the search stops to let others in").toBeLessThan(2_000);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    expect(stopped, "the search stops before it answers").toBe(true);
    await happens();
    order.push("change");
    resume();
    const ids = await searched;
    expect(order, "it happened while the search ran").toEqual([
      "change",
      "search",
    ]);
    return ids;
  }

  it("Confirm a message deleted while a search is running isn't in the answer", async () => {
    startClock();
    const { chatId, tab, w, oldest, newest } = await big(200);

    expect(
      await during(tab, chatId, () => done(w, deletion(chatId, newest.id))),
    ).toEqual([oldest.id]);
  }, 60_000);

  /** One of HQ's calls, signed ahead so it can leave at once. */
  async function ready(path: string, body: unknown) {
    const text = JSON.stringify(body);
    const headers = await signCall(
      SECRETS,
      { method: "PUT", path, body: text },
      Date.now(),
    );
    return async () => {
      const response = await request("PUT", path, text, headers);
      expect(response.status).toBe(200);
    };
  }

  it("Confirm the messages of someone the searcher blocks while a search is running aren't in the answer", async () => {
    startClock();
    const { me, writer, chatId, tab } = await big(200);
    const call = await ready(
      callPath("member", me.memberId),
      memberState(me, { version: 2, blocked: [writer.memberId] }),
    );

    expect(await during(tab, chatId, call)).toEqual([]);
  }, 60_000);

  it("Confirm a message sent after the searcher was taken out isn't in the answer when HQ says so while the search is running", async () => {
    startClock();
    const { me, writer, chatId, tab, oldest, newest } = await big(200);
    const call = await ready(callPath("chat", chatId), {
      state: chatOf(
        [
          seat(me, {
            inChat: false,
            leftHow: "removed",
            // They went before the newest was sent.
            periods: [{ from: 1_000, until: newest.at }],
          }),
          seat(writer),
        ],
        { version: 2 },
      ),
      lines: [],
    });

    expect(await during(tab, chatId, call)).toEqual([oldest.id]);
  }, 60_000);
});

/** Everything in a value, the parts an error doesn't list included. */
function written(value: unknown, seen = new Set<unknown>()): string {
  if (typeof value !== "object" || value === null) return String(value);
  if (seen.has(value)) return "";
  seen.add(value);
  const keys = new Set(Object.getOwnPropertyNames(value));
  if (value instanceof Error) {
    for (const key of ["name", "message", "stack", "cause"]) keys.add(key);
  }
  return [...keys]
    .map(
      (key) =>
        `${key}: ${written((value as Record<string, unknown>)[key], seen)}`,
    )
    .join(" ");
}

it("Confirm what someone searched for is in no console line, no stored row and nothing kept with a connection", async () => {
  startClock();
  const lines: string[] = [];
  for (const method of [
    "log",
    "info",
    "warn",
    "error",
    "debug",
    "trace",
  ] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => {
      lines.push(args.map((one) => written(one)).join(" "));
    });
  }
  await inObject(() => console.log("made-up-canary"));
  const { chatId, tab, w } = await pair();
  // Found by some searches and not by others.
  await say(w, chatId, "An ordinary message");
  const needle = "kumquatneedle";

  expect(await found(tab, chatId, needle)).toEqual([]);
  expect(await tab.ask(searching(uuid(), needle))).toMatchObject({
    type: "refused",
  });
  expect(
    await tab.ask(searching(chatId, needle.padEnd(101, "x"))),
  ).toMatchObject({ type: "refused" });
  // Enough of them for the day's counts to be saved.
  for (let i = 0; i < 30; i += 1) {
    tick();
    await found(tab, chatId, needle);
  }
  await say(tab, chatId, "After the searching");

  const attached = await inObject((state) =>
    state
      .getWebSockets()
      .map((socket) => JSON.stringify(socket.deserializeAttachment())),
  );
  expect(attached.length).toBeGreaterThan(0);
  expect(lines.join("\n")).toContain("made-up-canary");
  for (const [where, text] of [
    ["the console", lines.join("\n")],
    ["the rows", JSON.stringify(await everything())],
    ["a connection", attached.join("\n")],
  ]) {
    expect(text!.toLowerCase(), where).not.toContain(needle);
  }
  // The searches did run.
  expect(await found(tab, chatId, "ordinary")).toHaveLength(1);
});
