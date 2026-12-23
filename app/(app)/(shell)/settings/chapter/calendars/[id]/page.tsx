import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { COLOR_NAMES, type RequirementColor } from "@/lib/requirement-colors";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import { canSeeCalendar } from "@/server/audience";
import { listCalendarEditors } from "@/server/calendar-editors";
import { getChapterSettings } from "@/server/chapter-settings";
import { whyNotPublicYet, type NotPublicYet } from "@/server/calendar-sharing";
import { getCalendar, listCalendars } from "@/server/calendars";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { can, canEditCalendar } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { listRequirements } from "@/server/requirements";
import { NoPermission } from "../../../frame";
import { ShareCalendar } from "../../../../events/share-calendar";
import { CalendarForm } from "../calendar-form";
import {
  choiceOf,
  loadCalendarFormData,
  loadEditorChoices,
} from "../form-data";
import { WhoCanEdit } from "../who-can-edit";
import { audienceWords } from "../who-can-see";

// Settings › Chapter › Calendars › one calendar: a chapter calendar's form,
// or a requirement's calendar's facts, which the requirement sets, then who
// can edit it. A calendar's editors without Manage calendars see its name,
// color and who can see it as facts, and change only who can edit it.
export const instant = false;

// Placeholder copy, not yet worded by the designer, as is the box they're in.
const WHY_NOT_PUBLIC: Record<NotPublicYet, string> = {
  events: "Some of its events still have to be updated in Google first.",
  account: "HQ's calendar account isn't connected to Google.",
  google: "Google didn't accept the change.",
};

export default async function CalendarPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("month-calendar");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access) return <NoPermission />;
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const manages = can(access, "manage-calendars");
  // Who edits a calendar's events belongs to events: with it off there's no
  // Who can edit, and editors without Manage calendars don't come in.
  const eventsOn = await isOn(db, "events", access);
  const edits = eventsOn && canEditCalendar(access, id);
  if (!manages && !edits) return <NoPermission />;
  const calendar = await getCalendar(db, id);
  if (!calendar) notFound();
  if (calendar.subscribedGoogleId) {
    redirect(`/settings/chapter/calendars/subscribed/${id}`);
  }
  const color = calendar.color as RequirementColor;

  const canShare = can(access, "share-calendars");
  // One for some people has no public address, so its share screen has
  // something only for people who can share it. An editor may not see it.
  const share = (await isOn(db, "calendar-sharing", access)) &&
    (calendar.audience === "everyone" ||
      (canShare &&
        canSeeCalendar(access, { audience: calendar.audience }))) && (
      <div className="mt-6">
        <ShareCalendar
          calendar={{ id: calendar.id, name: calendar.name }}
          canShare={canShare}
        />
      </div>
    );
  const whoEdits = !eventsOn ? null : calendar.subscribed ? (
    <p className={cn("mt-6 text-fg-muted", TYPE.small)}>
      Its events come from Google, so nobody edits them in HQ.
    </p>
  ) : (
    <div className="mt-6">
      <WhoCanEdit
        calendar={{ id: calendar.id, name: calendar.name }}
        editors={await listCalendarEditors(db, calendar, access)}
        choices={edits ? await loadEditorChoices(db, access) : []}
        canChange={edits}
        editsAll={can(access, "edit-all-calendars")}
      />
    </div>
  );
  const editors = (
    <>
      {share}
      {whoEdits}
    </>
  );
  const why = await whyNotPublicYet(db, calendar);
  const notPublicYet = why && (
    <Flash variant="attention" className="mb-6">
      This calendar isn&apos;t public in Google yet.
      <span className="block">{WHY_NOT_PUBLIC[why]}</span>
      <span className="block">
        HQ keeps trying, at least once a day. Until then, only people it&apos;s
        shared with can see it in Google.
      </span>
    </Flash>
  );
  const colorValue = (
    <span className="flex items-center gap-2">
      <span
        aria-hidden
        className="size-2.5 rounded-full"
        style={{ backgroundColor: `var(--cal-${color})` }}
      />
      {COLOR_NAMES[color]}
    </span>
  );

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
      { label: "Color", value: colorValue },
      { label: "Who can see it", value: "Everyone in the chapter" },
    ];
    return (
      <div>
        {notPublicYet}
        <h3 className="mb-4 text-base leading-6 font-semibold">
          {calendar.name}
        </h3>
        <Facts facts={facts} />
        {editors}
      </div>
    );
  }

  if (!manages) {
    const named = (await audienceWords(db, [calendar]))(calendar);
    return (
      <div>
        {notPublicYet}
        <h3 className="mb-4 text-base leading-6 font-semibold">
          {calendar.name}
        </h3>
        <Facts
          facts={[
            { label: "Name", value: calendar.name },
            { label: "Color", value: colorValue },
            { label: "Who can see it", value: named },
          ]}
        />
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          People with Manage calendars change these.
        </p>
        {editors}
      </div>
    );
  }

  const data = await loadCalendarFormData(db, access);
  return (
    <>
      {notPublicYet}
      <CalendarForm
        calendar={{
          id: calendar.id,
          name: calendar.name,
          color,
          audience: await choiceOf(db, calendar.audience, data.boardId),
        }}
        data={data}
        others={(await listCalendars(db)).filter(
          (c) => !c.requirementId && c.id !== calendar.id,
        )}
        timeZone={(await getChapterSettings(db)).timeZone}
        editors={editors}
      />
    </>
  );
}

function Facts({ facts }: { facts: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="rounded-md border border-border-default bg-canvas">
      {facts.map((f) => (
        <div
          key={f.label}
          className="flex flex-col gap-1 border-border-muted px-4 py-2 not-first:border-t md:flex-row md:gap-4"
        >
          <dt className={cn("text-fg-muted md:w-40", TYPE.small)}>{f.label}</dt>
          <dd>{f.value}</dd>
        </div>
      ))}
    </dl>
  );
}
