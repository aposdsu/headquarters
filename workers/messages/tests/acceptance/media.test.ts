// A chat's links, photos and files, newest first: what counts as each, a page at
// a time, and what nobody may see.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { connect, person, uuid, type Person, type Tab } from "./service.ts";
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
import { deletion, done, editTo } from "./changing.ts";
import {
  block,
  FILE_WAYS,
  filesOf,
  linkItem,
  links,
  namedPhoto,
  searching,
  seenLinks,
  shareFiles,
  spaced,
  WAYS,
  type Shared,
} from "./finding.ts";
import { DAY, expectShows, file, messageOf, photo } from "./uploading.ts";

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

/**
 * One file a message, a second apart, with a new day before each 30, which is
 * as many as a member can send in one.
 */
async function singles(tab: Tab, chatId: string, count: number) {
  const sent: Shared[] = [];
  for (let i = 0; i < count; i += 1) {
    if (i % 30 === 0) tick(DAY);
    sent.push(await shareFiles(tab, chatId, [file(`made-up ${i}.pdf`)]));
  }
  return sent;
}

const newestFirst = (sent: Shared[]) => sent.map((one) => one.id).reverse();

/** Every page of one kind, following the last item's message. */
async function allPages(tab: Tab, chatId: string, kind: "photos" | "files") {
  const pages = [];
  let before: string | null = null;
  do {
    const page: Awaited<ReturnType<typeof filesOf>> = await filesOf(
      tab,
      chatId,
      kind,
      before,
    );
    pages.push(page);
    before = page.items.at(-1)?.messageId ?? null;
  } while (pages.at(-1)!.more && pages.length < 10);
  return pages;
}

describe("A chat's photos and files", () => {
  it("Confirm Photos lists only photos and Files only the other files, newest first, each with who sent it, when and its message", async () => {
    const { me, writer, chatId, tab, w } = await pair();
    const beach = photo();
    const notes = file("notes.pdf");
    const first = await shareFiles(w, chatId, [beach]);
    const second = await shareFiles(tab, chatId, [notes]);
    const mixedPhoto = photo();
    const mixedFile = file("plan.pdf");
    const mixed = await shareFiles(w, chatId, [mixedPhoto, mixedFile]);
    await say(w, chatId, "https://made-up.org/not-a-file");

    const item = async (from: Person, sent: Shared, id: string) => ({
      kind: "file",
      messageId: sent.id,
      from: from.memberId,
      at: sent.at,
      file: {
        ...(await messageOf(tab, chatId, sent.id)).files.find(
          (one) => one.id === id,
        ),
        addresses: expect.anything(),
      },
    });
    const photos = await filesOf(tab, chatId, "photos");
    expect(photos).toEqual({
      items: [
        await item(writer, mixed, mixedPhoto.id),
        await item(writer, first, beach.id),
      ],
      more: false,
    });
    expect(await filesOf(tab, chatId, "files")).toEqual({
      items: [
        await item(writer, mixed, mixedFile.id),
        await item(me, second, notes.id),
      ],
      more: false,
    });
    await expectShows(photos.items[1]!.file.addresses!.full, beach.bytes);
  });

  it("Confirm a chat with no photos or files answers an empty page of each", async () => {
    const { chatId, tab, w } = await pair();
    await say(w, chatId, "Only words");

    for (const kind of ["photos", "files"] as const) {
      expect(await filesOf(tab, chatId, kind)).toEqual({
        items: [],
        more: false,
      });
    }
  });

  it("Confirm files come 30 at a time, the next page starting after the last one shown, with none twice or missing", async () => {
    const { chatId, tab, w } = await pair();
    const sent = await singles(w, chatId, 65);

    const pages = await allPages(tab, chatId, "files");

    expect(pages.map((page) => [page.items.length, page.more])).toEqual([
      [30, true],
      [30, true],
      [5, false],
    ]);
    expect(
      pages.flatMap((page) => page.items.map((one) => one.messageId)),
    ).toEqual(newestFirst(sent));
  }, 60_000);

  it("Confirm no photo is shown twice or missed when a page would end inside a message of ten", async () => {
    const { chatId, tab, w } = await pair();
    const uploads = [];
    // Newest first that's 7, 10, 10 and then the ten the 30th is among.
    for (const [i, size] of [10, 10, 10, 10, 7].entries()) {
      if (i % 2 === 0) tick(DAY);
      const lot = Array.from({ length: size }, () =>
        namedPhoto(`${uuid()}.jpg`),
      );
      await shareFiles(w, chatId, lot);
      uploads.push(...lot);
    }

    const pages = await allPages(tab, chatId, "photos");
    const shown = pages.flatMap((page) => page.items.map((one) => one.file.id));

    expect(new Set(shown).size, "none twice").toBe(shown.length);
    expect([...shown].sort()).toEqual(uploads.map((one) => one.id).sort());
    // A message can be kept whole, so a page is within a message of 30.
    for (const page of pages.slice(0, -1)) {
      expect(page.items.length).toBeGreaterThanOrEqual(21);
      expect(page.items.length).toBeLessThanOrEqual(39);
    }
    expect(pages.length).toBe(2);
  }, 60_000);

  it("Confirm a file whose message is deleted between two pages isn't in the next one", async () => {
    const { chatId, tab, w } = await pair();
    const sent = await singles(w, chatId, 45);
    const first = await filesOf(tab, chatId, "files");
    expect(first.more).toBe(true);

    await done(w, deletion(chatId, sent[3]!.id));

    const next = await filesOf(
      tab,
      chatId,
      "files",
      first.items.at(-1)!.messageId,
    );
    expect(next.items.map((one) => one.messageId)).toEqual(
      newestFirst(sent.slice(0, 15).filter((_, i) => i !== 3)),
    );
    expect(next.more).toBe(false);
  }, 60_000);
});

