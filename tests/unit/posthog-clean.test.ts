import type { CaptureResult } from "posthog-js";
import { expect, it } from "vitest";
import {
  cleanAddress,
  cleanEvent,
  cleaning,
  cleanMessage,
  cleanPath,
  cleanText,
  maskAttribute,
} from "@/lib/posthog-clean.ts";

// Nothing sent to PostHog holds what a member typed, who anyone is, or a
// private link. Each test looks at the whole of what would be sent.

const HQ = "https://hq.example.org";
const ID = "5d1c0a52-3c1f-4b57-9c52-4d0b2a1f7a10";
const TOKEN = "sEcReT-tOkEn_123";

it.each([
  ["/", "/"],
  ["/events", "/events"],
  ["/events/", "/events"],
  [`/members/${ID}/edit`, "/members/[id]/edit"],
  [`/messages/${ID}`, "/messages/[chat]"],
  // A page of its own comes before one with an id in its place.
  ["/members/manage", "/members/manage"],
  ["/blog/new", "/blog/new"],
  [`/invite/${TOKEN}`, "/invite/[token]"],
  [`/confirm-email/${TOKEN}`, "/confirm-email/[token]"],
  [`/unsubscribe/${TOKEN}`, "/unsubscribe/[token]"],
  ["/check-in/ABC123/photo", "/check-in/[code]/photo"],
  ["/files/jordan-lees-taxes", "/files/[folder]"],
  ["/api/auth/reset/anything", "/api/auth/[...all]"],
  ["/jordan-lee", "/[other]"],
  [`/members/${ID}/edit/jordan`, "/[other]"],
  ["/_next/static/chunks/12ab.js", "/_next/static/chunks/12ab.js"],
])("sends the path %s as %s", (path, sent) => {
  expect(cleanPath(path)).toBe(sent);
});

it.each([
  ["/members?q=Jordan+Lee", `${HQ}/members`],
  ["/search?q=late%20dues&tab=people", `${HQ}/search?tab=people`],
  // Something typed where a tab's name goes.
  ["/search?tab=Jordan%20Lee&view=555-0100", `${HQ}/search`],
  [`${HQ}/reset-password?token=${TOKEN}#${TOKEN}`, `${HQ}/reset-password`],
  ["https://www.google.com/search?q=jordan", "https://www.google.com"],
  ["mailto:jordan@example.org", "mailto:"],
  ["tel:+16195550100", "tel:"],
  [`blob:${HQ}/${ID}`, "blob:"],
  ["http://[", "[address]"],
])("sends the address %s as %s", (address, sent) => {
  expect(cleanAddress(address, HQ)).toBe(sent);
});

it.each([
  [
    `Failed to load ${HQ}/members?q=Jordan (500)`,
    `Failed to load ${HQ}/members (500)`,
  ],
  ["GET '/members?q=Jordan' failed", "GET '/members' failed"],
  [`No member ${ID}`, "No member [id]"],
  ["jordan.lee@example.org was refused", "[email] was refused"],
  ["Failed query: select 1\nparams: Jordan,Lee", "Failed query: select 1"],
  ["x is not a function", "x is not a function"],
  ["Use and/or, 1/2", "Use and/or, 1/2"],
  [
    "No file at /files/Jordan+Lee,+Taxes today",
    "No file at /files/[folder] today",
  ],
  [
    "No answer from //jordan.example/lee+1",
    "No answer from https://jordan.example",
  ],
])("sends the message %j as %j", (message, sent) => {
  expect(cleanText(message, HQ)).toBe(sent);
});

