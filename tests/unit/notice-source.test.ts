import { expect, it } from "vitest";
import { whyNotGoogles } from "@/server/email/notice-source.ts";

const GOOGLES = "Mail Delivery Subsystem <mailer-daemon@googlemail.com>";
const PASSED =
  "mx.google.com;\r\n       dkim=pass header.i=@googlemail.com header.s=20230601 header.b=abc;\r\n       spf=pass (google.com: best guess record for domain of postmaster@mail-x.google.com designates 192.0.2.1 as permitted sender) smtp.helo=mail-x.google.com;\r\n       dmarc=pass (p=QUARANTINE sp=QUARANTINE dis=NONE) header.from=googlemail.com";

const why = (from: string | string[], checks: string | string[] = []) =>
  whyNotGoogles({
    headers: [
      ...[checks]
        .flat()
        .map((value) => ({ name: "Authentication-Results", value })),
      ...[from].flat().map((value) => ({ name: "From", value })),
    ],
  });

it("goes by Google's notices, with Gmail's check passed or none added", () => {
  expect(why(GOOGLES, PASSED)).toBeNull();
  expect(why(GOOGLES)).toBeNull();
  expect(why("MAILER-DAEMON@GoogleMail.com")).toBeNull();
  expect(
    why(
      "mailer-daemon@google.com",
      "mx.google.com; dkim=pass header.d=google.com",
    ),
  ).toBeNull();
});

it("reads the first letters of a signature with or without quotes, and no other quotes", () => {
  const signed = (rest: string) =>
    why(
      GOOGLES,
      `mx.google.com; dkim=pass header.i=@googlemail.com header.s=20230601 ${rest}; dmarc=pass header.from=googlemail.com`,
    );
  for (const b of ["Gf0Za9Qa", '"Gf0Z/9Qa"', '"+/abcd=="']) {
    expect(signed(`header.b=${b}`)).toBeNull();
  }
  for (const odd of [
    'header.b="Gf0Z 9Qa"',
    'header.b="Gf0Z;9Qa"',
    'header.b="Gf0Z/9Qa',
    'header.b="Gf0Z/9Qa"x',
    'header.b="Gf0Z\\/9Qa"',
    'header.s="Gf0Z/9Qa"',
    'xheader.b="Gf0Z/9Qa"',
    'header.b="Gf0Z/9Qa" (a "b")',
    'header.b="Gf0Z/9Qa" header.b="Gf0Z/9Qa"',
  ]) {
    expect(signed(odd)).toBe("check-unread");
  }
});

it("leaves out another system's, whatever was checked", () => {
  const from = "MAILER-DAEMON@school.example (Mail Delivery System)";
  expect(why(from)).toBe("other-system");
  expect(why(from, "mx.google.com; dkim=pass header.d=school.example")).toBe(
    "other-system",
  );
  expect(why("mailer-daemon@mail.google.com", PASSED)).toBe("other-system");
});

const G = "header.i=@googlemail.com";
it.each([
  ["nothing passed", "google-dkim", `dkim=fail ${G}`],
  ["nothing was checked", "google-dkim", "none"],
  ["another domain passed", "google-dkim", "dkim=pass header.i=@other.example"],
  [
    "a part of the domain passed",
    "google-dkim",
    "dkim=pass header.i=@a.googlemail.com",
  ],
  [
    "two domains are named",
    "google-dkim",
    `dkim=pass header.d=other.example ${G}`,
  ],
  ["only SPF passed", "google-dkim", "spf=pass smtp.helo=mail-x.google.com"],
  [
    "the pass is in a comment",
    "google-dkim",
    `dkim=fail (dkim=pass ${G}; dkim=pass) header.i=@other.example`,
  ],
  [
    "Google's own rule says no",
    "dmarc",
    `dkim=pass ${G}; dmarc=fail header.from=googlemail.com`,
  ],
  [
    "that rule was another domain's",
    "dmarc",
    `dkim=pass ${G}; dmarc=pass header.from=other.example`,
  ],
  [
    "a property repeats",
    "check-unread",
    `dkim=pass header.i=@other.example ${G}`,
  ],
  [
    "a word touches a bracket",
    "check-unread",
    `spf=fail (domain of a)dkim=pass ${G}`,
  ],
  ["a bracket touches a word", "check-unread", `dkim=pass(ok) ${G}`],
  ["a comment doesn't close", "check-unread", `(dkim=pass; dkim=pass ${G}`],
  [
    "it holds quotes",
    "check-unread",
    `spf=fail smtp.mailfrom="a; dkim=pass ${G} "@other.example`,
  ],
])("leaves out one from Google's address when %s", (_, code, check) => {
  expect(why(GOOGLES, `mx.google.com; ${check}`)).toBe(code);
});

it("goes by the topmost check, when it's Gmail's and the only one with that name", () => {
  const others = "mx.other.example; dkim=pass header.i=@other.example";
  expect(why(GOOGLES, [PASSED, others])).toBeNull();
  expect(why(GOOGLES, [others, PASSED])).toBe("check-unread");
  expect(why(GOOGLES, others)).toBe("check-unread");
  expect(why(GOOGLES, "")).toBe("check-unread");
  const failed = `MX.Google.com; dkim=fail ${G}`;
  expect(why(GOOGLES, [failed, PASSED])).toBe("two-checks");
  expect(why(GOOGLES, [PASSED, failed])).toBe("two-checks");
  expect(why(GOOGLES, [PASSED, PASSED])).toBe("two-checks");
});

it.each([
  ["a person's address", "Mailer-Daemon <pat@googlemail.com>"],
  [
    "an address in the name",
    '"mailer-daemon@googlemail.com" <pat@googlemail.com>',
  ],
  ["two addresses", "mailer-daemon@googlemail.com, pat@other.example"],
  ["two senders", [GOOGLES, "pat@other.example"]],
  ["no address", "Mail Delivery Subsystem"],
  ["no sender", []],
])("leaves out one with %s", (_, from) => {
  expect(why(from, PASSED)).toBe("sender");
  expect(why(from)).toBe("sender");
});
