import { expect, it } from "vitest";
import { isOneEmoji } from "../../../../lib/messages/parts/reactions.ts";
import { plainEmoji } from "../../../../lib/messages/plain-emoji.ts";
import list from "../../../../public/emoji/16.0.3/en/data.json";

// Which emoji there are depends on the runtime, so this is asked of Cloudflare's.
it("takes every emoji the picker offers, in every skin tone, as a reaction", () => {
  const offered = list
    .filter((one) => "group" in one)
    .flatMap((one) => [one, ...(one.skins ?? [])])
    .map((one) => plainEmoji(one.emoji));
  expect(offered.length).toBeGreaterThan(3000);
  expect(offered.filter((emoji) => !isOneEmoji(emoji))).toEqual([]);
});
