import { runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { tagsOf } from "../../src/link-page.ts";
import { mayVisit } from "../../src/link-reader.ts";

const asked: [string, Headers][] = [];
let answers: Record<string, () => Response>;

beforeEach(() => {
  asked.length = 0;
  answers = {};
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    asked.push([String(input), new Headers(init?.headers)]);
    const answer = answers[String(input)];
    if (!answer) throw new Error("Nothing there");
    return answer();
  });
});
afterEach(() => vi.restoreAllMocks());

const page = (html: string | Uint8Array<ArrayBuffer>, type = "text/html") =>
  new Response(html, { headers: { "content-type": type } });

const OWN = ["https://hq.made-up.org", "https://app-messages.acct.workers.dev"];

it("keeps to addresses outside, the account's other Workers left out too", () => {
  for (const address of [
    "https://app-messages.acct.workers.dev/v1/status",
    "https://app-messages-dev.acct.workers.dev",
    "https://1234-app-messages.ACCT.workers.dev.",
    "https://hq.made-up.org/events",
  ])
    expect(mayVisit(address, OWN), address).toBeNull();
  for (const address of [
    "https://someone.other-acct.workers.dev/",
    "https://made-up.org/",
  ])
    expect(mayVisit(address, OWN)?.href).toBe(address);
});

it("visits nothing but the made-up web when it's given one", () =>
  runInDurableObject(
    env.LINK_READER.getByName("made-up-web"),
    async (reader) => {
      Object.assign(reader, {
        env: { ...env, LINK_TEST_ADDRESS: "127.0.0.1:3107" },
      });
      expect(await reader.read("https://news.example.org/a", OWN)).toBeNull();
      expect(asked).toEqual([]);
      answers["http://127.0.0.1:3107/a?b=c"] = () => page("<title>A</title>");
      expect(await reader.read("https://news.test/a?b=c", OWN)).toMatchObject({
        site: "news.test",
        title: "A",
      });
      expect(asked[0]![1].get("x-test-host")).toBe("news.test");
    },
  ));

it("gives a plain link for a site that isn't there, without a log line", async () => {
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const reader = env.LINK_READER.getByName("nowhere");
  expect(await reader.read("https://nowhere.example.org/", OWN)).toBeNull();
  expect(errors).not.toHaveBeenCalled();
});

it("reads a page again once the reading before it is over", async () => {
  const address = "https://news.example.org/again";
  let title = "First";
  answers[address] = () => page(`<title>${title}</title>`);
  const reader = env.LINK_READER.getByName("again");
  expect(await reader.read(address, OWN)).toMatchObject({ title: "First" });
  title = "Second";
  expect(await reader.read(address, OWN)).toMatchObject({ title: "Second" });
});

it("finds the head's tags as they're written, and stops there", async () => {
  expect(
    await tagsOf(
      page(
        `<html><head><title>Tom &amp;amp; Jerry</title><title>No</title>
         <META PROPERTY="og:title" content="A &amp;lt;b&amp;gt;"></head>
         <body><meta name="late" content="no"><title>No</title></body></html>`,
      ),
    ),
  ).toEqual({
    title: "Tom &amp;amp; Jerry",
    meta: { "og:title": "A &amp;lt;b&amp;gt;" },
  });
  // Without a head of its own, the body is where it ends.
  expect(
    await tagsOf(page("<title>Yes</title><body><meta name=a content=b>")),
  ).toEqual({ title: "Yes", meta: {} });
});

it("reads a page in the letters it's written in, whoever says so", async () => {
  const words = new TextEncoder();
  const bytes = new Uint8Array([
    ...words.encode("<meta charset='windows-1252'><title>Caf"),
    0xe9,
    ...words.encode("</title>"),
  ]);
  expect((await tagsOf(page(bytes)))?.title).toBe("Café");
  expect(
    (await tagsOf(page(bytes, "text/html; charset=ISO-8859-1")))?.title,
  ).toBe("Café");
  expect(
    (await tagsOf(page("<title>Fine</title>", "text/html; charset=made-up")))
      ?.title,
  ).toBe("Fine");
});

it("is given nothing by what isn't a page", async () => {
  expect(await tagsOf(page("<title>No</title>", "text/plain"))).toBeNull();
});