it.each([
  [
    `Unexpected token 'J', "Jordan Lee" is not valid JSON`,
    "Unexpected token [text] is not valid JSON",
  ],
  [
    `Unexpected token 'J', ..."{"name":Jordan L"... is not valid JSON`,
    "Unexpected token [text]... is not valid JSON",
  ],
  [
    `JSON Parse error: Unexpected identifier "Jordan"`,
    "JSON Parse error: Unexpected identifier [text]",
  ],
  [`No member called "Jordan Lee"`, "No member called [text]"],
  ["No member called 'jordan'", "No member called [text]"],
  [`Bad JSON: "Jordan Lee`, "Bad JSON: [text]"],
  [`Bad JSON: "Jordan" Lee`, "Bad JSON: [text]"],
  [`JSON: Unexpected token 'J', "Jordan Lee`, "JSON: Unexpected token [text]"],
  [`Bad JSON: "${"Jordan ".repeat(700)}"`, "Bad JSON: [text]"],
  [
    `Expected ',' or '}' after property value in JSON at position 12 (line 1 column 13)`,
    "Expected [text] after property value in JSON at position 12 (line 1 column 13)",
  ],
  ["No member called “Jordan”", "No member called [text]"],
  ["Can't find 'Jordan's list' here", "Can't find [text] here"],
  [`Cut short: "Jordan Le`, "Cut short: [text]"],
  [
    "Call 619-555-0100 or +1 (619) 555-0100 or 555-0100",
    "Call [phone] or [phone] or [phone]",
  ],
  ["No answer for jordan%40example.org", "No answer for [email]"],
  // The code's own words, which say what to fix.
  [
    "Cannot read properties of undefined (reading 'map')",
    "Cannot read properties of undefined (reading 'map')",
  ],
  [
    "undefined is not an object (evaluating 'member.name')",
    "undefined is not an object (evaluating 'member.name')",
  ],
  [
    "Failed to execute 'removeChild' on 'Node': not a child",
    "Failed to execute 'removeChild' on 'Node': not a child",
  ],
  ["Nothing carries out 'fetchedAt'", "Nothing carries out 'fetchedAt'"],
  ["GET '/members?q=Jordan' answered 500", "GET '/members' answered 500"],
])("sends the error message %j as %j", (message, sent) => {
  expect(cleanMessage(message, HQ)).toBe(sent);
});

it("shortens a very long text, which would hold the page up, and never sends half an email", () => {
  expect(cleanMessage("a".repeat(65_000), HQ)).toBe("…");
  expect(cleanMessage(`x ${"a.".repeat(32_000)}`, HQ)).toBe("x …");

  const cut = cleanText(`${"a ".repeat(1_995)}jordan@example.org`, HQ);
  expect(cut.length).toBeLessThan(4_001);
  expect(cut).not.toContain("jordan");
});

it("keeps every element of a long tap", () => {
  const element = `div.${"flex.".repeat(200)}items-center:nth-child="1"`;
  const chain = Array(10).fill(element).join(";");
  const { properties } = cleanEvent(
    {
      uuid: "u",
      event: "$autocapture",
      properties: { $elements_chain: chain },
    } as CaptureResult,
    HQ,
  );
  expect(properties.$elements_chain).toBe(chain);
});

/** What each kind of event holds, with a secret everywhere one can be. */
const PAGE = `${HQ}/members/${ID}?q=jordan-typed#${TOKEN}`;
const everywhere = {
  $current_url: PAGE,
  $pathname: `/members/${ID}`,
  $host: "hq.example.org",
  $referrer: `${HQ}/search?q=jordan-typed`,
  $referring_domain: "hq.example.org",
  $prev_pageview_pathname: `/invite/${TOKEN}`,
  $session_entry_url: PAGE,
  $session_entry_pathname: `/members/${ID}`,
  $session_entry_referrer: "https://www.google.com/search?q=jordan-typed",
  $session_entry_utm_source: "jordan-typed",
  $session_entry_gclid: "jordan-typed",
  $search_engine: "google",
  ph_keyword: "jordan-typed",
  utm_term: "jordan-typed",
  title: "jordan-typed",
};

const sent = (event: string, properties: object, more: object = {}) =>
  cleanEvent(
    {
      uuid: "u",
      event,
      properties: { ...everywhere, ...properties },
      ...more,
    } as CaptureResult,
    HQ,
  );

const expectNothingPrivate = (event: CaptureResult) => {
  const all = JSON.stringify(event).toLowerCase();
  for (const secret of ["jordan", ID, TOKEN.toLowerCase(), "555"])
    expect(all).not.toContain(secret);
};

