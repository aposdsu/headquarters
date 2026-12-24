// Photos and files in messages: asking for a place, sending a file to it,
// naming it in a message and showing it, with the limits, who may, and a
// chat's own photo. An address is the only thing between a file and anyone, so
// most of this is about what an address must not do.
import { env, exports } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { type EventOf } from "../../../../lib/messages/contract.ts";
import { CHAPTER_START } from "../../../../lib/messages/may.ts";
import {
  connect,
  everything,
  HQ,
  person,
  putMember,
  putSettings,
  savedWith,
  SERVICE,
  uuid,
  type Person,
} from "./service.ts";
import {
  begin,
  chatOf,
  end,
  MINUTE,
  newChat,
  openChat,
  putChat,
  seat,
  SECOND,
  startClock,
  tick,
} from "./helpers.ts";
import {
  attach,
  attaching,
  DOCX,
  expectNo,
  expectShows,
  file,
  filesTotal,
  html,
  jpeg,
  keyOf,
  keys,
  linksFor,
  messageOf,
  office,
  pdf,
  photo,
  refused,
  refusedAtAll,
  sending,
  sendTo,
  share,
  show,
  upload,
  webp,
  days,
  DAY,
  type Upload,
} from "./uploading.ts";

beforeEach(async () => {
  await begin();
  startClock();
});
afterEach(end);

const HALF_DAY = DAY / 2;

/** A group of two, with a tab each. */
async function two() {
  const ana = person("Made Up Ana");
  const ben = person("Made Up Ben");
  const chatId = await newChat([ana, ben]);
  return { ana, ben, chatId, a: await connect(ana), b: await connect(ben) };
}

