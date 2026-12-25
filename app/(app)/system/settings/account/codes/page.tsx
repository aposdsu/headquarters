import { requireSystemPage } from "@/server/system-page-access";
import { MakeNewCodes } from "./make-new-codes";

// Settings › Your account › New backup codes.
export const instant = false;
export default async function NewCodesPage() {
  await requireSystemPage("/system/settings/account/codes");
  return <MakeNewCodes />;
}
