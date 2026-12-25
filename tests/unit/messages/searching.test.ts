import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import {
  after,
  choose,
  search,
  searchIn,
  start,
  type,
  wayBackIn,
} from "@/app/(app)/(shell)/messages/searching/model";
import type { Command, Connection } from "@/lib/messages/contract";
import type { Nav } from "@/app/(app)/(shell)/messages/use-view";
import { linksOf } from "@/lib/messages/media-items";
import { excerpt, isIn, marked, soughtIn } from "@/lib/messages/matching";
import type { MessageView } from "@/lib/messages/shapes";
import { CHATS, createStandIn, MEMBERS } from "@/lib/messages/stand-in";

const says = (text: string, typed: string) =>
  marked(text, soughtIn(typed))
    .map((one) => (one.found ? `[${one.text}]` : one.text))
    .join("");

describe("marking", () => {
  it.each([
    ["Bring COFFEE, coffee!", "Coffee", "Bring [COFFEE], [coffee]!"],
    // A capital whose small form is longer moves nothing that comes after it.
    ["İİ at İzmir today", "today", "İİ at İzmir [today]"],
    ["ÉLAN, e\u0301lan", "Él", "[ÉL]AN, [él]an"],
    ["ΟΔΟΣ and οδός", "οδοσ", "[ΟΔΟΣ] and οδός"],
    ["party 🎉🎉 time", "🎉 t", "party 🎉[🎉 t]ime"],
    ["aaaa", "aa", "[aa][aa]"],
    ["100% (sure)", "% (", "100[% (]sure)"],
    ["nothing", "x", "nothing"],
  ])("%s for %s", (text, typed, shown) => {
    expect(says(text, typed)).toBe(shown);
    expect(isIn(text, soughtIn(typed))).toBe(shown.includes("["));
  });

  it("starts a long line near what was found", () => {
    const words = `${"far away ".repeat(20)}then coffee at last`;
    const [first, second] = excerpt(words, "coffee");
    expect(first!.text).toMatch(/^…\S.{0,24}$/);
    expect(first!.text.endsWith("then ")).toBe(true);
    expect(second).toEqual({ text: "coffee", found: true });
  });
});

describe("a message's links", () => {
  const message = { id: "m", from: "f", at: 1, card: null };

  it("lists each once, with its site", () => {
    const text = "https://www.a.org/x b.com, https://www.a.org/x me@c.org";
    expect(linksOf({ ...message, text }).map(({ card }) => card)).toEqual([
      expect.objectContaining({
        address: "https://www.a.org/x",
        site: "a.org",
      }),
      expect.objectContaining({ address: "https://b.com", site: "b.com" }),
    ]);
  });

  it("leaves out what no browser takes for an address, and anything past a page", () => {
    expect(linksOf({ ...message, text: "https://a.org:99999/x" })).toEqual([]);
    const many = Array.from({ length: 40 }, (_, i) => `a${i}.us`).join(" ");
    expect(linksOf({ ...message, text: many })).toHaveLength(30);
  });
});

describe("a search", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const settle = () => vi.advanceTimersByTimeAsync(10);

  async function begin() {
    const service = createStandIn();
    const model = createModel();
    const real = service.connect(MEMBERS.maya);
    const held: Command[] = [];
    let holds = false;
    const connection: Connection = {
      ...real,
      get state() {
        return real.state;
      },
      send(command) {
        if (!holds || command.type !== "search") return real.send(command);
        held.push(command);
        return "sent";
      },
    };
    const stop = start(model);
    model.start(connection, MEMBERS.maya);
    model.open(CHATS.beach);
    await settle();
    return {
      service,
      model,
      stop,
      hold: () => void (holds = true),
      refuseFirst: () =>
        void real.send({
          ...held.shift()!,
          chatId: crypto.randomUUID(),
        } as Command),
      letGo: () => held.splice(0).forEach((one) => real.send(one)),
      found: () => {
        const answer = searchIn(model.state, CHATS.beach)?.answer;
        return answer?.is === "found"
          ? answer.messages.map((one) => one.text)
          : (answer?.is ?? null);
      },
    };
  }
  const write = (
    { service }: Awaited<ReturnType<typeof begin>>,
    text: string,
  ) => service.write({ chatId: CHATS.beach, from: MEMBERS.noah, text });

  it("lets go of an answer to words that were changed since", async () => {
    const here = await begin();
    write(here, "Zebrawood oars");
    here.hold();
    type(here.model, CHATS.beach, "zebra");
    void search(here.model);
    type(here.model, CHATS.beach, "zebrawood x");
    here.letGo();
    await settle();
    expect(here.found()).toBeNull();
  });

  it("is asked again after the connection was lost, and not kept meanwhile", async () => {
    const here = await begin();
    write(here, "Zebrawood oars");
    type(here.model, CHATS.beach, "zebra");
    void search(here.model);
    await settle();
    expect(here.found()).toEqual(["Zebrawood oars"]);
    here.service.behave({ offline: true });
    await settle();
    here.service.behave({ offline: false });
    await settle();
    expect(here.found()).toBeNull();
  });

  it("still leads back from a result after the connection was lost", async () => {
    const here = await begin();
    const { model, service } = here;
    write(here, "Zebrawood oars");
    type(model, CHATS.beach, " zebra ");
    void search(model);
    await settle();
    expect(wayBackIn(model.state, CHATS.beach)).toBeNull();
    choose(model, { sheet: null, up() {} } as unknown as Nav, "any");
    expect(wayBackIn(model.state, CHATS.beach)).toBe("zebra");
    service.behave({ offline: true });
    await settle();
    service.behave({ offline: false });
    await settle();
    expect(wayBackIn(model.state, CHATS.beach)).toBe("zebra");
    expect(wayBackIn(model.state, "another chat")).toBeNull();
  });

  it("takes only the answer to the last one asked, though the words are the same", async () => {
    const here = await begin();
    write(here, "Zebrawood oars");
    here.hold();
    type(here.model, CHATS.beach, "zebra");
    void search(here.model);
    void search(here.model);
    // The service ends the first with a refusal once it has the second.
    here.refuseFirst();
    await settle();
    expect(here.found()).toBeNull();
    here.letGo();
    await settle();
    expect(here.found()).toEqual(["Zebrawood oars"]);
  });

  it("drops what's deleted, edited to other words or written by someone just blocked", () => {
    const one = (id: string, from: string, text = "Zebra") =>
      ({
        id,
        from,
        text,
        chatId: "c",
        gone: null,
        hidden: false,
        poll: null,
        files: [],
      }) as unknown as MessageView;
    const all = [one("1", "a"), one("2", "b"), one("3", "a")];
    const ids = (some: readonly MessageView[]) => some.map(({ id }) => id);
    const changed = (message: MessageView, chatId = "c") =>
      after(all, "zebra", {
        type: "changed",
        chatId,
        messages: [message],
        chat: null,
        people: null,
      });
    expect(ids(changed({ ...all[0]!, text: "", gone: "deleted" }))).toEqual([
      "2",
      "3",
    ]);
    expect(ids(changed({ ...all[1]!, text: "Horse" }))).toEqual(["1", "3"]);
    expect(changed({ ...all[1]!, text: "A zebra" })[1]!.text).toBe("A zebra");
    expect(changed(one("9", "a"))).toBe(all);
    expect(
      ids(
        after(all, "zebra", {
          type: "you",
          you: {
            memberId: "me",
            maySend: true,
            showSeen: true,
            showOnline: true,
            blocked: ["a"],
          },
        }),
      ),
    ).toEqual(["2"]);
  });
});
