import { isUuid } from "@/lib/uuid";
import { notFound } from "next/navigation";
import { getChapterSettings } from "@/server/chapter-settings";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { listEventFiles } from "@/server/event-files";
import { withParticipants } from "@/server/event-participants";
import { canEditEvent, getEvent } from "@/server/events";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { EventForm } from "../../event-form";
import { loadFormData } from "../../form-data";

// Edit event: the event form, filled in.
export const instant = false;

export default async function EditEventPage({
  params,
}: PageProps<"/events/[id]/edit">) {
  await requireFeature("events");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!isUuid(id)) notFound();
  const db = getDb();
  const event = await getEvent(db, id);
  if (!event) notFound();
  if (!access || !canEditEvent(access, event)) {
    return (
      <Page title="Edit event" width="form">
        <NoPermission />
      </Page>
    );
  }
  const [data, { files, photos }, { cancelAfterStart }, people] =
    await Promise.all([
      loadFormData(db, access, event),
      listEventFiles(db, event.id),
      getChapterSettings(db),
      withParticipants(db, [event.id]),
    ]);
  return (
    <EventForm
      {...data}
      saved={{
        id: event.id,
        title: event.title,
        cancelled: event.cancelled !== null,
        cancellable:
          !event.suggestion && (cancelAfterStart || now() < event.starts),
        deletable: event.cancelled !== null || !people.has(event.id),
        suggestion: event.suggestion && {
          state: event.suggestion.state,
          mine: event.suggestion.byId === access.memberId,
        },
      }}
      files={[...files, ...photos]}
    />
  );
}
