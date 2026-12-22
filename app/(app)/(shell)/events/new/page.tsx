import { CalendarX } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can, editsACalendar } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { EventForm } from "../event-form";
import { loadFormData } from "../form-data";

// New event: the event form, empty apart from its defaults. Each calendar's
// editors add its events, and a chapter can let members suggest some for them
// to approve; anyone else gets a way back.
export const instant = false;

export default async function NewEventPage() {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access || !(editsACalendar(access) || can(access, "suggest-events"))) {
    return (
      <Page title="New event" width="form">
        <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
          <CalendarX aria-hidden className="size-6 text-fg-muted" />
          <p className="text-base leading-6 font-semibold">
            You can&apos;t add events yet
          </p>
          <p className="text-fg-muted">
            Each calendar&apos;s editors add its events. Ask the President or a
            calendar&apos;s editor to share one with you.
          </p>
          <Link href="/events" className={buttonClass("default", "control")}>
            Back to Events
          </Link>
        </div>
      </Page>
    );
  }
  const data = await loadFormData(getDb(), access, null);
  return <EventForm {...data} />;
}
