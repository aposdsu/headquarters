import { monthDay } from "@/lib/term-changes";
import type { SwitchOnTerms } from "@/server/term-start";

const listed = (terms: { name: string }[]) => {
  const names = terms.map((t) => t.name);
  return names.length > 1
    ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`
    : names[0];
};

/**
 * What turning on "Start a new term" does with the terms there already, a
 * sentence each. One that starts within days comes first, since there's
 * little time to look it over.
 */
export function termSentences({ carry, leave }: SwitchOnTerms): string[] {
  return [
    // Placeholder copy, not yet worded by the designer.
    ...carry
      .filter((t) => t.soon)
      .map(
        (t) =>
          `${t.name} starts on ${monthDay(t.startsOn)}, so HQ will carry last term's officers, roles, requirements and statuses into it just before then.`,
      ),
    ...(carry.length ? [`HQ will carry over ${listed(carry)}.`] : []),
    ...(leave.length
      ? [
          `${carry.length ? "It" : "HQ"} leaves ${listed(leave)} as ${leave.length > 1 ? "they are" : "it is"}.`,
        ]
      : []),
  ];
}
