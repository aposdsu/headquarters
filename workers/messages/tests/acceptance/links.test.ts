// Link cards: what the service reads when a link is pasted, what it never
// reads, what a message shows of it, and taking a card off. Only the service
// decides, so the commands go straight to it, including ones a screen would
// never send. Every site is made up, at `fetch`.
import { reset } from "cloudflare:test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  connect,
  HQ,
  inObject,
  person,
  putSettings,
  sendCommand,
  SERVICE,
  uuid,
  type Tab,
} from "./service.ts";
import { clock, end, MINUTE, newChat, startClock, tick } from "./helpers.ts";
import { done, editTo, latest, refused, settled, shownIn } from "./changing.ts";
import {
  cardIn,
  fakeWeb,
  html,
  readCommandFor,
  readLink,
  sendLink,
} from "./linking.ts";

const APP = "https://app.made-up.org";
const PAGE = "https://news.example.org/food-drive";
const TITLE = "Spring Food Drive Wrap-up";

let web: ReturnType<typeof fakeWeb>;

beforeEach(async () => {
  await reset();
  web = fakeWeb();
});
afterEach(() => {
  end();
  vi.restoreAllMocks();
});

async function three() {
  const [ana, ben, cam] = [
    person("Ana Quillfeather"),
    person("Ben Ito"),
    person("Cam Diaz"),
  ];
  const chatId = await newChat([ana, ben, cam]);
  const [a, b, c] = [
    await connect(ana),
    await connect(ben),
    await connect(cam),
  ];
  return { ana, ben, cam, chatId, a, b, c };
}

/** The same, on a clock the test moves, with HQ's address known. */
async function ready() {
  startClock();
  await putSettings({ version: 1, appUrl: APP, appName: "Made Up App" });
  return three();
}

const card = (address: string, title: string, over: object = {}) => ({
  kind: "link",
  address,
  site: new URL(address).hostname.replace(/^www\./, ""),
  title,
  video: false,
  picture: null,
  ...over,
});

const removal = (chatId: string, messageId: string, removed = true) => ({
  type: "remove-card" as const,
  requestId: uuid(),
  chatId,
  messageId,
  removed,
});

/** Addresses that are never read, whoever or whatever leads there. */
const NEVER: [string, string][] = [
  ["a dotted number", "http://93.184.216.34/page"],
  ["this computer's number", "http://127.0.0.1/page"],
  ["the cloud's own number", "http://169.254.169.254/latest/meta-data/"],
  ["one number", "http://1572395042/page"],
  ["a hex number", "http://0x5db8d822/page"],
  ["an octal number", "http://0135.0270.0330.042/page"],
  ["an IPv6 number", "http://[2606:2800:220:1::1]/page"],
  ["an unusual port", "https://news.example.org:8443/page"],
  ["one word", "http://intranet/page"],
  ["a .local name", "http://printer.local/page"],
  ["a .internal name", "http://db.internal/page"],
  ["a .localhost name", "http://app.localhost/page"],
  ["a name and password", "https://someone:secret@news.example.org/page"],
  ["HQ, as the connection names it", `${HQ}/events`],
  ["HQ, as its settings name it", `${APP}/events`],
  ["the service's own", `${SERVICE}/v1/status`],
];

