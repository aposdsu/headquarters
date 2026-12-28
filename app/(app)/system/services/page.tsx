import { SERVICES, SERVICE_SLUGS, serviceFor } from "@/server/services/list";
import { requireSystemPage } from "@/server/system-page-access";
import { loadServicesPage } from "./load";
import { ServicesView } from "./services-view";

// Every service the app runs on, read when the page opens.
export const instant = false;

export default async function ServicesPage() {
  await requireSystemPage("/system/services");
  const { last, accounts, timeZone } = await loadServicesPage(SERVICE_SLUGS);
  return (
    <ServicesView
      services={SERVICES.map((s) => serviceFor(s.slug))}
      last={last}
      accounts={accounts}
      timeZone={timeZone}
    />
  );
}