describe("Photos and files nobody may see", () => {
  it.each(FILE_WAYS)(
    "Confirm photos and files are answered as if a message had never been there when it's $what",
    async ({ make }) => {
      startClock();
      const { tab, chatId, seen } = await make();

      // Exactly a page of each: a hidden one counted would say there's more.
      for (const kind of ["photos", "files"] as const) {
        const sent = seen.flatMap((lot) => lot[kind]).reverse();
        const { items, more } = await filesOf(tab, chatId, kind);

        expect(more, kind).toBe(false);
        expect(items.map((one) => one.messageId)).toEqual(
          sent.flatMap((one) => one.names.map(() => one.id)),
        );
        // The order of the files within one message is left open.
        expect(items.map((one) => one.file.name).sort()).toEqual(
          sent.flatMap((one) => one.names).sort(),
        );
      }
    },
    60_000,
  );

  it("Confirm someone never in a chat is answered about its photos, files and file names as for a chat that doesn't exist", async () => {
    const { chatId, w } = await pair();
    await shareFiles(w, chatId, [namedPhoto("zebrawood.jpg")]);
    await shareFiles(w, chatId, [file("zebrawood.pdf")]);
    const outsider = person("Made Up Outsider");
    await newChat([outsider]);
    const tab = await connect(outsider);

    for (const command of [
      (id: string) =>
        ({
          type: "media",
          requestId: uuid(),
          chatId: id,
          kind: "photos",
          before: null,
        }) as const,
      (id: string) =>
        ({
          type: "media",
          requestId: uuid(),
          chatId: id,
          kind: "files",
          before: null,
        }) as const,
      (id: string) => searching(id, "zebrawood"),
    ]) {
      const real = { ...(await tab.ask(command(chatId))), requestId: null };
      expect(real).toEqual({
        ...(await tab.ask(command(uuid()))),
        requestId: null,
      });
      expect(real).toMatchObject({ type: "refused", why: "not-found" });
    }
  });
});
