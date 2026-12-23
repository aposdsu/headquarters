import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { familySight } from "@/server/family-sight";
import { loadMemberFamilies } from "@/server/family-tree";
import { loadRoster } from "@/server/members/roster";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { MembersDirectory } from "../directory";
import { VIEW_COOKIE } from "../view-cookie";

// Members: the chapter's directory, a tab per status this term. Everyone's on
// one page; search, tabs, the view and paging happen in the browser, since a
// few hundred rows load fast.
export const instant = false;
export default async function MembersPage({
  searchParams,
}: PageProps<"/members">) {
  await requireFeature("roster");
  const { tab, q, view, pnmClass, position, family } = await searchParams;
  const one = (v: string | string[] | undefined) =>
    typeof v === "string" ? v : undefined;
  const many = (v: string | string[] | undefined) =>
    v === undefined ? [] : Array.isArray(v) ? v : [v];
  const viewer = await getRequestViewer();
  if (!viewer) notFound();
  const access = await getRequestAccess();
  const [roster, cookieStore, familyTree, filtersOn, sight] = await Promise.all(
    [
      loadRoster(getDb(), viewer),
      cookies(),
      isOn(getDb(), "family-tree", access),
      isOn(getDb(), "member-filters", access),
      familySight(getDb(), viewer.memberId),
    ],
  );
  const families =
    filtersOn && familyTree
      ? await loadMemberFamilies(
          getDb(),
          roster.members.map((m) => m.id),
          viewer.memberId,
        )
      : null;
  // Newest class first: by year, then Fall before Spring.
  const year = (c: string) => Number(c.split(" ").at(-1));
  const choices = filtersOn
    ? {
        pnmClasses: [
          ...new Set(roster.members.flatMap((m) => m.pnmClass ?? [])),
        ].sort((a, b) => year(b) - year(a) || a.localeCompare(b)),
        positions: [
          ...new Set(roster.members.flatMap((m) => m.positions)),
        ].sort((a, b) => a.localeCompare(b)),
        families: families?.families ?? null,
        familyOf: families?.of ?? {},
      }
    : null;
  return (
    <MembersDirectory
      roster={roster}
      canAdd={viewer.managesRoster}
      familyTree={familyTree && sight.lines}
      remembered={
        cookieStore.get(VIEW_COOKIE)?.value === "cards" ? "cards" : "list"
      }
      choices={choices}
      address={{
        tab: one(tab),
        q: one(q),
        view: one(view),
        pnmClass: many(pnmClass),
        position: many(position),
        family: one(family),
      }}
    />
  );
}
