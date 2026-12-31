import { notFound } from "next/navigation";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { closingPage } from "./close-data";
import { ClosingScreen } from "./closing-screen";

// Closing an event: the closer decides who attended, one list for everyone
// signed up or checked in, then closes it. While the chapter asks for a
// second approval, the organiser or someone else who can close events
// approves it here too. The closing queue opens the same screen in a panel
// beside the list on tablet and desktop.
export const instant = false;

export default async function CloseEventPage({
  params,
}: PageProps<"/events/[id]/close">) {
  const { id } = await params;
  const page = await closingPage(id);
  if (!page) notFound();
  if ("forbidden" in page) {
    return (
      <Page title={page.forbidden} width="full">
        <NoPermission />
      </Page>
    );
  }
  return <ClosingScreen key={page.key} data={page.data} />;
}