describe("Reading a pasted link", () => {
  it("Confirm a page with a title gives its card, with the site's own address and its words as written", async () => {
    const { a } = await ready();
    web.page(PAGE, "<title>Tom &amp; Jerry</title>");
    expect(await readLink(a, PAGE)).toEqual(card(PAGE, "Tom & Jerry"));

    const video = web.titled(
      "https://www.clips.example.org/watch",
      "A made-up clip",
      '<meta property="og:type" content="video.other"><meta property="og:site_name" content="Some Other Name">',
    );
    expect(await readLink(a, video)).toEqual(
      card(video, "A made-up clip", { video: true }),
    );
  });

  it("Confirm a page that gives no title, isn't a web page or isn't there stays a plain link", async () => {
    const { a, b, chatId } = await ready();
    const none = web.page(
      "https://news.example.org/untitled",
      '<meta name="description" content="Only this">',
    );
    const data = web.at(
      "https://news.example.org/data",
      () =>
        new Response('{"title":"Not a page"}', {
          headers: { "content-type": "application/json" },
        }),
    );
    for (const address of [none, data, "https://news.example.org/missing"]) {
      expect(await readLink(a, address), address).toBeNull();
      const id = await sendLink(a, chatId, address);
      expect(await shownIn(b, chatId, id), address).toMatchObject({
        text: address,
        card: null,
      });
    }
  });

  it("Confirm a sign-in page is never shown by the name it gives itself", async () => {
    const { a } = await ready();
    const locked = web.redirect(
      "https://docs.example.org/locked",
      "https://accounts.google.com/ServiceLogin?continue=x",
    );
    web.titled(
      "https://accounts.google.com/ServiceLogin?continue=x",
      "Sign in - Google Accounts",
    );
    const login = web.titled("https://news.example.org/login", "Sign in");
    expect(await readLink(a, locked)).toBeNull();
    expect(await readLink(a, login)).toBeNull();
  });

  it("Confirm a title 830 KB into a page is found, and one past 1 MB isn't", async () => {
    const { a } = await ready();
    const after = (bytes: number) =>
      `<script>/*${"a".repeat(bytes)}*/</script><meta property="og:title" content="Far down">`;
    const near = web.page("https://video.example.org/near", after(830 * 1024));
    const far = web.page("https://video.example.org/far", after(1_100_000));
    expect(await readLink(a, near)).toEqual(card(near, "Far down"));
    expect(await readLink(a, far)).toBeNull();
  });

  it("Confirm it follows 3 redirects and no more, one at a time", async () => {
    const { a } = await ready();
    const chain = (name: string, hops: number) => {
      const at = (n: number) => `https://hops.example.org/${name}/${n}`;
      for (let n = 0; n < hops; n += 1) web.redirect(at(n), at(n + 1));
      web.titled(at(hops), "Landed");
      return at;
    };
    const three = chain("three", 3);
    expect(await readLink(a, three(0))).toMatchObject({ title: "Landed" });
    expect(web.urls()).toEqual([0, 1, 2, 3].map(three));

    web.visits.length = 0;
    const four = chain("four", 4);
    expect(await readLink(a, four(0))).toBeNull();
    expect(web.urls()).toEqual([0, 1, 2, 3].map(four));
    for (const visit of web.visits) expect(visit.redirect).toBe("manual");
  });

  it("Confirm an address that's a number, has an unusual port or a name and password, isn't a public name, or is HQ's or the service's own is never read", async () => {
    const { a, b, chatId } = await ready();
    for (const [what, address] of NEVER) {
      expect(await readLink(a, address), what).toBeNull();
    }
    expect(web.urls()).toEqual([]);
    const id = await sendLink(a, chatId, NEVER[0]![1]);
    expect(await cardIn(b, chatId, id)).toBeNull();
    expect(web.urls()).toEqual([]);
  });

  it("Confirm a public page that sends it on to one of those addresses is read, and that address never is", async () => {
    const { a } = await ready();
    for (const [i, [what, address]] of NEVER.entries()) {
      web.visits.length = 0;
      const from = web.redirect(`https://hop.example.org/${i}`, address);
      expect(await readLink(a, from), what).toBeNull();
      expect(web.urls(), what).toEqual([from]);
    }
  });

  it("Confirm a page's picture at one of those addresses is never fetched", async () => {
    const { a } = await ready();
    for (const [i, [what, address]] of NEVER.entries()) {
      web.visits.length = 0;
      const page = web.titled(
        `https://pictured.example.org/${i}`,
        "Pictured",
        `<meta property="og:image" content="${address}">`,
      );
      expect(await readLink(a, page), what).toMatchObject({
        title: "Pictured",
        picture: null,
      });
      expect(web.urls(), what).toEqual([page]);
    }
  });

  it("Confirm the visit carries nothing that names the member, the chat or HQ, and no cookie or referrer", async () => {
    const { a, ana, chatId } = await ready();
    web.titled(PAGE, TITLE);
    await readLink(a, PAGE);
    expect(web.visits).toHaveLength(1);
    const [visit] = web.visits;
    expect(visit).toMatchObject({
      url: PAGE,
      method: "GET",
      redirect: "manual",
      body: "",
    });
    const names = visit!.headers.map(([name]) => name.toLowerCase());
    for (const name of ["cookie", "referer", "origin", "authorization"]) {
      expect(names).not.toContain(name);
    }
    const sent = JSON.stringify(visit).toLowerCase();
    for (const secret of [
      ana.memberId,
      "quillfeather",
      chatId,
      new URL(HQ).host,
      new URL(APP).host,
    ]) {
      expect(sent).not.toContain(secret.toLowerCase());
    }
  });

  it("Confirm one visit serves the sending and everyone who gets the message or opens the chat", async () => {
    const { a, b, c, chatId } = await ready();
    web.titled(PAGE, TITLE);
    await readLink(a, PAGE);
    const id = await sendLink(a, chatId, PAGE);
    for (const tab of [b, c]) {
      const live = await tab.next("message", (e) => e.item.id === id);
      expect(live.item).toMatchObject({ card: card(PAGE, TITLE) });
    }
    for (const tab of [a, b, c]) {
      expect(await cardIn(tab, chatId, id)).toEqual(card(PAGE, TITLE));
    }
    expect(web.visits).toHaveLength(1);
  });

  it("Confirm two members pasting the same address at the same moment make one visit", async () => {
    const { a, b } = await ready();
    web.at(PAGE, async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
      return html(`<title>${TITLE}</title>`);
    });
    const both = await Promise.all([readLink(a, PAGE), readLink(b, PAGE)]);
    expect(both).toEqual([card(PAGE, TITLE), card(PAGE, TITLE)]);
    expect(web.visitsTo(PAGE)).toBe(1);
  });
});

