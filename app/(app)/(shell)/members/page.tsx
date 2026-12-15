import { cookies } from "next/headers";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadRoster } from "@/server/members/roster";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { MembersDirectory } from "./directory";
import { VIEW_COOKIE } from "./view-cookie";

// Members (DESIGN.md › Screens designed so far › Members (phone) and
// Members (desktop)): the chapter's directory, a tab per status this term.
// Everyone's on one page; search, tabs, the view and paging happen in the
// browser, since a few hundred rows load fast (Page patterns › How a list
// loads more).
export const instant = false;
export default async function MembersPage({
  searchParams,
}: PageProps<"/members">) {
  await requireFeature("roster");
  const { tab, q, view } = await searchParams;
  const one = (v: string | string[] | undefined) =>
    typeof v === "string" ? v : undefined;
  const [access, roster, cookieStore] = await Promise.all([
    getRequestAccess(),
    loadRoster(getDb()),
    cookies(),
  ]);
  return (
    <MembersDirectory
      roster={roster}
      canAdd={!!access && can(access, "manage-the-roster")}
      remembered={
        cookieStore.get(VIEW_COOKIE)?.value === "cards" ? "cards" : "list"
      }
      address={{ tab: one(tab), q: one(q), view: one(view) }}
    />
  );
}
