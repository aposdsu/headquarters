import { randomUUID } from "node:crypto";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { EventForm } from "../event-form";
import { loadFormData } from "../form-data";

// New event: the event form, empty apart from its defaults.
export const instant = false;

export default async function NewEventPage() {
  await requireFeature("events");
  const access = await getRequestAccess();
  if (!access || !can(access, "create-events")) {
    return (
      <Page title="New event" width="form">
        <NoPermission />
      </Page>
    );
  }
  const data = await loadFormData(getDb(), access, null);
  return <EventForm {...data} newId={randomUUID()} />;
}
