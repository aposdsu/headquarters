// The shared reader for what the fake Gmail was given must decode UTF-8 whole:
// a name such as "José" arrives as two =XX bytes and has to come out as one
// character, in the subject and in every part.
import { describe, expect, it } from "vitest";
import { readMessage } from "../support/mail-reading.ts";

const asRequest = (mime: string) =>
  JSON.stringify({ raw: Buffer.from(mime, "utf8").toString("base64url") });

const mime = [
  "From: HQ <hq@example.test>",
  "To: Jose <jose@example.test>",
  "Subject: =?utf-8?q?Hello_Jos=C3=A9?=",
  "MIME-Version: 1.0",
  'Content-Type: multipart/alternative; boundary="b1"',
  "",
  "--b1",
  'Content-Type: text/plain; charset="utf-8"',
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "Dear Jos=C3=A9, the meeting is a long line that the sender split in the mid=",
  "dle of a word, and ends with an en dash =E2=80=93 done.",
  "--b1",
  'Content-Type: text/html; charset="utf-8"',
  "Content-Transfer-Encoding: quoted-printable",
  "",
  "<p>Dear Jos=C3=A9, <b>wel=",
  "come</b></p>",
  "--b1",
  'Content-Type: text/x-note; charset="utf-8"',
  "Content-Transfer-Encoding: base64",
  "",
  Buffer.from("Note for José", "utf8").toString("base64"),
  "--b1--",
  "",
].join("\r\n");

describe("reading the email the fake Gmail was given", () => {
  const m = readMessage(asRequest(mime));

  it("Confirm an accented name in the subject is read as the one character", () => {
    expect(m.subject).toBe("Hello José");
  });

  it("Confirm the plain part is read whole, joining a line the sender split and keeping the en dash", () => {
    expect(m.plain).toContain("Dear José, the meeting");
    expect(m.plain).toContain("in the middle of a word");
    expect(m.plain).toContain("an en dash \u2013 done.");
  });

  it("Confirm the HTML part is read whole", () => {
    expect(m.html.trim()).toBe("<p>Dear José, <b>welcome</b></p>");
  });

  it("Confirm a base64 part and the joined text carry the same name", () => {
    expect(m.text).toContain("Note for José");
    expect(m.text).toContain("Hello José");
    expect(m.text).not.toContain("Ã©");
    expect(m.to).toBe("jose@example.test");
  });
});
