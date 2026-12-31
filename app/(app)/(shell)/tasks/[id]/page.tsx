import { notFound } from "next/navigation";
import { Page } from "../../../_shell/page-frame";
import { NeedsJavaScript } from "../needs-javascript";
import { taskPage } from "./task-body";

// A task's own page. Tasks opens the same body in a panel beside the list on
// tablet and desktop.
export const instant = false;

export default async function TaskPage({ params }: PageProps<"/tasks/[id]">) {
  const { id } = await params;
  const page = await taskPage(id);
  if (!page) notFound();
  return (
    <Page title={page.title} width="list">
      <NeedsJavaScript />
      {page.body}
    </Page>
  );
}
