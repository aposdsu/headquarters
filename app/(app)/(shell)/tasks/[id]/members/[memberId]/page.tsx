import { notFound } from "next/navigation";
import { Page } from "../../../../../_shell/page-frame";
import { NoPermission } from "../../../../settings/frame";
import { NeedsJavaScript } from "../../../needs-javascript";
import { submissionPage } from "./submission-body";

// One member's answers to a task's form. Notifications opens the same body in
// a panel beside the list on tablet and desktop.
export const instant = false;

export default async function SubmissionPage({
  params,
}: PageProps<"/tasks/[id]/members/[memberId]">) {
  const { id, memberId } = await params;
  const page = await submissionPage(id, memberId);
  if (page === "no-permission") {
    return (
      <Page title="Answers" width="list">
        <NoPermission />
      </Page>
    );
  }
  if (!page) notFound();
  return (
    <Page title={page.title} width="list" backLabel={page.task}>
      <NeedsJavaScript />
      {page.body}
    </Page>
  );
}
