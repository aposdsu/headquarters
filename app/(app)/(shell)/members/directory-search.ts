import type { RosterMember } from "@/server/members/roster";

/** What a search looks in: names, positions and PNM classes. */
type Searched = Pick<
  RosterMember,
  "id" | "name" | "pnmClass" | "positions" | "status"
>;

/**
 * The open tab's matches, and everyone else's: a member looking for someone
 * doesn't know which tab they're in. The others come in the order of the tabs
 * (`statusOrder`, account type ids), those with no status last. With nothing
 * searched, it's the open tab as it is.
 */
export function searchDirectory<M extends Searched>(
  everyone: M[],
  inTab: M[],
  query: string,
  statusOrder: string[],
): { here: M[]; others: M[] } {
  const words = query.trim().toLowerCase();
  if (!words) return { here: inTab, others: [] };
  const matches = (m: M) =>
    [m.name, m.pnmClass ?? "", ...m.positions].some((w) =>
      w.toLowerCase().includes(words),
    );
  const open = new Set(inTab.map((m) => m.id));
  const place = (m: M) => {
    const at = statusOrder.indexOf(m.status?.id ?? "");
    return at < 0 ? statusOrder.length : at;
  };
  return {
    here: inTab.filter(matches),
    others: everyone
      .filter((m) => !open.has(m.id) && matches(m))
      .sort((a, b) => place(a) - place(b)),
  };
}
