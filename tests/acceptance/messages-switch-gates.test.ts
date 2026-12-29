// Every action and read of Messages is behind the messages switch, so that
// with it off each answers not found. A new one that forgets the gate fails
// here. Read from the source, since an action's spec is closed inside it.
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const folder = path.join(import.meta.dirname, "../../server/actions");
const FILES = [
  "messages",
  "message-groups",
  "message-blocks",
  "message-reports",
  "chapter-chats",
  "event-chats",
  "message-settings",
];

/**
 * Exports written by hand, not with defineAction, that check the switch
 * through the action they hand the work to. Their own tests turn the switch off
 * (messages-hq, chapter-chats, event-chats and message-reports). A new export
 * that isn't defined with defineAction, defineRead or defineSystemAction has to
 * be added here, which is the moment to check it has a gate.
 */
const HAND_WRITTEN = new Set([
  "messages.startChat",
  "message-reports.reportMessage",
  "message-reports.removeReportedMessage",
  "chapter-chats.createChapterChat",
  "event-chats.joinEventChat",
]);

type Found = { name: string; how: string; body: string };

/** Each exported action or read, with the text of its definition. */
function exportsOf(file: string): Found[] {
  const source = readFileSync(path.join(folder, `${file}.ts`), "utf8");
  const starts = [
    ...source.matchAll(
      /^export const (\w+)(?::\s*(Action|Read)<[^=]*>)?\s*=\s*(define\w+)?/gm,
    ),
  ];
  return starts.map((match, i) => {
    const end = starts[i + 1]?.index ?? source.length;
    return {
      name: match[1]!,
      how: match[3] ?? (match[2] ? "by hand" : "other"),
      body: source.slice(match.index, end),
    };
  });
}

describe("Messages actions and reads are behind the switch", () => {
  it("Confirm every Messages action and read is behind the messages switch, so each answers not found while it's off", () => {
    const found = FILES.flatMap((file) =>
      exportsOf(file).map((e) => ({ ...e, file })),
    );
    expect(found.length, "actions found in the source").toBeGreaterThan(30);

    const ungated: string[] = [];
    for (const { file, name, how, body } of found) {
      if (how === "defineAction" || how === "defineRead") {
        if (!/\bfeature:\s*(?:"messages"|FEATURE\b)/.test(body))
          ungated.push(`${file}.${name} has no feature: "messages"`);
      } else if (how === "defineSystemAction") {
        if (!/\bfeature:\s*(?:"messages"|FEATURE\b)|isOnForAnyone\(/.test(body))
          ungated.push(`${file}.${name} doesn't check the messages switch`);
      } else if (!HAND_WRITTEN.has(`${file}.${name}`)) {
        ungated.push(
          `${file}.${name} is written by hand; give it a gate and list it`,
        );
      }
    }
    expect(ungated).toEqual([]);

    // The hand-written ones still exist: a rename can't hide one from this.
    const names = new Set(found.map((e) => `${e.file}.${e.name}`));
    for (const listed of HAND_WRITTEN) expect(names, listed).toContain(listed);
  });
});
