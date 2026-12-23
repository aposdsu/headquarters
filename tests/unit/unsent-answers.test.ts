import { expect, it } from "vitest";
import { withoutGone } from "../../lib/unsent-answers.ts";

// What a form fills in from this device once HQ has deleted some of the files
// that were uploaded and never sent.

const file = (fileId: string) => ({ fileId, name: `${fileId}.pdf` });
const kept = (values: Parameters<typeof withoutGone>[1]) => ({
  values,
  sentAt: 1,
  savedAt: 2,
});

it("goes back to what was sent for a file HQ no longer has, and keeps the rest", () => {
  const unsent = kept({
    name: "Fran again",
    transcript: file("replacement"),
    photo: file("still-there"),
    waiver: file("never-sent-one"),
    letter: file("sent"),
    days: ["Mon"],
  });
  // A file in the answers sent stays, though HQ deleted it once approved.
  const sent = {
    name: "Fran",
    transcript: file("first"),
    letter: file("sent"),
  };
  const gone = ["first", "sent", "replacement", "never-sent-one"];
  expect(withoutGone(unsent, sent, gone)).toEqual(
    kept({
      name: "Fran again",
      transcript: file("first"),
      photo: file("still-there"),
      waiver: "",
      letter: file("sent"),
      days: ["Mon"],
    }),
  );
});

it("keeps a file uploaded since the page's list of deleted ones was made", () => {
  const unsent = kept({ transcript: file("just-uploaded") });
  expect(withoutGone(unsent, {}, [])).toEqual(unsent);
});
