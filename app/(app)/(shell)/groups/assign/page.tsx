import { redirect } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { pageTerms } from "../data";

// Terms are assigned on Groups and positions: the next term in its own mode,
// and any other on each position.
export const instant = false;

export default async function AssignAddress({
  searchParams,
}: {
  searchParams: Promise<{ term?: string }>;
}) {
  await requireFeature("groups-and-positions");
  const [{ term }, { next }] = await Promise.all([
    searchParams,
    pageTerms(getDb()),
  ]);
  redirect(next && term === next.id ? `/groups?assign=${next.id}` : "/groups");
}
