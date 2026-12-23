import { requireSystemPage } from "@/server/system-page-access";
import { Page } from "../../_shell/page-frame";
import { ErrorButtons } from "./error-buttons";

// Throws each kind of error on purpose, so the system admin can check that
// error tracking on the live site receives them all. Nothing links here.
export const instant = false;
export default async function ErrorCheckPage() {
  await requireSystemPage("/system/error-check");
  return (
    <Page title="Error check" width="reading">
      <ErrorButtons />
    </Page>
  );
}