describe("A slow page", () => {
  /** Sends the command and waits longer than the usual answer takes. */
  async function slowly(tab: Tab, address: string) {
    const command = readCommandFor(address);
    tab.send(command);
    return () =>
      vi.waitFor(
        () => {
          const answer = tab.events.find(
            (e) => "requestId" in e && e.requestId === command.requestId,
          );
          if (!answer) throw new Error("The link isn't answered yet");
          return answer;
        },
        { timeout: 9_000, interval: 50 },
      );
  }

  it("Confirm one over 5 seconds gives no card, and others' messages arrive while it's being read", async () => {
    const { a, b, c, chatId } = await three();
    web.at(
      PAGE,
      (signal) =>
        new Promise((resolve, reject) => {
          const timer = setTimeout(
            () => resolve(html(`<title>${TITLE}</title>`)),
            6_500,
          );
          signal?.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(signal.reason);
          });
        }),
    );
    const answer = await slowly(a, PAGE);
    await vi.waitFor(() => expect(web.visits).toHaveLength(1));

    // No clock is moved here, so the page's 5 seconds pass as they would.
    const quick = sendCommand(chatId, "Still quick");
    expect(await b.ask(quick)).toMatchObject({ type: "sent" });
    await c.next("message", (e) => e.item.id === quick.messageId);
    await a.next("message", (e) => e.item.id === quick.messageId);
    expect(a.events.filter((e) => e.type === "link")).toEqual([]);

    expect(await answer()).toMatchObject({ type: "link", card: null });
  }, 20_000);

  it("Confirm a page whose words never stop coming gives no card after 5 seconds", async () => {
    const { a } = await three();
    let timer: ReturnType<typeof setInterval> | undefined;
    web.at(PAGE, (signal) => {
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          const bytes = new TextEncoder();
          controller.enqueue(bytes.encode("<html><head>"));
          timer = setInterval(() => controller.enqueue(bytes.encode(" ")), 200);
          signal?.addEventListener("abort", () => {
            clearInterval(timer ?? null);
            controller.error(signal.reason);
          });
        },
        cancel: () => clearInterval(timer ?? null),
      });
      return new Response(body, { headers: { "content-type": "text/html" } });
    });
    const answer = await slowly(a, PAGE);
    expect(await answer()).toMatchObject({ type: "link", card: null });
    clearInterval(timer ?? null);
  }, 20_000);
});

