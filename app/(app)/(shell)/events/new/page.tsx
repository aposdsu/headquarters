import { CalendarX } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { z } from "zod";
import { suggestableCalendarIds } from "@/server/calendar-suggesters";
import { getDb } from "@/server/db";
import { getEventDraft } from "@/server/event-drafts";
import { requireFeature } from "@/server/features/page";
import { editsACalendar } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { EventForm } from "../event-form";
import { readDraftForm } from "../draft-form";
import { loadFormData } from "../form-data";

// New event: the event form, empty apart from its defaults. Each calendar's
// editors add its events, and a chapter can let members suggest some for them
// to approve; anyone else gets a way back.
export const instant = false;

type Props = { searchParams: Promise<{ draft?: string }> };

export default async function NewEventPage({ searchParams }: Props) {
  await requireFeature("events");
  const access = await getRequestAccess();
  const db = getDb();
  if (
    !access ||
    !(
      editsACalendar(access) ||
      (await suggestableCalendarIds(db, access)).size > 0
    )
  ) {
    return (
      <Page title="New event" width="form">
        <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <CalendarX aria-hidden className="size-6 text-fg-muted" />
          <p className="text-base leading-6 font-semibold">
            You can&apos;t add events yet
          </p>
          <p className="text-fg-muted">
            Ask the President or a calendar&apos;s editor for edit access.
          </p>
          <Link href="/events" className={buttonClass("default", "control")}>
            Back to Events
          </Link>
        </div>
      </Page>
    );
  }
  const data = await loadFormData(db, access, null);
  const { draft: draftId } = await searchParams;
  if (draftId === undefined) return <EventForm {...data} />;
  const kept = z.uuid().safeParse(draftId).success
    ? await getEventDraft(db, access.memberId, draftId)
    : null;
  const form = kept && readDraftForm(kept.form);
  if (!kept || !form) {
    return (
      <Page title="New event" width="form">
        <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <CalendarX aria-hidden className="size-6 text-fg-muted" />
          <p className="text-base leading-6 font-semibold">
            This draft isn&apos;t available.
          </p>
          <p className="text-fg-muted">It was created or discarded.</p>
          <Link href="/events" className={buttonClass("default", "control")}>
            Back to Events
          </Link>
        </div>
      </Page>
    );
  }
  return (
    <EventForm
      {...data}
      initial={form.values}
      draft={{ id: kept.id, form, savedAt: kept.updatedAt.toISOString() }}
    />
  );
}
