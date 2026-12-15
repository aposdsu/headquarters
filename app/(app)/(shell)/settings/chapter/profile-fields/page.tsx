import { NoPermission } from "../../frame";
import { FieldsList } from "./fields-list";
import { loadFieldsPage } from "./load";

// Settings › Chapter › Profile fields.
export const instant = false;
export default async function ProfileFieldsPage() {
  const page = await loadFieldsPage();
  if (!page) return <NoPermission />;
  return <FieldsList rows={page.rows} />;
}