describe("Sending and showing", () => {
  it("Confirm two photos and a PDF are stored under their chat, sent in one message and shown to the others exactly as uploaded", async () => {
    const { chatId, a, b } = await two();
    const sent = [photo(200), photo(300), file()];
    const messageId = await share(a, chatId, sent);

    const arrived = await b.next("message", (e) => e.item.id === messageId);
    expect(arrived.item).toMatchObject({
      text: "",
      files: sent.map((one) => ({
        id: one.id,
        kind: one.asked.kind,
        name: one.asked.name,
        type: one.asked.type,
        size: one.bytes.length,
      })),
    });
    const { files } = await messageOf(b, chatId, messageId);
    for (const [i, one] of sent.entries()) {
      const addresses = files[i]!.addresses!;
      expect(keyOf(addresses.full)).toBe(`c/${chatId}/${one.id}`);
      await expectShows(addresses.full, one.bytes);
      if (one.small) await expectShows(addresses.small!, one.small);
      else expect(addresses.small).toBeNull();
    }
    expect(files[0]).toMatchObject({ width: 40, height: 30 });
    expect(await filesTotal()).toBe(
      sent.reduce(
        (all, one) => all + one.bytes.length + (one.small?.length ?? 0),
        0,
      ),
    );
  });

  it("Confirm an address for looking ends at a fixed time 12 to 24 hours ahead, is the same until then and is refused after", async () => {
    const { chatId, a, b } = await two();
    const one = photo();
    await share(a, chatId, [one]);

    const [first] = await linksFor(b, chatId, [one.id]);
    const { until, full } = first!.addresses!;
    expect(until % HALF_DAY).toBe(0);
    expect(until - Date.now()).toBeGreaterThanOrEqual(HALF_DAY);
    expect(until - Date.now()).toBeLessThanOrEqual(DAY);
    tick(MINUTE);
    const [again] = await linksFor(b, chatId, [one.id]);
    expect(again!.addresses!.full).toBe(full);

    tick(until - Date.now() + SECOND);
    await expectNo(await show(full), "after its time");
  });

  it("Confirm a photo and a PDF open in place, Word and a download address save to the device, and none can run as a page", async () => {
    const { chatId, a, b } = await two();
    const evil = 'x"\r\nX-Evil: 1 résumé.pdf';
    const sent: Upload[] = [
      photo(),
      file(evil, "application/pdf", pdf(200)),
      file("page.html.docx", DOCX),
    ];
    const messageId = await share(a, chatId, sent);
    const { files } = await messageOf(b, chatId, messageId);

    for (const [i, saves] of [false, false, true].entries()) {
      const { full, download } = files[i]!.addresses!;
      for (const [address, saved] of [
        [full, saves],
        [download, true],
      ] as const) {
        const response = await expectShows(address, sent[i]!.bytes);
        const header = (name: string) => response.headers.get(name) ?? "";
        expect(header("content-type")).toBe(sent[i]!.asked.type);
        expect(header("x-content-type-options")).toBe("nosniff");
        expect(header("content-security-policy")).toContain(
          "default-src 'none'",
        );
        expect(header("cache-control")).toContain("private");
        expect(header("cache-control")).toContain("immutable");
        expect(header("content-disposition").startsWith("attachment")).toBe(
          saved,
        );
        expect(response.headers.get("x-evil")).toBeNull();
      }
    }
  });

  it("Confirm another website may ask before it sends, and HQ's page can read the answer to an upload", async () => {
    const { chatId, a } = await two();
    const one = file();
    const [place] = await attach(a, chatId, [one]);

    const asked = await exports.default.fetch(SERVICE + place!.put, {
      method: "OPTIONS",
      headers: {
        Origin: HQ,
        "Access-Control-Request-Method": "PUT",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(asked.ok).toBe(true);
    expect(["*", HQ]).toContain(
      asked.headers.get("access-control-allow-origin"),
    );
    expect(asked.headers.get("access-control-allow-methods")).toContain("PUT");
    expect(
      asked.headers.get("access-control-allow-headers")?.toLowerCase(),
    ).toContain("content-type");

    const put = await sendTo(place!.put, one.bytes, one.asked.type);
    expect(put.status).toBe(204);
    expect(["*", HQ]).toContain(put.headers.get("access-control-allow-origin"));
  });
});

describe("Uploading", () => {
  it("Confirm bytes that don't fit the type, or a size or type that wasn't signed, are refused and nothing is stored", async () => {
    const { chatId, a } = await two();
    const cases: [string, Upload, Uint8Array, string?][] = [
      ["a page as a JPEG", photo(200), html(200)],
      ["a WebP as a JPEG", photo(200), webp(200)],
      ["a page as a PDF", file(), html(90)],
      ["a JPEG as a PDF", file(), jpeg(90)],
      ["a page as a Word file", file("a.docx", DOCX), html(80)],
      ["a PDF as a Word file", file("a.docx", DOCX), pdf(80)],
      ["one byte more", file(), pdf(91)],
      ["one byte less", file(), pdf(89)],
      ["another type", file(), pdf(90), "text/html"],
      [
        "an Office file said to be a page",
        file("a.docx", DOCX),
        office(80),
        "text/html",
      ],
    ];
    for (const [what, one, bytes, type] of cases) {
      const [place] = await attach(a, chatId, [one]);
      await expectNo(
        await sendTo(place!.put, bytes, type ?? one.asked.type),
        what,
      );
      await refusedAtAll(a, sending(chatId, [one.id]), `sending ${what}`);
    }
    expect(await keys()).toEqual([]);
  });

  it("Confirm a page, a picture that can hold a script or any other kind of file gets no address", async () => {
    const { chatId, a } = await two();
    for (const type of [
      "text/html",
      "image/svg+xml",
      "video/quicktime",
      "image/png",
    ]) {
      const one = file("made-up", "application/pdf");
      const command = attaching(chatId, [one]);
      await refused(
        a,
        {
          ...command,
          files: [{ ...one.asked, type } as (typeof command.files)[number]],
        },
        "bad-request",
        type,
      );
    }
    expect(await keys()).toEqual([]);
  });

  it("Confirm an upload address works once, for 10 minutes, unchanged, for its own file and never for looking", async () => {
    const { chatId, a, b } = await two();
    const one = file();
    const other = file();
    const [place, otherPlace] = await attach(a, chatId, [one, other]);
    expect(place!.until - Date.now()).toBeLessThanOrEqual(10 * MINUTE);

    const changed = (name: string, value: string) => {
      const url = new URL(SERVICE + place!.put);
      url.searchParams.set(name, value);
      return url.pathname + url.search;
    };
    const signature = new URL(SERVICE + place!.put).searchParams.get(
      "signature",
    )!;
    for (const [what, address] of [
      ["a later time", changed("until", String(place!.until + DAY))],
      ["another size", changed("size", "91")],
      ["another type", changed("type", DOCX)],
      ["another name", changed("name", "other.pdf")],
      ["a download", changed("download", "1")],
      [
        "a made-up signature",
        changed("signature", "A".repeat(signature.length)),
      ],
      ["another file's key", place!.put.replace(one.id, other.id)],
      ["no signature at all", `/v1/files/c/${chatId}/${one.id}`],
    ]) {
      const size = what === "another size" ? 91 : 90;
      await expectNo(
        await sendTo(
          address!,
          pdf(size),
          what === "another type" ? DOCX : one.asked.type,
        ),
        what!,
      );
    }
    await expectNo(await show(place!.put), "looking with an upload address");
    expect(await keys()).toEqual([]);

    expect((await sendTo(place!.put, one.bytes, one.asked.type)).status).toBe(
      204,
    );
    const different = pdf(90);
    different[80] = 1;
    await expectNo(
      await sendTo(place!.put, different, one.asked.type),
      "used again",
    );
    tick(10 * MINUTE);
    await expectNo(
      await sendTo(otherPlace!.put, other.bytes, other.asked.type),
      "after 10 minutes",
    );
    expect(await keys()).toEqual([`c/${chatId}/${one.id}`]);

    const command = sending(chatId, [one.id]);
    expect(await a.ask(command)).toMatchObject({ type: "sent" });
    const [{ addresses }] = await linksFor(b, chatId, [one.id]);
    await expectShows(addresses!.full, one.bytes);
    await expectNo(
      await sendTo(addresses!.full, different, one.asked.type),
      "uploading with an address for looking",
    );
    await expectNo(
      await show(addresses!.full.replace(one.id, other.id)),
      "looking at another file",
    );
    await expectNo(await show(`/v1/files/c/${chatId}/${one.id}`), "guessed");
  });

  it("Confirm trying a failed upload again gets a new address in the old one's place", async () => {
    const { chatId, a } = await two();
    const one = file();
    const [first] = await attach(a, chatId, [one]);
    await expectNo(
      await sendTo(first!.put, html(90), one.asked.type),
      "the wrong bytes",
    );

    const again = file();
    again.asked = { ...again.asked, insteadOf: one.id };
    await upload(a, chatId, [again]);
    await expectNo(
      await sendTo(first!.put, one.bytes, one.asked.type),
      "the replaced address",
    );
    await refusedAtAll(a, sending(chatId, [one.id]), "the replaced file");
    tick();
    expect(await a.ask(sending(chatId, [again.id]))).toMatchObject({
      type: "sent",
    });
  });
});

describe("Trying two files again in one place", () => {
  it("Confirm two files can't both take one failed upload's place, and nothing of it changes", async () => {
    const { chatId, a } = await two();
    const one = file();
    const [first] = await attach(a, chatId, [one]);
    await expectNo(
      await sendTo(first!.put, html(90), one.asked.type),
      "the wrong bytes",
    );
    const again = () => {
      const next = file();
      next.asked = { ...next.asked, insteadOf: one.id };
      return next;
    };
    const before = await everything();

    await refused(a, attaching(chatId, [again(), again()]), "bad-request");

    expect(await everything()).toEqual(before);
    expect(await keys()).toEqual([]);
    await upload(a, chatId, [again()]);
  });
});

describe("Naming files in a message", () => {
  it("Confirm another member's file, another chat's, one not uploaded yet or one sent already is refused, and nothing is saved", async () => {
    const { ana, ben, chatId, a, b } = await two();
    const elsewhere = await newChat([ana, ben]);
    const mine = file();
    const waiting = file();
    await upload(a, chatId, [mine]);
    await attach(a, chatId, [waiting]);

    const words = "Quokka";
    await refusedAtAll(
      b,
      sending(chatId, [mine.id], words),
      "another member's",
    );
    await refusedAtAll(
      a,
      sending(elsewhere, [mine.id], words),
      "another chat's",
    );
    await refusedAtAll(a, sending(chatId, [waiting.id], words), "not uploaded");
    await refusedAtAll(a, sending(chatId, [uuid()], words), "made up");
    await refusedAtAll(
      a,
      sending(chatId, [mine.id, mine.id], words),
      "twice in one",
    );
    expect(await savedWith(words)).toBe(0);

    tick();
    expect(await a.ask(sending(chatId, [mine.id]))).toMatchObject({
      type: "sent",
    });
    await refusedAtAll(a, sending(chatId, [mine.id], words), "sent already");
    expect(await savedWith(words)).toBe(0);
  });

  it("Confirm asking for a place under another file's id is refused and leaves that file as it was", async () => {
    const { chatId, a, b } = await two();
    const theirs = file();
    await share(a, chatId, [theirs]);
    const reused = file();
    reused.asked = { ...reused.asked, id: theirs.id };
    await refusedAtAll(b, attaching(chatId, [reused]), "the same id");
    const instead = file();
    instead.asked = { ...instead.asked, insteadOf: theirs.id };
    await refusedAtAll(b, attaching(chatId, [instead]), "in another's place");
    await refusedAtAll(
      a,
      attaching(chatId, [instead]),
      "in a sent one's place",
    );

    const [{ addresses }] = await linksFor(a, chatId, [theirs.id]);
    await expectShows(addresses!.full, theirs.bytes);
  });

  it("Confirm someone only gets addresses for files of messages they may see", async () => {
    const { ana, ben, chatId, a, b } = await two();
    const early = file();
    await share(a, chatId, [early]);
    const late = person("Made Up Late");
    tick();
    await putMember(late);
    const joined = Date.now();
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben),
          seat(late, { periods: [{ from: joined, until: null }] }),
        ],
        { version: 2 },
      ),
    );
    const l = await connect(late);
    expect(await linksFor(l, chatId, [early.id])).toEqual([
      { id: early.id, addresses: null },
    ]);

    const outsider = person("Made Up Outsider");
    const own = await newChat([outsider]);
    const o = await connect(outsider);
    expect(await linksFor(o, own, [early.id])).toEqual([
      { id: early.id, addresses: null },
    ]);
    await refused(
      o,
      { type: "links", requestId: uuid(), chatId, fileIds: [early.id] },
      "not-found",
    );
    await refused(o, attaching(chatId, [file()]), "not-found");

    tick();
    await putChat(
      chatId,
      chatOf(
        [
          seat(ana),
          seat(ben, {
            inChat: false,
            leftHow: "removed",
            periods: [{ from: 1_000, until: Date.now() }],
          }),
          seat(late, { periods: [{ from: joined, until: null }] }),
        ],
        { version: 3 },
      ),
    );
    const since = file();
    await share(a, chatId, [since]);
    const answers = await linksFor(b, chatId, [early.id, since.id]);
    expect(answers.find((f) => f.id === early.id)!.addresses).not.toBeNull();
    expect(answers.find((f) => f.id === since.id)!.addresses).toBeNull();
  });
});

