import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { TYPE } from "@/components/ui/type";
import { COLOR_NAMES, type RequirementColor } from "@/lib/requirement-colors";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getCalendar, listCalendars } from "@/server/calendars";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listRequirements } from "@/server/requirements";
import { NoPermission } from "../../../frame";
import { CalendarForm } from "../calendar-form";
import { choiceOf, loadCalendarFormData } from "../form-data";

// Settings › Chapter › Calendars › one calendar: a chapter calendar's form,
// or a requirement's calendar's facts, which the requirement sets.
export const instant = false;
export default async function CalendarPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("month-calendar");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-calendars")) return <NoPermission />;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const calendar = await getCalendar(db, id);
  if (!calendar) notFound();
  if (calendar.subscribedGoogleId) {
    redirect(`/settings/chapter/calendars/subscribed/${id}`);
  }
  const color = calendar.color as RequirementColor;

  if (calendar.requirementId) {
    const requirement = (await listRequirements(db)).find(
      (r) => r.id === calendar.requirementId,
    );
    const facts = [
      {
        label: "Requirement",
        value: (
          <Link
            href={`/requirements/${calendar.requirementId}/edit`}
            className="text-link"
          >
            {requirement?.name ?? calendar.name}
          </Link>
        ),
      },
      {
        label: "Color",
        value: (
          <span className="flex items-center gap-2">
            <span
              aria-hidden
              className="size-2.5 rounded-full"
              style={{ backgroundColor: `var(--cal-${color})` }}
            />
            {COLOR_NAMES[color]}
          </span>
        ),
      },
      { label: "Who can see it", value: "Everyone in the chapter" },
    ];
    return (
      <div>
        <h3 className="mb-4 text-base leading-6 font-semibold">
          {calendar.name}
        </h3>
        <dl className="rounded-md border border-border-default bg-canvas">
          {facts.map((f) => (
            <div
              key={f.label}
              className="flex flex-col gap-1 border-border-muted px-4 py-2 not-first:border-t md:flex-row md:gap-4"
            >
              <dt className={cn("text-fg-muted md:w-40", TYPE.small)}>
                {f.label}
              </dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      </div>
    );
  }

  const data = await loadCalendarFormData(db, access);
  return (
    <CalendarForm
      calendar={{
        id: calendar.id,
        name: calendar.name,
        color,
        audience: choiceOf(calendar.audience, data.boardId),
      }}
      data={data}
      others={(await listCalendars(db)).filter(
        (c) => !c.requirementId && c.id !== calendar.id,
      )}
      timeZone={(await getChapterSettings(db)).timeZone}
    />
  );
}
