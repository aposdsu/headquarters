import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadRoster } from "@/server/members/roster";
import { getRequestViewer } from "@/server/request";
import { MembersDirectory } from "./directory";
import { VIEW_COOKIE } from "./view-cookie";

// Members: the chapter's directory, a tab per status this term. Everyone's on
// one page; search, tabs, the view and paging happen in the browser, since a
// few hundred rows load fast.
export const instant = false;
export default async function MembersPage({
  searchParams,
}: PageProps<"/members">) {
  await requireFeature("roster");
  const { tab, q, view } = await searchParams;
  const one = (v: string | string[] | undefined) =>
    typeof v === "string" ? v : undefined;
  const viewer = await getRequestViewer();
  if (!viewer) notFound();
  const [roster, cookieStore] = await Promise.all([
    loadRoster(getDb(), viewer),
    cookies(),
  ]);
  return (
    <MembersDirectory
      roster={roster}
      canAdd={viewer.managesRoster}
      remembered={
        cookieStore.get(VIEW_COOKIE)?.value === "cards" ? "cards" : "list"
      }
      address={{ tab: one(tab), q: one(q), view: one(view) }}
    />
  );
}
