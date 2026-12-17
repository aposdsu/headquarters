// What an announcement is for, shared by the server and the announcement form.

/** Who an announcement is for, as the form's "Who it's for" chose it. */
export type AnnouncementAudience =
  | { kind: "everyone" }
  | { kind: "executive-board" }
  | { kind: "account-types"; accountTypeIds: string[] }
  | {
      kind: "custom";
      accountTypeIds: string[];
      groupIds: string[];
      positionIds: string[];
      memberIds: string[];
    };

export const PRIORITIES = ["standard", "important"] as const;
export type Priority = (typeof PRIORITIES)[number];

/** "Actives, PNMs, Associates and 1 more": who a row is for, after three names. */
export function namesLine(names: readonly string[]): string {
  if (names.length <= 3) return names.join(", ");
  return `${names.slice(0, 3).join(", ")} and ${names.length - 3} more`;
}

/** The lines of an announcement's text that hold nothing but one web link, in order. */
export function loneLinks(text: string): string[] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => /^https?:\/\/\S+$/i.test(line));
}

/** Whether an announcement matches a search: its text, who posted it or who it's for. */
export function matches(
  view: { text: string; poster: { name: string }; audienceLine: string },
  search: string,
): boolean {
  const words = search.trim().toLocaleLowerCase();
  if (!words) return true;
  return [view.text, view.poster.name, view.audienceLine].some((s) =>
    s.toLocaleLowerCase().includes(words),
  );
}
