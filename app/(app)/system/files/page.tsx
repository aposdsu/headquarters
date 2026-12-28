import { connection } from "next/server";
import { Meter } from "@/components/meter";
import { TYPE } from "@/components/ui/type";
import { fileSize } from "@/lib/file-detail";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { STORAGE_BYTES, storageFigures } from "@/server/meter-alerts";
import { listStoredFiles } from "@/server/storage/listing";
import { Page } from "../../_shell/page-frame";
import { FilesTable, type FileRowView } from "./files-table";
import { getSystemAdminPreference } from "@/server/system-admin-preferences";
import { requestVisit, requireSystemPage } from "@/server/system-page-access";

// Everything HQ keeps in R2, for the system admin to see and clear. Only
// the system admin, with two-step sign-in done, sees it.
export const instant = false;

const NEAR = 0.8;

export default async function StoredFilesPage({
  searchParams,
}: PageProps<"/system/files">) {
  await requireSystemPage("/system/files");
  await connection();
  const db = getDb();
  const visit = await requestVisit();
  const [view, { timeZone }, params, rowsPerPage] = await Promise.all([
    listStoredFiles(db, { deleted: true }),
    getChapterSettings(db),
    searchParams,
    visit.status === "ready" && visit.id
      ? getSystemAdminPreference(db, visit.id, "stored-files-rows")
      : 50,
  ]);
  const day = (d: Date | null, pattern: string) =>
    d ? formatChapterTime(d, timeZone, pattern) : null;
  const rows: FileRowView[] = view.files.map((f) => ({
    id: f.id,
    name: f.name,
    kind: f.kind,
    kindLabel: f.kindLabel,
    belongsTo: f.belongsTo,
    size: f.size,
    uploadedAt: f.uploadedAt?.getTime() ?? null,
    uploadedOn: day(f.uploadedAt, "MMM d, yyyy"),
    uploadedDay: day(f.uploadedAt, "yyyy-MM-dd"),
    uploadedBy: f.uploadedBy,
    status: f.status,
    locked: f.locked,
    deletedOn: day(f.deletedAt, "MMM d"),
    deletedBy: f.deletedBy,
  }));
  const used = view.usedBytes;
  const status = params.status === "no-record" ? "no-record" : "";
  return (
    <Page
      title="Stored files"
      width="list"
      sub={
        <p className={cn("text-fg-muted", TYPE.small)}>
          Everything HQ keeps in Cloudflare R2. Files in use show where; delete
          them there unless you mean to.
        </p>
      }
    >
      <div className="flex flex-col gap-4 lg:gap-6">
        <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
          <Meter
            name="Files stored"
            figures={storageFigures(used)}
            spoken={storageFigures(used)}
            used={used}
            limit={STORAGE_BYTES}
            nearLimit={used >= STORAGE_BYTES * NEAR && used <= STORAGE_BYTES}
            overLimit={used > STORAGE_BYTES}
            note="No monthly reset"
          />
        </section>
        <FilesTable
          rows={rows}
          byKind={view.byKind.map((k) => ({
            ...k,
            size: k.bytes === null ? null : fileSize(k.bytes),
          }))}
          today={formatChapterTime(now(), timeZone, "yyyy-MM-dd")}
          initialStatus={status}
          rowsPerPage={rowsPerPage}
        />
      </div>
    </Page>
  );
}
