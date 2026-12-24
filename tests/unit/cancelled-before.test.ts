import { expect, it } from "vitest";
import { cancelledBeforeWords } from "@/lib/cancelled-before.ts";

const priya = { isOwn: false, by: "Priya Raman", dates: 1, day: "Thu, Mar 18" };
const unknown = { ...priya, by: null };
const own = { ...unknown, isOwn: true };

it.each([
  [
    own,
    { more: true, hasMessage: true },
    "error",
    "Your first try did go through for Thu, Mar 18, so people signed up for it didn't get your new message. The dates cancelled just now have it.",
  ],
  [
    { ...own, dates: 3 },
    { more: true, hasMessage: true },
    "error",
    "Your first try did go through for the 3 dates from Thu, Mar 18, so people signed up for them didn't get your new message. The dates cancelled just now have it.",
  ],
  [
    own,
    { more: true, hasMessage: false },
    "error",
    "Your first try did go through for Thu, Mar 18, with the message you had then. The dates cancelled just now have none.",
  ],
  [
    priya,
    { more: false, hasMessage: true },
    "error",
    "Priya Raman had already cancelled this event, so your message wasn't sent.",
  ],
  [
    priya,
    { more: false, hasMessage: false },
    "info",
    "Priya Raman had already cancelled this event.",
  ],
  [
    { ...priya, dates: 3 },
    { more: true, hasMessage: true },
    "error",
    "Priya Raman had already cancelled the 3 dates from Thu, Mar 18, so people signed up for them didn't get your message. The dates cancelled just now have it.",
  ],
  [
    priya,
    { more: true, hasMessage: false },
    "success",
    "Priya Raman had already cancelled Thu, Mar 18. The other dates you chose are cancelled now too.",
  ],
  [
    unknown,
    { more: false, hasMessage: true },
    "error",
    "This event had already been cancelled, so your message wasn't sent.",
  ],
  [
    { ...unknown, dates: 3 },
    { more: true, hasMessage: false },
    "success",
    "The 3 dates from Thu, Mar 18 had already been cancelled. The other dates you chose are cancelled now too.",
  ],
])("%o, %o: %s", (before, now, kind, text) => {
  expect(cancelledBeforeWords(before, now)).toEqual({ kind, text });
});