it("cleans a page view, and still says which page it was", () => {
  const event = sent(
    "$pageview",
    {},
    { $set_once: { $initial_current_url: PAGE, $initial_utm_term: "jordan" } },
  );
  expectNothingPrivate(event);
  expect(event.properties).toMatchObject({
    $current_url: `${HQ}/members/[id]`,
    $pathname: "/members/[id]",
    $referrer: `${HQ}/search`,
    $prev_pageview_pathname: "/invite/[token]",
    $session_entry_referrer: "https://www.google.com",
  });
  expect(event.properties).not.toHaveProperty("title");
});

it("cleans a tap's links", () => {
  const event = sent("$autocapture", {
    $external_click_url: "https://jordan.example/555",
    $elements: [
      { tag_name: "a", attr__href: `/members/${ID}?q=jordan-typed` },
      { tag_name: "a", attr__href: "mailto:jordan@example.org" },
    ],
    $elements_chain: `a.w-1/2:attr__href="/members/${ID}"nth-child="1"`,
  });
  // Another site's name stays, so this one is checked on its own.
  expect(event.properties.$external_click_url).toBe("https://jordan.example");
  delete event.properties.$external_click_url;
  expectNothingPrivate(event);
  expect(event.properties.$elements[0].attr__href).toBe("/members/[id]");
  expect(event.properties.$elements_chain).toContain("a.w-1/2");
});

it("cleans an error's message and where it happened", () => {
  const event = sent("$exception", {
    $exception_list: [
      {
        type: "Error",
        value: `No answer from ${PAGE} for jordan@example.org\nparams: jordan`,
        stacktrace: {
          frames: [
            { filename: `${HQ}/_next/static/chunks/12ab.js`, lineno: 3 },
            // A script in the page itself is named by the page's address.
            { filename: PAGE, lineno: 1 },
          ],
        },
      },
    ],
  });
  expectNothingPrivate(event);
  const [error] = event.properties.$exception_list;
  expect(error.value).toBe(`No answer from ${HQ}/members/[id] for [email]`);
  expect(error.stacktrace.frames[0]).toEqual({
    filename: `${HQ}/_next/static/chunks/12ab.js`,
    lineno: 3,
  });
});

it("cleans a heat map's addresses, and joins the ones of one page", () => {
  const event = sent("$$heatmap", {
    $heatmap_data: {
      [`${HQ}/members/${ID}?q=jordan`]: [{ x: 1 }],
      [`${HQ}/members/another`]: [{ x: 2 }],
    },
  });
  expectNothingPrivate(event);
  expect(event.properties.$heatmap_data).toEqual({
    [`${HQ}/members/[id]`]: [{ x: 1 }, { x: 2 }],
  });
});

it("leaves the visit's random ids, the time and the recording alone", () => {
  const at = new Date();
  const event = sent(
    "$snapshot",
    { $session_id: ID, $snapshot_data: [{ data: "/packed?x" }] },
    { timestamp: at },
  );
  expect(event.properties.$session_id).toBe(ID);
  expect(event.properties.$snapshot_data).toEqual([{ data: "/packed?x" }]);
  expect(event.timestamp).toBe(at);
});

it("keeps only how things look in a recording's attributes", () => {
  for (const [name, value] of [
    ["class", "flex w-1/2"],
    ["viewBox", "0 0 24 24"],
    ["_cssText", ".a{color:red}"],
    ["rr_width", "120px"],
    ["aria-expanded", "true"],
    ["data-state", "open"],
    ["href", "/_next/static/css/a.css"],
    ["style", "width: 40%"],
  ] as const)
    expect(maskAttribute(name, value), name).toBe(value);
  for (const [name, value] of [
    ["aria-label", "More for Jordan Lee"],
    ["alt", "Jordan Lee"],
    ["title", "Jordan Lee"],
    ["placeholder", "Jordan"],
    ["value", "Jordan"],
    ["href", `/members/${ID}`],
    ["href", "mailto:jordan@example.org"],
    ["src", `https://files.example/photo?signature=${TOKEN}`],
    ["id", `member-${ID}`],
    ["data-name", "Jordan Lee"],
    ["content", "Jordan Lee"],
  ] as const)
    expect(maskAttribute(name, value), name).toBe("");
  expect(
    maskAttribute("style", `background: url("https://files.example/${TOKEN}")`),
  ).toBe("background: none");
});

