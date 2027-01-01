import { notFound } from "next/navigation";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { NeedsJavaScript } from "../../needs-javascript";
import { accountPage } from "./account-body";

// A member's account, for the Treasurer. Notifications opens the same account
// in a panel beside the list on tablet and desktop.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

export default async function MemberAccountPage({ params }: Props) {
  const { id } = await params;
  const page = await accountPage(id);
  if (page === "no-permission") {
    return (
      <Page title="Money" width="list">
        <NoPermission />
      </Page>
    );
  }
  if (!page) notFound();
  return (
    <Page title={page.title} width="list">
      <NeedsJavaScript />
      {page.body}
    </Page>
  );
}
