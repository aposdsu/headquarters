import { requireFeature } from "@/server/features/page";
import { getRequestAccess } from "@/server/request";
import { runsStore } from "@/server/store";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { ItemForm } from "../item-form";

// New item: the store manager adds something to the store.
export const instant = false;

export default async function NewStoreItemPage() {
  await requireFeature("store");
  const access = await getRequestAccess();
  return (
    <Page title="New item" width="form">
      {access && runsStore(access) ? (
        <ItemForm saved={null} />
      ) : (
        <NoPermission />
      )}
    </Page>
  );
}
