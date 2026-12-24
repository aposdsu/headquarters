import { expect, it } from "vitest";
import { QUICK } from "@/app/(app)/(shell)/messages/changing/model";
import { isOnlyEmoji } from "@/app/(app)/(shell)/messages/words";
import { isOneEmoji } from "@/lib/messages/parts/reactions";
import { plainEmoji } from "@/lib/messages/plain-emoji";
import list from "@/public/emoji/16.0.3/en/data.json";

/** The skin tones by themselves, which the picker leaves out. */
const TONES = 2;
// The picker's own list, in every skin tone. Only what has a group is offered.
const offered = list
  .filter((one) => "group" in one && one.group !== TONES)
  .flatMap((one) => [one, ...(one.skins ?? [])])
  .map((one) => plainEmoji(one.emoji));

it("every emoji in the list is one a reaction can be", () => {
  expect(offered.length).toBeGreaterThan(3000);
  expect(offered.filter((emoji) => !isOneEmoji(emoji))).toEqual([]);
});

it("every emoji in the list is large on its own", () =>
  expect(offered.filter((emoji) => !isOnlyEmoji(emoji))).toEqual([]));

it("the six quick reactions are written as the list writes them", () =>
  expect(offered).toEqual(expect.arrayContaining([...QUICK])));
