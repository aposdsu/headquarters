import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { groupEmailForm } from "@/server/group-email";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { EmailForm } from "./email-form";

// New email: write one email to a chosen group.
export const instant = false;

export default async function NewGroupEmailPage() {
  await requireFeature("group-email");
  const access = await getRequestAccess();
  if (!access || !can(access, "email-a-group")) {
    return (
      <Page title="New email" width="form">
        <NoPermission />
      </Page>
    );
  }
  return (
    <EmailForm
      data={await groupEmailForm(getDb(), access)}
      memberId={access.memberId}
    />
  );
}
