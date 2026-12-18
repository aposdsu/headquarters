import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { getStoreItem, runsStore } from "@/server/store";
import { Page } from "../../../_shell/page-frame";
import { ItemView } from "./item-view";

// One item: its photo, price and description, and ordering it in a size.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function StoreItemPage({ params }: Props) {
  await requireFeature("store");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!access || !UUID.test(id)) notFound();
  const item = await getStoreItem(getDb(), { memberId: access.memberId }, id);
  if (!item) notFound();
  return (
    <Page title={item.name} width="list" titleInContent>
      <ItemView
        item={{
          id: item.id,
          name: item.name,
          description: item.description,
          hidden: item.hidden,
          photoUrl: item.photoUrl,
          sizes: item.sizes,
        }}
        canEdit={runsStore(access)}
      />
    </Page>
  );
}
