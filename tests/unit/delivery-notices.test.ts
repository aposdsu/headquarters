import { expect, it } from "vitest";
import {
  readNotice,
  returnedMessageId,
  type Part,
} from "@/server/email/notices.ts";

// Delivery failure notices, in the shapes the standard gives (RFC 3464's own
// examples) with made-up people. What Gmail's own notices look like as a whole
// isn't documented; the ones here that stand for them say so.

const data = (text: string) => ({
  data: Buffer.from(text).toString("base64url"),
});

/** A notice as Gmail's API takes it apart: the text for people, the report, the email itself. */
const notice = (
  report: string,
  { text = "Your email didn't arrive.", headers = {} } = {},
): Part => ({
  mimeType: "multipart/report",
  headers: Object.entries({
    From: "Mail Delivery Subsystem <mailer-daemon@example.net>",
    Subject: "Returned mail: User unknown",
    ...headers,
  }).map(([name, value]) => ({ name, value })),
  parts: [
    { mimeType: "text/plain", body: data(text) },
    ...(report
      ? [{ mimeType: "message/delivery-status", body: data(report) }]
      : []),
    {
      mimeType: "message/rfc822",
      // What was sent can say anything, so it doesn't count.
      parts: [
        {
          mimeType: "text/plain",
          body: data(
            "Final-Recipient: rfc822; quoted@example.org\nAction: failed\nStatus: 5.1.1\n",
          ),
        },
      ],
    },
  ],
});

const about = (address: string, action: string, status: string, more = "") =>
  `Original-Recipient: rfc822;${address}\nFinal-Recipient: rfc822;${address}\nAction: ${action}\nStatus: ${status}\n${more}`;
const REPORTING = "Reporting-MTA: dns; mail.example.net\n\n";
const bad = (n: Part) => readNotice(n).badAddresses;

it.each([
  ["5.1.0", false], // something about the address, but not what
  ["5.1.1", true], // no such mailbox
  ["5.1.2", true], // no such domain
  ["5.1.3", true],
  ["5.1.6", true], // moved, with no new address
  ["5.1.10", true], // a domain that takes no email
  ["5.1.4", false], // more than one person's
  ["5.1.5", false],
  ["5.1.9", false],
  ["5.1.7", false], // the sender's own address
  ["5.1.8", false],
  ["5.2.1", false], // turned off, for now
  ["5.2.2", false], // full
  ["4.2.2", false],
  ["5.2.3", false], // too big
  ["5.4.1", false],
  ["4.4.7", false], // tried for too long
  ["5.7.1", false], // blocked, as spam is
  ["4.7.0", false],
  ["4.1.1", false], // for now, whatever it's about
  ["5.0.0", false], // no reason given
  ["4.0.0", false],
])("a status of %s says the address is no good: %s", (status, isBad) => {
  const read = readNotice(
    notice(REPORTING + about("pat@example.org", "failed", status)),
  );
  expect(read.badAddresses).toEqual(isBad ? ["pat@example.org"] : []);
  // Any other failure is counted by its code.
  expect(read.otherReasons).toEqual(isBad ? [] : [status]);
  expect(read.understood).toBe(true);
});

it("reads the standard's simple notice, a server that didn't answer for days, as nobody's bad address", () => {
  const n = notice(
    REPORTING +
      about(
        "lou@slow.example.org",
        "failed",
        "4.0.0",
        "Diagnostic-Code: smtp; 426 connection timed out\nLast-Attempt-Date: Thu, 7 Jul 1994 17:15:49 -0400\n",
      ),
  );
  expect(bad(n)).toEqual([]);
});

it("goes by the other server's answer only when the code gives no reason, and the failure is for good", () => {
  const failed = (status: string, answer: string) =>
    bad(
      notice(
        REPORTING +
          about(
            "pat@example.org",
            "failed",
            status,
            `Diagnostic-Code: smtp; ${answer}\n`,
          ),
      ),
    );
  expect(failed("5.0.0", "550 5.1.1 no such user")).toEqual([
    "pat@example.org",
  ]);
  expect(failed("5.0.0", "552 5.2.2 full")).toEqual([]);
  expect(failed("4.0.0", "450 5.1.1 try later")).toEqual([]);
  expect(failed("4.0.0", "550 5.1.1 no such user")).toEqual([]);
  expect(failed("5.2.2", "550 5.1.1 no such user")).toEqual([]);
});

