import { NoPermission } from "../../../frame";
import { FieldForm } from "../field-form";
import { findRow, loadFieldsPage } from "../load";

// Settings › Chapter › Profile fields › one field's form.
export const instant = false;
export default async function ProfileFieldPage({
  params,
}: PageProps<"/settings/chapter/profile-fields/[id]">) {
  const page = await loadFieldsPage();
  if (!page) return <NoPermission />;
  const { id } = await params;
  const editing = findRow(page.rows, id);
  // Starts again from what's saved when that changes. A new answer changes
  // nothing in it.
  return (
    <FieldForm
      key={JSON.stringify({ ...editing, answerCount: null })}
      editing={editing}
      choices={page.choices}
    />
  );
}
