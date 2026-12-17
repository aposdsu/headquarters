import { redirect } from "next/navigation";
import { requireFeature } from "@/server/features/page";

// /calendar opens the Events page, which picks the member's last calendar
// view for their kind of screen.
export default async function CalendarPage() {
  await requireFeature("month-calendar");
  redirect("/events");
}
