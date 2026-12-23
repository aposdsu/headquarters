import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadTree } from "@/server/family-tree";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { FamilyTreeScreen } from "./screen";
import { VIEW_COOKIE } from "./view-cookie";

// The family tree, under Members. The whole tree goes to the browser, which
// draws whichever family and member the address names.
export const instant = false;
export default async function FamilyTreePage() {
  await requireFeature("family-tree");
  const [viewer, access] = await Promise.all([
    getRequestViewer(),
    getRequestAccess(),
  ]);
  if (!viewer || !access) notFound();
  const [data, cookieStore] = await Promise.all([
    loadTree(getDb(), viewer),
    cookies(),
  ]);
  if (!data) notFound();
  return (
    <FamilyTreeScreen
      data={data}
      viewerId={viewer.memberId}
      canEdit={can(access, "edit-the-family-tree")}
      canManage={can(access, "manage-families")}
      remembered={
        cookieStore.get(VIEW_COOKIE)?.value === "list" ? "list" : "tree"
      }
    />
  );
}