describe("Who may add", () => {
  const chapterChat = (who: Person, lets: ("write" | "add")[], version = 1) =>
    chatOf([seat(who, { lets })], {
      version,
      kind: "chapter",
      settings: CHAPTER_START,
    });

  it("Confirm someone who may write but not add, or add but not write, or whose sending is off, can neither upload nor send a photo", async () => {
    const me = person("Made Up Me");
    await putMember(me);
    const chatId = uuid();
    await putChat(chatId, chapterChat(me, ["write", "add"]));
    const tab = await connect(me);
    const ready = photo();
    await upload(tab, chatId, [ready]);

    let version = 1;
    for (const lets of [["write"], ["add"]] as const) {
      tick();
      await putChat(chatId, chapterChat(me, [...lets], (version += 1)));
      await refused(
        tab,
        attaching(chatId, [photo()]),
        "not-allowed",
        `attach, only ${lets}`,
      );
      await refused(
        tab,
        sending(chatId, [ready.id]),
        "not-allowed",
        `send, only ${lets}`,
      );
    }

    tick();
    await putChat(chatId, chapterChat(me, ["write", "add"], (version += 1)));
    await putMember(me, { version: 2, maySend: false });
    await refused(tab, attaching(chatId, [photo()]), "sending-off");
    await refused(tab, sending(chatId, [ready.id]), "sending-off");
  });
});

