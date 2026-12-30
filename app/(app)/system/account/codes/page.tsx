import { Page } from "../../../_shell/page-frame";
import { requireSystemPage } from "@/server/system-page-access";
import { MakeNewCodes } from "./make-new-codes";

// Your account › New backup codes.
export const instant = false;
export default async function NewCodesPage() {
  await requireSystemPage();
  return (
    <Page title="New backup codes" width="form">
      <MakeNewCodes />
    </Page>
  );
}
