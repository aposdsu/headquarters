import { expect, it } from "vitest";
import { termSentences } from "@/app/(app)/system/feature-switches/[name]/term-words.ts";

const carried = (name: string, soon = false) => ({
  id: name,
  name,
  startsOn: "2027-01-26",
  soon,
});
const left = (name: string) => ({ id: name, name });

it("names the terms HQ carries over, then the ones it leaves", () => {
  expect(
    termSentences({
      carry: [carried("Fall 2027")],
      leave: [left("Spring 2027")],
    }),
  ).toEqual([
    "HQ will carry over Fall 2027.",
    "It leaves Spring 2027 as it is.",
  ]);
  expect(
    termSentences({
      carry: [carried("Fall 2027"), carried("Spring 2028")],
      leave: [left("A"), left("B"), left("C")],
    }),
  ).toEqual([
    "HQ will carry over Fall 2027 and Spring 2028.",
    "It leaves A, B and C as they are.",
  ]);
});

it("says only what applies", () => {
  expect(termSentences({ carry: [], leave: [left("Spring 2027")] })).toEqual([
    "HQ leaves Spring 2027 as it is.",
  ]);
  expect(termSentences({ carry: [], leave: [] })).toEqual([]);
});

it("starts with a term that's days away", () => {
  expect(
    termSentences({
      carry: [carried("Spring 2027", true), carried("Fall 2027")],
      leave: [],
    }),
  ).toEqual([
    "Spring 2027 starts on Jan 26, so HQ will carry last term's officers, roles, requirements and statuses into it just before then.",
    "HQ will carry over Spring 2027 and Fall 2027.",
  ]);
});