it("judges each person of the standard's notice about several by their own fields", () => {
  const n = notice(
    [
      REPORTING.trimEnd(),
      about(
        "Ari@one.example.org",
        "failed",
        "5.0.0 (permanent failure)",
        // The answer runs over two lines, as in the standard's example.
        "Diagnostic-Code: smtp;  550 5.1.1 'ari@one.example.org' is not a\n registered gateway user\nRemote-MTA: dns; one.example.org\n",
      ),
      about(
        "john@two.example.org",
        "delayed",
        "4.0.0 (two.example.org: host name lookup failure)",
      ),
      about(
        "wen@three.example.org",
        "failed",
        "5.1.1",
        "Diagnostic-Code: smtp; 550 user unknown\nRemote-MTA: dns; three.example.org\n",
      ),
    ].join("\n"),
    // As Gmail is believed to add it, naming everyone.
    {
      headers: {
        "X-Failed-Recipients":
          "ari@one.example.org, john@two.example.org, wen@three.example.org",
      },
    },
  );
  expect(bad(n)).toEqual(["ari@one.example.org", "wen@three.example.org"]);
});

it("never takes someone it's still trying for a bad address, whatever the code", () => {
  expect(
    bad(notice(REPORTING + about("pat@example.org", "delayed", "5.1.1"))),
  ).toEqual([]);
});

it("ignores the standard's notice about an address that isn't an email address", () => {
  const n = notice(
    "Reporting-MTA: mailbus; SYS30\n\nFinal-Recipient: unknown; nair_s\nStatus: 5.1.1\nAction: failed\n",
  );
  expect(bad(n)).toEqual([]);
});

it("reads a report whose fields come as parts of their own, and lines that end as email's do", () => {
  const fields = (address: string, action: string, status: string) => ({
    mimeType: "text/plain",
    headers: [
      { name: "Final-Recipient", value: `rfc822; ${address}` },
      { name: "Action", value: action },
      { name: "Status", value: status },
    ],
  });
  expect(
    bad({
      mimeType: "message/delivery-status",
      parts: [
        fields("pat@example.org", "failed", "5.1.1"),
        fields("sam@example.org", "delayed", "4.4.1"),
      ],
    }),
  ).toEqual(["pat@example.org"]);
  const crlf = (
    REPORTING +
    about("pat@example.org", "delayed", "4.4.1") +
    "\n" +
    about("sam@example.org", "failed", "5.1.1")
  ).replaceAll("\n", "\r\n");
  expect(bad(notice(crlf))).toEqual(["sam@example.org"]);
});

// Other mail systems' notices, and Gmail's as they're believed to read.
it("without a report, goes by the other server's answer when the notice names one person", () => {
  const says = (answer: string, to = "Pat@example.org") =>
    notice("", {
      text: `Address not found\n\nThe response was:\n\n${answer}\n`,
      headers: { "X-Failed-Recipients": to },
    });
  expect(bad(says("550 5.1.1 The email account does not exist."))).toEqual([
    "pat@example.org",
  ]);
  expect(bad(says("550-5.1.1 No such user\n550 5.1.1 Goodbye"))).toEqual([
    "pat@example.org",
  ]);
  expect(bad(says("552 5.2.2 The inbox is full."))).toEqual([]);
  expect(bad(says("550 5.7.1 Blocked as spam."))).toEqual([]);
  expect(
    bad(says("550 5.1.1 Unknown", "pat@example.org, sam@example.org")),
  ).toEqual([]);
  expect(
    bad(
      notice("", {
        text: "It wasn't delivered to <pat@example.org>.\n550 5.1.1 Unknown",
      }),
    ),
  ).toEqual(["pat@example.org"]);
});

it("says when its words quote a reason, but not about whom", () => {
  const n = notice("", {
    text: "550 5.1.1 Unknown",
    headers: { "X-Failed-Recipients": "pat@example.org, sam@example.org" },
  });
  expect(readNotice(n)).toMatchObject({ badAddresses: [], understood: false });
});

it("says when it can't read a reason, such as our own sending limit's notice", () => {
  const n = notice("", {
    text: "You have reached a limit for sending mail. Your message was not sent.",
    headers: { "X-Failed-Recipients": "pat@example.org" },
  });
  expect(readNotice(n)).toEqual({
    badAddresses: [],
    otherReasons: [],
    understood: false,
    notDelivered: [],
  });
});

