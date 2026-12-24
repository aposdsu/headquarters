import { and, eq, isNotNull } from "drizzle-orm";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { CodeToCopy } from "@/components/codes";
import { TYPE } from "@/components/ui/type";
import type { RequirementColor } from "@/lib/requirement-colors";
import { timeAgo } from "@/lib/time-ago";
import { cn } from "@/lib/utils";
import { getCalendar } from "@/server/calendars";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { calendars } from "@/server/db/schema";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { googleAddress } from "@/server/google/accounts";
import { getRequestAccess } from "@/server/request";
import { NoPermission } from "../../../../frame";
import { CalendarForm } from "../../calendar-form";
import { choiceOf, loadCalendarFormData } from "../../form-data";
import { CantRead, RemoveCalendar, UpdateNow } from "./controls";

// Settings › Chapter › Calendars › one subscribed calendar: where it comes
// from, when HQ last read it, and what HQ calls it and shows it to.
export const instant = false;
export default async function SubscribedCalendarPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("subscribed-calendars");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-calendars")) return <NoPermission />;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const [row] = await db
    .select()
    .from(calendars)
    .where(and(eq(calendars.id, id), isNotNull(calendars.subscribedGoogleId)));
  const calendar = row && (await getCalendar(db, id));
  if (!row || !calendar) notFound();
  const data = await loadCalendarFormData(db, access);
  const { timeZone } = await getChapterSettings(db);
  const googleName = row.googleName ?? row.name;
  const day = row.readAt
    ? formatChapterTime(row.readAt, timeZone, "EEE, MMM d")
    : null;

  const facts: { label: string; value: ReactNode }[] = [
    { label: "In Google", value: googleName },
    {
      label: "Calendar ID",
      value: (
        <CodeToCopy code={row.subscribedGoogleId!} label="Copy calendar ID" />
      ),
    },
    {
      label: "Shared",
      value: row.subscribedPublic
        ? "Public"
        : "Shared with HQ's calendar account",
    },
    {
      label: "Updated",
      value: (
        <span className="flex flex-wrap items-center gap-3">
          {row.readFailedAt ? (
            <span className="text-attention-fg">
              {day ? `Last read ${day}` : "Never read"}
            </span>
          ) : (
            <>
              <span>
                {row.readAt ? timeAgo(row.readAt, now()) : "Not read yet"}
              </span>
              <UpdateNow calendarId={id} name={row.name} />
            </>
          )}
        </span>
      ),
    },
  ];

  return (
    <div>
      <h3 className="mb-4 text-base leading-6 font-semibold">{row.name}</h3>
      {row.readFailedAt && (
        <CantRead
          calendarId={id}
          name={row.name}
          shareWith={googleAddress("calendar") ?? ""}
          lastRead={day}
        />
      )}
      <dl className="mb-6 rounded-md border border-border-default bg-canvas">
        {facts.map((f) => (
          <div
            key={f.label}
            className="flex flex-col gap-1 border-border-muted px-4 py-2 not-first:border-t md:flex-row md:flex-wrap md:items-center md:gap-4"
          >
            <dt className={cn("text-fg-muted md:w-40", TYPE.small)}>
              {f.label}
            </dt>
            <dd className="min-w-0 flex-1 break-words md:min-w-40">
              {f.value}
            </dd>
          </div>
        ))}
      </dl>
      <CalendarForm
        calendar={{
          id,
          name: row.name,
          color: row.color as RequirementColor,
          audience: await choiceOf(db, calendar.audience, data.boardId),
        }}
        data={data}
        others={[]}
        timeZone={timeZone}
        subscribed={{ googleName }}
        footer={
          <>
            <p className={cn("mt-6 text-fg-muted", TYPE.small)}>
              Its events come from Google, so nobody edits them in HQ.
            </p>
            <div className="mt-8">
              <RemoveCalendar calendarId={id} name={row.name} />
            </div>
          </>
        }
      />
    </div>
  );
}
