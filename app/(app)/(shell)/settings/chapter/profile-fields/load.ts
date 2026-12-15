import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { loadChoices } from "@/server/free-time";
import { can } from "@/server/permissions/check";
import {
  answerCounts,
  audienceNames,
  listProfileFields,
} from "@/server/profile-fields";
import { getRequestAccess } from "@/server/request";
import type { FieldRow } from "./rows";

/**
 * What the Profile fields pages show, or null when the member may not change
 * chapter settings. Behind both the chapter settings and the roster switches.
 */
export async function loadFieldsPage() {
  await requireFeature("chapter-setup");
  await requireFeature("roster");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) return null;
  const db = getDb();
  const [fields, counts, choices] = await Promise.all([
    listProfileFields(db),
    answerCounts(db),
    loadChoices(db),
  ]);
  const names = await audienceNames(
    db,
    fields.map((f) => ({ ...f, shownTo: f.visibility })),
  );
  const rows: FieldRow[] = fields.map((f) => ({
    ...f,
    answerCount: counts[f.id] ?? 0,
    audienceName: names[f.id],
  }));
  return { rows, choices };
}

/** One field's row, or not found. */
export function findRow(rows: FieldRow[], id: string) {
  const row = rows.find((r) => r.id === id);
  if (!row) notFound();
  return row;
}
