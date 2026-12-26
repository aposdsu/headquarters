import { requestVisit, requireSystemPage } from "@/server/system-page-access";
import { YourName } from "./your-name";

// The system admin's own account: the name they show by.
export const instant = false;
export default async function YourAccountPage() {
  await requireSystemPage("/system/settings/account");
  const { firstName, lastName } = await requestVisit();
  return (
    <YourName
      saved={{ firstName: firstName ?? "", lastName: lastName ?? "" }}
    />
  );
}
