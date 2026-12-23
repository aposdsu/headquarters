import { randomUUID } from "node:crypto";
import { notFound } from "next/navigation";
import { z } from "zod";
import { indexTree, lineName, plural } from "@/lib/family-tree";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadTree } from "@/server/family-tree";
import { can } from "@/server/permissions/check";
import { getRequestAccess, getRequestViewer } from "@/server/request";
import { FamilyForm } from "./family-form";

// A family's form: its name and the lines in it. `new` makes one.
export const instant = false;
export default async function FamilyPage({
  params,
}: PageProps<"/members/family-tree/families/[familyId]">) {
  await requireFeature("family-tree");
  const [viewer, access] = await Promise.all([
    getRequestViewer(),
    getRequestAccess(),
  ]);
  if (!viewer || !access || !can(access, "manage-families")) notFound();
  const { familyId } = await params;
  const tree = await loadTree(getDb(), viewer);
  if (!tree) notFound();
  const index = indexTree(tree);
  const family =
    familyId === "new"
      ? null
      : index.families.get(z.uuid().safeParse(familyId).data ?? "");
  if (family === undefined) notFound();
  // Anyone with no official big starts a line, even one with nobody below yet.
  const starters = index.data.people
    .filter((p) => !index.primaryBig(p.id))
    .map((p) => {
      const line = index.line(p.id);
      return {
        id: p.id,
        name: lineName(p),
        initials: p.initials,
        detail: [
          plural(index.count(line.memberIds), "member"),
          p.pnmClass && `starts ${p.pnmClass}`,
        ]
          .filter(Boolean)
          .join(" · "),
        size: index.count(line.memberIds),
      };
    });
  return (
    <FamilyForm
      family={family}
      starters={starters}
      lineIds={
        family
          ? index.linesOf(family.id).map((l) => l.rootId)
          : ([] as string[])
      }
      newId={randomUUID()}
    />
  );
}
