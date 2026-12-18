// What the officers' task table says about each member, shared by the screen
// and its CSV file so the two always agree.

export type WhoState =
  "done" | "waiting-for-approval" | "sent-back" | "overdue" | "not-yet-due";

/** The words the table's Status column and the file show. */
export const STATE_WORD: Record<WhoState, string> = {
  done: "Done",
  "waiting-for-approval": "Waiting for approval",
  "sent-back": "Sent back",
  overdue: "Overdue",
  "not-yet-due": "Not yet due",
};

export const WHO_TABS = [
  "all",
  "not-yet-due",
  "overdue",
  "waiting-for-approval",
  "done",
] as const;

export type WhoTab = (typeof WHO_TABS)[number];

/** A tab shows the members in its state; All shows everyone. */
export function inTab(tab: WhoTab, state: WhoState): boolean {
  return tab === "all" || tab === state;
}

/** "Search members": a name that contains the words, whatever the case and the blanks around them. */
export function matchesSearch(name: string, search = ""): boolean {
  return name.toLowerCase().includes(search.trim().toLowerCase());
}
