import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { getStoreItem, runsStore } from "@/server/store";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { ItemForm } from "../../item-form";

// Editing an item: the same form as New item, titled with its name.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EditStoreItemPage({ params }: Props) {
  await requireFeature("store");
  const [{ id }, access] = await Promise.all([params, getRequestAccess()]);
  if (!access || !UUID.test(id)) notFound();
  if (!runsStore(access)) {
    return (
      <Page title="Store" width="form">
        <NoPermission />
      </Page>
    );
  }
  const item = await getStoreItem(getDb(), { memberId: access.memberId }, id);
  if (!item) notFound();
  return (
    <Page title={item.name} width="form">
      <ItemForm saved={item} />
    </Page>
  );
}