it("says who a notice of only words gave up on, unless it names more than one", () => {
  const limit = (who: string) =>
    readNotice(
      notice("", {
        text: "You have reached a limit for sending mail. Your message was not sent.",
        headers: {
          Subject: "Delivery Status Notification (Failure)",
          "X-Failed-Recipients": who,
        },
      }),
    ).notDelivered;
  expect(limit("Pat@example.org")).toEqual(["pat@example.org"]);
  expect(limit("pat@example.org, sam@example.org")).toEqual([]);
});

it("never takes a report inside the returned email for the notice's own", () => {
  const inside: Part = {
    mimeType: "message/delivery-status",
    body: data(about("sam@example.org", "failed", "5.1.1")),
  };
  const n: Part = {
    mimeType: "multipart/report",
    parts: [
      { mimeType: "text/plain", body: data("It didn't arrive.") },
      {
        mimeType: "MESSAGE/RFC822",
        parts: [{ mimeType: "multipart/report", parts: [inside] }],
      },
    ],
  };
  expect(readNotice(n)).toEqual({
    badAddresses: [],
    otherReasons: [],
    understood: false,
    notDelivered: [],
  });
});

it("reads the start of a huge report, and nobody past the first fifty people", () => {
  const letters = "a".repeat(5_000_000);
  for (const field of [
    letters,
    "a@".repeat(2_000_000),
    ".".repeat(5_000_000),
    "a.b-c ".repeat(800_000),
    " ".repeat(5_000_000),
  ]) {
    const report = `${REPORTING}${about("pat@example.org", "failed", "5.1.1")}\nFinal-Recipient: rfc822; ${field}\nAction: failed\nStatus: 5.1.1\n`;
    expect(bad(notice(report))).toContain("pat@example.org");
    readNotice(
      notice("", {
        text: `delivered to ${field}`,
        headers: { "X-Failed-Recipients": field },
      }),
    );
  }
  const crowd = Array.from({ length: 500 }, (_, i) =>
    about(`p${i}@example.org`, "failed", "5.1.1"),
  ).join("\n");
  expect(bad(notice(REPORTING + crowd))).toHaveLength(50);
});

it("stops at a fixed depth and number of parts", () => {
  const good = {
    mimeType: "message/delivery-status",
    body: data(about("pat@example.org", "failed", "5.1.1")),
  };
  let deep: Part = {
    mimeType: "message/delivery-status",
    body: data(about("sam@example.org", "failed", "5.1.1")),
  };
  for (let i = 0; i < 5_000; i++) {
    deep = { mimeType: "multipart/mixed", parts: [deep] };
  }
  expect(bad({ mimeType: "multipart/report", parts: [good, deep] })).toEqual([
    "pat@example.org",
  ]);
  const wide = Array.from({ length: 100_000 }, () => ({
    mimeType: "text/plain",
    body: data("x"),
  }));
  expect(bad({ mimeType: "multipart/report", parts: [good, ...wide] })).toEqual(
    ["pat@example.org"],
  );
});

it("finds the Message-ID of the email a notice returns, and no other", () => {
  const ID = "<0a1b-2c3d+e=f@app.example.org>";
  const idIn = (returned: Part, headers: Part["headers"] = []) =>
    returnedMessageId({
      mimeType: "multipart/report",
      headers,
      parts: [{ mimeType: "text/plain", body: data("Sorry") }, returned],
    });
  const attached = (value: string): Part => ({
    mimeType: "message/rfc822",
    parts: [
      { mimeType: "text/plain", headers: [{ name: "Message-Id", value }] },
    ],
  });
  const headersOnly = (text: string): Part => ({
    mimeType: "text/rfc822-headers",
    body: data(text),
  });
  const found = "0a1b-2c3d+e=f@app.example.org";
  expect(idIn(attached(ID))).toBe(found);
  expect(idIn(headersOnly(`Subject: Hi\r\nMessage-ID:\r\n ${ID}\r\n`))).toBe(
    found,
  );
  // The notice's own, and one in the words of the email.
  const own = [{ name: "Message-ID", value: ID }];
  expect(idIn({ mimeType: "text/plain" }, own)).toBeNull();
  expect(idIn(attached(""), own)).toBeNull();
  expect(idIn(headersOnly(`Subject: Hi\r\n\r\nMessage-ID: ${ID}`))).toBeNull();
  // Not the shape of one, so it isn't searched for.
  for (const odd of ["<a@b.example OR in:inbox>", "a@b.example", "<ab>"]) {
    expect(idIn(attached(odd))).toBeNull();
  }
});
