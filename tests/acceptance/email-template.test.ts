// Acceptance tests for the rule that every email the app sends goes out in one shared
// template. Vitest integration tests (PGlite); the message is built with the
// app's own buildMessage and read back as a mail app would. Nothing is sent.
//
// The interface these tests build to:
//   server/email/send.ts   Email gains optional
//     heading?: string                      (defaults to the subject)
//     preheader?: string                    (hidden preview text)
//     action?: { label: string; url: string }   (the main action: a button,
//                                            plus the plain link under it)
//     align?: "auto" | "left" | "center"    (default "auto": each <p> is centred
//                                            up to 180 characters, else left)
//   Every body <p>, <ul> and <ol> carries an inline text-align style.
//   The root table of every message has id="hq-email".
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  alignAt,
  APP,
  built,
  CHAPTER,
  chapterDb,
  linkTexts,
  load,
  logos,
  mail,
  SITE,
  stubEnvironment,
  visible,
} from "./email-template-helpers.ts";

let t: Awaited<ReturnType<typeof chapterDb>>;
beforeEach(async () => {
  stubEnvironment();
  t = await chapterDb();
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await t.close();
});

const ACTION = { label: "Accept invitation", url: `${SITE}/accept/abc123` };

describe("The shared email template", () => {
  it("Confirm an email is a 600px table with a hidden preview line, the logo and app name in a header row, and a heading that defaults to the subject", async () => {
    const m = await built(t.db, mail({ preheader: "Three events this week" }));
    expect(m.html).toMatch(/<table[^>]*id="hq-email"/);
    expect(m.html).toMatch(/600/);
    // Hidden preview text.
    expect(m.html).toMatch(/display:\s*none[^>]*>[^<]*Three events this week/);
    // The logo is a hosted PNG, never embedded.
    const [logo, ...more] = logos(m.html);
    expect(more).toEqual([]);
    expect(logo).toContain(`src="${SITE}/icons/mark-96.png"`);
    expect(m.html).not.toMatch(/data:image/i);
    expect(m.html).not.toMatch(/<svg/i);
    // The app's name from the chapter's settings sits beside it.
    expect(visible(m.html).indexOf(APP)).toBeGreaterThanOrEqual(0);
    // The heading is the subject unless the email has its own.
    expect(m.html).toMatch(/<h[1-3][^>]*>\s*Your weekly update\s*<\/h[1-3]>/);
    const own = await built(t.db, mail({ heading: "Welcome to chapter" }));
    expect(own.html).toMatch(/<h[1-3][^>]*>\s*Welcome to chapter\s*<\/h[1-3]>/);
    expect(own.subject).toBe("Your weekly update");
  });

  it("Confirm an email with a main action has a button with the label for mail apps and Outlook, and the plain link under it, in the HTML and the plain text", async () => {
    const m = await built(t.db, mail({ action: ACTION }));
    const texts = linkTexts(m.html, ACTION.url);
    expect(texts).toContain(ACTION.label);
    // The plain link, shown as its own address.
    expect(texts).toContain(ACTION.url);
    expect(m.html).toMatch(/\[if mso/);
    expect(m.html).toMatch(/v:roundrect/);
    expect(m.plain).toContain(ACTION.url);
    expect(m.plain).toContain(ACTION.label);
    // An email with no main action has no button.
    const none = await built(t.db, mail());
    expect(none.html).not.toMatch(/v:roundrect/);
  });

  it("Confirm the footer says who sent it, links to About and the Privacy notice, and only emails a member can turn off offer turning them off", async () => {
    const always = await built(t.db, mail());
    expect(visible(always.html)).toContain(
      `Sent by ${APP} for ${CHAPTER} · About · Privacy notice`,
    );
    expect(linkTexts(always.html, `${SITE}/about`)).toContain("About");
    expect(linkTexts(always.html, `${SITE}/privacy`)).toContain(
      "Privacy notice",
    );
    expect(always.plain).toContain(`Sent by ${APP} for ${CHAPTER}`);
    expect(always.plain).toContain(`${SITE}/about`);
    expect(always.plain).toContain(`${SITE}/privacy`);
    expect(visible(always.html)).not.toContain("Turn off these emails");

    const off = `${SITE}/unsubscribe/xyz`;
    const optional = await built(t.db, mail({ unsubscribe: { url: off } }));
    expect(visible(optional.html)).toContain(
      "Turn off these emails · Notification settings",
    );
    expect(linkTexts(optional.html, off)).toContain("Turn off these emails");
    expect(
      linkTexts(optional.html, `${SITE}/settings/notifications`),
    ).toContain("Notification settings");
    expect(visible(optional.html)).toContain(`Sent by ${APP} for ${CHAPTER}`);
    expect(linkTexts(optional.html, `${SITE}/about`)).toContain("About");
    expect(optional.plain).toContain(off);
    expect(optional.plain).toContain(`${SITE}/settings/notifications`);
  });

  it("Confirm the template has dark-mode styles", async () => {
    const m = await built(t.db, mail());
    expect(m.html).toMatch(/@media\s*\(prefers-color-scheme:\s*dark\)/);
  });

  it("Confirm an email's own footer line still appears in the template", async () => {
    const m = await built(t.db, mail({ footer: "You got this because of X." }));
    expect(visible(m.html)).toContain("You got this because of X.");
    expect(m.plain).toContain("You got this because of X.");
  });
});

describe("Email body alignment", () => {
  const LONG = `LONGPARA ${"a long message to the whole chapter with plenty of words so it runs past three lines on a phone screen ".repeat(3)}`;
  const groupBody = `<p>SHORTPARA See you Friday.</p><p>${LONG}</p><ul><li>LISTITEM one</li></ul>`;

  const group = async () => {
    const { groupEmailCopy } = await load("server/email/group-email.ts");
    return built(
      t.db,
      groupEmailCopy({
        to: {
          name: "Sam Lee",
          address: "sam@example.test",
          firstName: "Sam",
        },
        subject: "Chapter news",
        body: groupBody,
        sender: { name: "Priya Raman", firstName: "Priya", email: null },
        audience: "everyone",
        app: APP,
      }),
    );
  };

  it("Confirm a short message such as an invitation is centred", async () => {
    const { inviteEmail } = await load("server/email/invite.ts");
    const invitation = await built(
      t.db,
      inviteEmail({
        app: APP,
        chapter: CHAPTER,
        inviter: "Priya Raman",
        to: { name: "Sam Lee", address: "sam@example.test" },
        url: `${SITE}/accept/abc123`,
        until: "Fri, Feb 19",
      }),
    );
    expect(alignAt(invitation.html, "invited you to")).toBe("center");
  });

  it("Confirm in a group email a paragraph over three lines is left-aligned while a short one is centred", async () => {
    expect(LONG.length).toBeGreaterThan(180);
    const m = await group();
    expect(alignAt(m.html, "LONGPARA")).toBe("left");
    expect(alignAt(m.html, "SHORTPARA")).toBe("center");
  });

  it("Confirm lists are left-aligned", async () => {
    const m = await group();
    expect(alignAt(m.html, "LISTITEM")).toBe("left");
    const ordered = await built(
      t.db,
      mail({ html: "<ol><li>ORDERED one</li></ol>" }),
    );
    expect(alignAt(ordered.html, "ORDERED")).toBe("left");
    const short = await built(
      t.db,
      mail({ html: "<p>x</p><ul><li>TINYLIST</li></ul>", align: "center" }),
    );
    expect(alignAt(short.html, "TINYLIST")).toBe("left");
  });

  it("Confirm no text is ever justified", async () => {
    const m = await group();
    expect(m.html).not.toMatch(/text-align:\s*justify/i);
    const forced = await built(t.db, mail({ html: `<p>${LONG}</p>` }));
    expect(forced.html).not.toMatch(/text-align:\s*justify/i);
  });

  it("Confirm an email can choose its own alignment", async () => {
    const html = `<p>SHORTPARA hi</p><p>${LONG}</p>`;
    const left = await built(t.db, mail({ html, align: "left" }));
    expect(alignAt(left.html, "SHORTPARA")).toBe("left");
    expect(alignAt(left.html, "LONGPARA")).toBe("left");
    const centre = await built(t.db, mail({ html, align: "center" }));
    expect(alignAt(centre.html, "SHORTPARA")).toBe("center");
    expect(alignAt(centre.html, "LONGPARA")).toBe("center");
  });

  it("Confirm the heading and footer stay centred", async () => {
    const m = await group();
    expect(alignAt(m.html, "Chapter news")).toBe("center");
    expect(alignAt(m.html, "Sent by")).toBe("center");
    const left = await built(
      t.db,
      mail({ html: `<p>${LONG}</p>`, align: "left" }),
    );
    expect(alignAt(left.html, "Sent by")).toBe("center");
  });
});
