import { notFound } from "next/navigation";
import {
  isServiceSlug,
  repositoryLink,
  serviceFor,
} from "@/server/services/list";
import { requireSystemPage } from "@/server/system-page-access";
import { loadServicesPage } from "../load";
import { ServiceView } from "./service-view";

// One service: how it's doing, what it did lately, and what someone needs
// when it breaks. Read when the page opens.
export const instant = false;

export default async function ServicePage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  await requireSystemPage("/system/services/[slug]");
  const { slug } = await params;
  if (!isServiceSlug(slug)) notFound();
  const service = serviceFor(slug);
  const { last, accounts, timeZone } = await loadServicesPage([slug]);
  return (
    <ServiceView
      service={service}
      guide={repositoryLink(service.guide)}
      last={last[slug]}
      account={accounts[slug]}
      timeZone={timeZone}
    />
  );
}
