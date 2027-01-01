import { notFound } from "next/navigation";
import { Page } from "../../../../_shell/page-frame";
import { orderPage } from "./order-body";

// One order. Notifications opens the same order in a panel beside the list on
// tablet and desktop.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

export default async function StoreOrderPage({ params }: Props) {
  const { id } = await params;
  const page = await orderPage(id);
  if (!page) notFound();
  return (
    <Page title={page.title} width="list" titleInContent>
      {page.body}
    </Page>
  );
}
