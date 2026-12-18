import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { listMoneyTerms, loadDuesAndFees } from "@/server/dues";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../../../_shell/page-frame";
import { NoPermission } from "../../../settings/frame";
import { DuesForm } from "./dues-form";
import { NeedsJavaScript } from "../../needs-javascript";

// Setting a term's dues: one due date, and what each account type owes.
export const instant = false;

type Props = { params: Promise<{ term: string }> };

export default async function SetDuesPage({ params }: Props) {
  await requireFeature("dues");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-dues-and-fees")) {
    return (
      <Page title="Set dues" width="form">
        <NoPermission />
      </Page>
    );
  }
  const [{ term: slug }, terms] = await Promise.all([
    params,
    listMoneyTerms(getDb()),
  ]);
  const term = terms.find((t) => t.slug === slug);
  if (!term) notFound();
  const { dueOn, types } = await loadDuesAndFees(getDb(), term.id);
  return (
    <Page title={`${term.name} dues`} width="form">
      <NeedsJavaScript />
      <DuesForm
        term={{ id: term.id, name: term.name, slug: term.slug }}
        dueOn={dueOn}
        types={types.map((t) => ({
          id: t.id,
          name: t.name,
          plural: t.pluralName || t.name,
          members: t.members,
          cents: t.ownCents,
          buildsOnId: t.buildsOnId,
        }))}
      />
    </Page>
  );
}
