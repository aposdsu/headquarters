import { notFound, redirect } from "next/navigation";
import { Page } from "../../../_shell/page-frame";
import { eventPage } from "./event-body";
import { SuggestedEvent } from "./suggested-event";

// An event's page. Notifications opens the same page in a panel beside the
// list on tablet and desktop.
export const instant = false;

export default async function EventPage({
  params,
  searchParams,
}: PageProps<"/events/[id]">) {
  const [{ id }, { suggestion }] = await Promise.all([params, searchParams]);
  const page = await eventPage(id, { nextSuggestion: suggestion === "next" });
  // An event the member may not see answers as if it didn't exist.
  if (!page) notFound();
  if (page.kind === "redirect") redirect(page.to);
  if (page.kind === "suggestion") {
    return <SuggestedEvent event={page.event} access={page.access} />;
  }
  return (
    <Page title={page.title} width="list" sub={page.sub}>
      {page.body}
      {/* The sticky bar's room at the end of the page. */}
      {page.bar && <div aria-hidden className="h-17.25 lg:hidden" />}
    </Page>
  );
}