describe("Limits", () => {
  it("Confirm more than 10 at once, a file over 10 MB, a photo over 5 MB and a small copy over 1 MB get no address", async () => {
    const { chatId, a } = await two();
    const MB = 1024 * 1024;
    const over: [string, Upload[]][] = [
      ["11 files", Array.from({ length: 11 }, () => file())],
      ["a big file", [file()]],
      ["a big photo", [photo()]],
      ["a big small copy", [photo()]],
    ];
    over[1]![1][0]!.asked.size = 10 * MB + 1;
    over[2]![1][0]!.asked.size = 5 * MB + 1;
    const small = over[3]![1][0]!.asked;
    if (small.kind === "photo") small.small.size = MB + 1;
    for (const [what, uploads] of over) {
      await refused(a, attaching(chatId, uploads), "bad-request", what);
    }
    expect((await everything()).files).toEqual([]);
  });

  it("Confirm the 31st photo or file of a day is refused with when it starts again, and a retry doesn't count", async () => {
    const { chatId, a, b } = await two();
    const ten = () => Array.from({ length: 10 }, () => file());
    const first = ten();
    await attach(a, chatId, first);
    await attach(a, chatId, ten());
    await attach(a, chatId, ten());

    tick();
    const answer = await a.ask(attaching(chatId, [file()]));
    expect(answer).toMatchObject({ type: "refused", why: "files-day-limit" });
    const { until } = answer as EventOf<"refused">;
    expect(until!).toBeGreaterThan(Date.now());
    expect(until!).toBeLessThanOrEqual(Date.now() + DAY);

    const retry = file();
    retry.asked = { ...retry.asked, insteadOf: first[0]!.id };
    await attach(a, chatId, [retry]);
    // Each member has their own.
    await attach(b, chatId, [file()]);

    tick(until! - Date.now() + MINUTE);
    await attach(await connect(a.who), chatId, [file()]);
  });

  it("Confirm when the space is used up a photo is refused and text still sends, and an upload never sent frees its space after a day", async () => {
    const { ana, chatId, a } = await two();
    await putSettings({ version: 1, spaceBytes: 400 });
    const unsent = photo(200, 120);
    const [place] = await attach(a, chatId, [unsent]);
    expect((await sendTo(place!.put, unsent.bytes, "image/jpeg")).status).toBe(
      204,
    );
    expect(
      (await sendTo(place!.putSmall!, unsent.small!, "image/webp")).status,
    ).toBe(204);

    await refused(a, attaching(chatId, [photo(200, 120)]), "space-full");
    tick();
    expect(await a.ask(sending(chatId, [], "Words still go"))).toMatchObject({
      type: "sent",
    });

    await days(2);
    expect(await keys()).toEqual([]);
    const later = await connect(ana);
    await refusedAtAll(later, sending(chatId, [unsent.id]), "gone after a day");
    await attach(later, chatId, [photo(200, 120)]);
  });
});