it("gives the recorder and every event these rules", () => {
  const options = cleaning(
    { session_recording: { maskAllInputs: true } },
    { origin: HQ, sends: (event) => event === "$exception" },
  );
  const before = options.before_send as (
    e: CaptureResult | null,
  ) => CaptureResult | null;
  const event = (name: string) =>
    ({
      uuid: "u",
      event: name,
      properties: { ...everywhere },
    }) as CaptureResult;
  expect(before(event("$pageview"))).toBeNull();
  expectNothingPrivate(before(event("$exception"))!);
  // Neither goes through that hook.
  for (const kind of [options.logs, options.metrics])
    expect((kind?.beforeSend as () => unknown)()).toBeNull();
  const { session_recording: recording } = options;
  expect(recording?.maskAllInputs).toBe(true);
  const request = { name: PAGE } as Parameters<
    NonNullable<NonNullable<typeof recording>["maskCapturedNetworkRequestFn"]>
  >[0];
  expect(recording?.maskCapturedNetworkRequestFn?.(request)?.name).toBe(
    `${HQ}/members/[id]`,
  );
});

/** What leaves of an event, as the browser sends it. */
const leaves = (event: string, properties: object, hidesMessages = false) =>
  (
    cleaning(
      {},
      { origin: HQ, sends: () => true, hidesMessages: () => hidesMessages },
    ).before_send as (event: CaptureResult) => CaptureResult | null
  )({
    uuid: ID,
    event,
    properties: { token: "phc", distinct_id: ID, ...properties },
    $set_once: { $initial_current_url: PAGE },
  } as CaptureResult);

it("sends an event about Messages with its own values and nothing the library adds", () => {
  const event = leaves("messages not sent", {
    reason: "too-fast",
    note: "Jordan Lee",
    $current_url: PAGE,
    $session_id: ID,
  })!;
  const { distinct_id, ...properties } = event.properties;
  expect(properties).toEqual({
    reason: "too-fast",
    token: "phc",
    $process_person_profile: false,
    $geoip_disable: true,
  });
  expect(distinct_id).not.toBe(ID);
  expect(Object.keys(event).sort()).toEqual(["event", "properties", "uuid"]);
});

it.each([
  ["messages not sent", { reason: "Jordan Lee" }],
  ["messages not sent", {}],
  [
    "messages visit",
    {
      opened_chat: true,
      started_writing: true,
      sent: true,
      features: ["search", "jordan"],
      chat_sizes: [],
    },
  ],
  ["jordan", {}],
])("drops %s with %j, which isn't on the list", (event, properties) => {
  expect(leaves(event, properties)).toBeNull();
});

it("sends an error after Messages was opened without its message or anything that looks like it", () => {
  const event = leaves(
    "$exception",
    {
      $exception_list: [
        {
          type: "Jordan",
          value: "Jordan Lee wrote hello",
          stacktrace: {
            type: "raw",
            frames: [
              { filename: `${HQ}/_next/static/chunks/12ab.js`, lineno: 3 },
              { filename: "jordan", function: "Jordan Lee", lineno: 1 },
            ],
          },
        },
      ],
      $exception_steps: [{ message: "Jordan Lee" }],
      $exception_values: ["Jordan Lee wrote hello"],
    },
    true,
  )!;
  expect(event.properties).toMatchObject({
    $exception_list: [
      {
        type: "Error",
        value: "",
        stacktrace: {
          frames: [
            { filename: `${HQ}/_next/static/chunks/12ab.js`, lineno: 3 },
          ],
        },
      },
    ],
  });
  expect(JSON.stringify(event)).not.toMatch(/jordan|hello/i);
});

it("leaves out the site of a link that was tapped after Messages was opened", () => {
  const event = leaves(
    "$autocapture",
    { $external_click_url: "https://jordan.example/555" },
    true,
  )!;
  expect(event.properties).not.toHaveProperty("$external_click_url");
});
