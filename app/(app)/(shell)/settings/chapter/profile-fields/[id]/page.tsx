import { KeptPage } from "@/components/kept-page";
import { notFoundOrKept } from "@/server/kept-page";
import { NoPermission } from "../../../frame";
import { FieldForm } from "../field-form";
import { loadFieldsPage } from "../load";

// Settings › Chapter › Profile fields › one field's form.
export const instant = false;
export default async function ProfileFieldPage({
  params,
}: PageProps<"/settings/chapter/profile-fields/[id]">) {
  const page = await loadFieldsPage();
  if (!page) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  const { id } = await params;
  const editing = page.rows.find((r) => r.id === id);
  if (!editing) return notFoundOrKept();
  // Starts again from what's saved when that changes. A new answer changes
  // nothing in it.
  const version = JSON.stringify({ ...editing, answerCount: null });
  return (
    <KeptPage version={version}>
      <FieldForm key={version} editing={editing} choices={page.choices} />
    </KeptPage>
  );
}
