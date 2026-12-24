// A chat's links, newest first: what counts as one, a page at a time, and what
// nobody may see.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connect, person } from "./service.ts";
import {
  begin,
  chatOf,
  end,
  newChat,
  putChat,
  say,
  seat,
  startClock,
  tick,
} from "./helpers.ts";
import { done, editTo } from "./changing.ts";
import { block, linkItem, links, seenLinks, spaced, WAYS } from "./finding.ts";

beforeEach(begin);
afterEach(end);

/** Me, someone who writes, a group of the two and a tab each. */
async function pair() {
  startClock();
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

describe("A chat's links", () => {
  it("Confirm the web addresses in messages are listed newest first, with who sent each, when, and the site", async () => {
    const { writer, chatId, tab, w } = await pair();
    const whole = await say(
      w,
      chatId,
      "Map: https://trails.made-up.io/maps?day=2 for Saturday",
    );
    const bare = [];
    for (const ending of ["org", "com", "edu", "net", "gov", "us", "be"]) {
      const site = `made-up-park.${ending}`;
      bare.push({
        site,
        said: await say(w, chatId, `See ${site}/hours today`),
      });
    }

    const { items, more } = await links(tab, chatId);

    expect(more).toBe(false);
    expect(items).toEqual([
      ...bare
        .reverse()
        .map(({ site, said }) =>
          linkItem(
            writer,
            said,
            expect.stringContaining(`${site}/hours`),
            site,
          ),
        ),
      linkItem(
        writer,
        whole,
        "https://trails.made-up.io/maps?day=2",
        "trails.made-up.io",
      ),
    ]);
  });

  it("Confirm emails, phone numbers and words with a dot aren't links, and a chat with none answers an empty page", async () => {
    const { chatId, tab, w } = await pair();
    for (const text of [
      "Mail me at trips@made-up.edu",
      "or call (619) 555-0188",
      "Version 2.5 is out.Then we go",
      "No address here",
    ]) {
      await say(w, chatId, text);
    }

    expect(await links(tab, chatId)).toEqual({ items: [], more: false });
  });

  it("Confirm links come 30 at a time, the next page starting after the last one shown, with none twice or missing", async () => {
    const { chatId, tab, w } = await pair();
    const said = [];
    for (let i = 0; i < 65; i += 1) {
      said.push(await spaced(w, chatId, `https://made-up.org/${i}`));
      if (i % 10 === 0) await spaced(w, chatId, `Just words ${i}`);
    }

    const pages = [];
    let before: string | null = null;
    for (let i = 0; i < 3; i += 1) {
      const page: Awaited<ReturnType<typeof links>> = await links(
        tab,
        chatId,
        before,
      );
      pages.push(page);
      before = page.items.at(-1)!.messageId;
    }

    expect(pages.map((page) => [page.items.length, page.more])).toEqual([
      [30, true],
      [30, true],
      [5, false],
    ]);
    expect(
      pages.flatMap((page) => page.items.map((item) => item.messageId)),
    ).toEqual(said.map((one) => one.id).reverse());
  }, 60_000);
});

describe("Links nobody may see", () => {
  it.each(WAYS)(
    "Confirm the links are answered as if a message had never been there when it's $what",
    async ({ make }) => {
      startClock();
      const world = await make();

      // Exactly one page: a hidden link counted anywhere would say there's more.
      expect(await links(world.tab, world.chatId)).toEqual({
        items: seenLinks(world),
        more: false,
      });
    },
    60_000,
  );

  it.each(["group", "direct"] as const)(
    "Confirm unblocking someone brings their links back to a %s chat",
    async (kind) => {
      startClock();
      const me = person("Made Up Me");
      const writer = person("Made Up Writer");
      const chatId = await newChat([me, writer], {
        kind,
        ...(kind === "direct" && { name: null }),
      });
      const w = await connect(writer);
      const theirs = await say(w, chatId, "https://made-up.org/theirs");
      await block(me, [writer], 2);
      const tab = await connect(me);
      expect((await links(tab, chatId)).items).toEqual([]);

      await block(me, [], 3);
      expect((await links(tab, chatId)).items).toEqual([
        linkItem(writer, theirs, "https://made-up.org/theirs", "made-up.org"),
      ]);
    },
  );

  it("Confirm someone who's out of a chat sees the link a message had when they went, and not one edited in later", async () => {
    const { me, writer, chatId, tab, w } = await pair();
    const one = await say(w, chatId, "https://old.made-up.org/a");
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
    await done(w, editTo(chatId, one.id, "https://new.made-up.org/b"));

    expect((await links(tab, chatId)).items).toEqual([
      linkItem(writer, one, "https://old.made-up.org/a", "old.made-up.org"),
    ]);
    expect((await links(w, chatId)).items).toEqual([
      linkItem(writer, one, "https://new.made-up.org/b", "new.made-up.org"),
    ]);
  });
});