describe("A chat's photo", () => {
  it("Confirm the photo HQ names for a group is shown to everyone in it, and it goes in no message", async () => {
    const { ana, ben, chatId, a, b } = await two();
    const one = photo();
    await upload(a, chatId, [one], { chatPhoto: true });
    await refusedAtAll(
      a,
      sending(chatId, [one.id]),
      "a chat's photo in a message",
    );

    tick();
    await putChat(
      chatId,
      chatOf([seat(ana), seat(ben)], { version: 2, photo: one.id }),
    );
    const { chat } = await openChat(b, chatId);
    expect(chat.photo).toMatchObject({ fileId: one.id });
    const response = await show(chat.photo!.address);
    expect(response.status).toBe(200);
    await response.arrayBuffer();

    tick();
    await putChat(chatId, chatOf([seat(ana), seat(ben)], { version: 3 }));
    expect((await openChat(b, chatId)).chat.photo).toBeNull();
  });

  it("Confirm in a chapter chat whoever its setting lets edit gets a place for its photo, which shows once HQ names it", async () => {
    const [plain, picked] = [person("Made Up Plain"), person("Made Up Picked")];
    const state = (version: number, over: { photo?: string } = {}) =>
      chatOf(
        [
          seat(plain, { lets: ["write", "react", "add"] }),
          seat(picked, { lets: ["write", "react", "add", "edit"] }),
        ],
        {
          version,
          kind: "chapter",
          settings: { ...CHAPTER_START, edit: "some" },
          ...over,
        },
      );
    for (const one of [plain, picked]) await putMember(one);
    const chatId = uuid();
    await putChat(chatId, state(1));
    const theirs = await connect(picked);
    const mine = await connect(plain);

    await refused(
      mine,
      attaching(chatId, [photo()], { chatPhoto: true }),
      "not-allowed",
    );
    const one = photo();
    await upload(theirs, chatId, [one], { chatPhoto: true });
    tick();
    await putChat(chatId, state(2, { photo: one.id }));

    const { chat } = await openChat(mine, chatId);
    expect(chat.photo).toMatchObject({ fileId: one.id });
    const response = await show(chat.photo!.address);
    expect(response.status).toBe(200);
    await response.arrayBuffer();
  });

  it("Confirm only someone who may edit the group gets a place for its photo, and only one photo", async () => {
    const people = Array.from({ length: 21 }, (_, i) => person(`Made Up ${i}`));
    const chatId = await newChat(people);
    await putChat(
      chatId,
      chatOf(
        people.map((one, i) => seat(one, { isAdmin: i === 0 })),
        { version: 2 },
      ),
    );
    const admin = await connect(people[0]!);
    const plain = await connect(people[1]!);
    await refused(
      plain,
      attaching(chatId, [photo()], { chatPhoto: true }),
      "not-allowed",
    );
    await refusedAtAll(
      admin,
      attaching(chatId, [file()], { chatPhoto: true }),
      "a PDF",
    );
    await refusedAtAll(
      admin,
      attaching(chatId, [photo(), photo()], { chatPhoto: true }),
      "two photos",
    );
    await attach(admin, chatId, [photo()], { chatPhoto: true });
    expect(await env.FILES.list()).toMatchObject({ objects: [] });
  });
});
