import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listTerms } from "@/server/terms";
import { NoPermission } from "../../../frame";
import { TermForm } from "../term-form";

// Settings › Chapter › Terms › New term.
export const instant = false;
export default async function NewTermPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return <NoPermission />;
  }
  const current = (await listTerms(getDb())).find((t) => t.isCurrent);
  return (
    <TermForm
      term={null}
      currentName={current?.name ?? null}
      canRename
      canChangeDates={can(access, "change-term-dates")}
      usage={[]}
    />
  );
}