describe("A message's card", () => {
  it("Confirm sending never reads a page: without a reading, or without asking for the card, there's none", async () => {
    const { a, b, chatId } = await ready();
    web.titled(PAGE, TITLE);
    const unread = await sendLink(a, chatId, PAGE);
    expect(await cardIn(b, chatId, unread)).toBeNull();
    expect(web.visits).toEqual([]);

    await readLink(a, PAGE);
    for (const asked of [false, null]) {
      const id = await sendLink(a, chatId, PAGE, asked);
      expect(await cardIn(b, chatId, id), `card: ${asked}`).toBeNull();
    }
    expect(web.visits).toHaveLength(1);
  });

  it("Confirm it's the card of the first address in the words", async () => {
    const { a, b, chatId } = await ready();
    const first = web.titled("https://one.example.org/a", "First page");
    const second = web.titled("https://two.example.org/b", "Second page");
    const text = `See ${first} then ${second} soon`;
    await readLink(a, second);
    const early = await sendLink(a, chatId, text);
    expect(await cardIn(b, chatId, early)).toBeNull();

    await readLink(a, first);
    const id = await sendLink(a, chatId, text);
    expect(await shownIn(b, chatId, id)).toMatchObject({
      text,
      card: card(first, "First page"),
    });
  });

  it("Confirm only the member who had a page read can send its card, and only for 10 minutes", async () => {
    const { a, b, chatId } = await ready();
    web.titled(PAGE, TITLE);
    await readLink(a, PAGE);
    const theirs = await sendLink(b, chatId, PAGE);
    expect(
      await cardIn(a, chatId, theirs),
      "someone else's reading",
    ).toBeNull();

    clock(9 * MINUTE);
    const soon = await sendLink(a, chatId, PAGE);
    expect(await cardIn(b, chatId, soon)).toEqual(card(PAGE, TITLE));

    const other = web.titled("https://news.example.org/later", "Later");
    await readLink(a, other);
    clock(20 * MINUTE);
    const late = await sendLink(a, chatId, other);
    expect(await cardIn(b, chatId, late), "after 10 minutes").toBeNull();
    expect(web.visitsTo(other)).toBe(1);
  });

  it("Confirm a title, picture or card sent by a browser is never shown", async () => {
    const { a, b, chatId } = await ready();
    web.titled(PAGE, TITLE);
    const forged = {
      kind: "link",
      address: PAGE,
      site: "made-up-bank.example.org",
      title: "Forged title",
      video: false,
      picture: {
        width: 10,
        height: 10,
        address: "https://tracker.example.org/x.png",
        until: 1,
      },
    };
    const extras = { title: "Forged title", picture: forged.picture };
    const reading = { ...readCommandFor(PAGE), ...extras, card: forged };
    const answer = await a.ask(reading);
    expect(JSON.stringify(answer)).not.toContain("Forged");
    expect(JSON.stringify(answer)).not.toContain("tracker");

    for (const extra of [{ card: forged }, { card: true, ...extras }]) {
      tick();
      const command = {
        type: "send",
        requestId: uuid(),
        chatId,
        messageId: uuid(),
        text: `${PAGE} now`,
        ...extra,
      };
      await a.ask(command as never);
    }
    await settled(b);
    const all = JSON.stringify([b.events, a.events]);
    expect(all).not.toContain("Forged");
    expect(all).not.toContain("tracker.example.org");
  });

  it("Confirm its sender can remove the preview for everyone and bring it back, and nobody else can", async () => {
    const { a, b, c, chatId } = await ready();
    web.titled(PAGE, TITLE);
    await readLink(a, PAGE);
    const id = await sendLink(a, chatId, PAGE);
    await refused(b, removal(chatId, id), "not-allowed");
    expect(await cardIn(c, chatId, id)).toEqual(card(PAGE, TITLE));

    tick();
    await done(a, removal(chatId, id));
    await settled(b, c);
    for (const tab of [b, c]) {
      expect(latest(tab, id)).toMatchObject({ text: PAGE, card: null });
      expect(await cardIn(tab, chatId, id)).toBeNull();
    }

    tick();
    await refused(b, removal(chatId, id, false), "not-allowed");
    await done(a, removal(chatId, id, false));
    await settled(b, c);
    for (const tab of [b, c]) {
      expect(latest(tab, id).card).toEqual(card(PAGE, TITLE));
      expect(await cardIn(tab, chatId, id)).toEqual(card(PAGE, TITLE));
    }
    expect(web.visits).toHaveLength(1);
  });

  it("Confirm editing the address out takes the card away, and other edits keep it", async () => {
    const { a, b, chatId } = await ready();
    web.titled(PAGE, TITLE);
    await readLink(a, PAGE);
    const id = await sendLink(a, chatId, `Read ${PAGE}`);

    tick();
    await done(a, editTo(chatId, id, `Please read ${PAGE} tonight`));
    expect(await cardIn(b, chatId, id)).toEqual(card(PAGE, TITLE));

    tick();
    await done(a, editTo(chatId, id, "Never mind"));
    await settled(b);
    expect(latest(b, id)).toMatchObject({ text: "Never mind", card: null });
    expect(await cardIn(b, chatId, id)).toBeNull();
  });

  it("Confirm after 100 links read in a day the next is refused, and still sends as a plain link", async () => {
    const { a, b, chatId } = await ready();
    const at = (n: number) => `https://many.example.org/${n}`;
    for (let n = 1; n <= 101; n += 1) web.titled(at(n), `Page ${n}`);
    for (let n = 1; n <= 100; n += 1) {
      expect(await readLink(a, at(n)), at(n)).not.toBeNull();
    }
    const command = readCommandFor(at(101));
    expect(await a.ask(command)).toMatchObject({
      type: "refused",
      requestId: command.requestId,
      why: "links-day-limit",
    });
    expect(web.visitsTo(at(101))).toBe(0);

    const id = await sendLink(a, chatId, at(101));
    expect(await shownIn(b, chatId, id)).toMatchObject({
      text: at(101),
      card: null,
    });
  }, 30_000);
});

it("Confirm the service's log never holds a link's address or a page's title", async () => {
  const lines: string[] = [];
  for (const method of ["log", "info", "warn", "error", "debug", "trace"]) {
    vi.spyOn(console, method as "log").mockImplementation((...args) => {
      lines.push(
        args
          .map((one) =>
            one instanceof Error
              ? `${one.message} ${one.stack}`
              : JSON.stringify(one),
          )
          .join(" "),
      );
    });
  }
  await inObject(() => console.log("made-up-canary"));
  const { a, b, chatId } = await ready();
  const good = web.titled(
    "https://kumquat.example.org/secret-path",
    "Persimmon Plans",
  );
  const broken = web.at("https://kumquat.example.org/broken", () => {
    throw new Error("Could not reach https://kumquat.example.org/broken");
  });
  await readLink(a, good);
  await readLink(a, broken);
  await readLink(a, "http://kumquat.local/secret-path");
  const id = await sendLink(a, chatId, good);
  await done(a, removal(chatId, id));
  await settled(b);

  const all = lines.join("\n");
  expect(all).toContain("made-up-canary");
  expect(all).not.toMatch(/kumquat|secret-path|Persimmon/i);
});
