import { NoPermission } from "../../../frame";
import { FieldForm } from "../field-form";
import { loadFieldsPage } from "../load";

// Settings › Chapter › Profile fields › New field.
export const instant = false;
export default async function NewProfileFieldPage() {
  const page = await loadFieldsPage();
  if (!page) return <NoPermission />;
  return <FieldForm editing={null} choices={page.choices} />;
}
