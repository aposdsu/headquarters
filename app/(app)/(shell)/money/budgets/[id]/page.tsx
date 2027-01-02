import { isUuid } from "@/lib/uuid";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getBudget, isPresident, listBudgets } from "@/server/budgets";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { requireFeature } from "@/server/features/page";
import { listCategories } from "@/server/ledger";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../../../_shell/page-frame";
import { DetailGrid } from "../../../groups/parts";
import { NeedsJavaScript } from "../../needs-javascript";
import { BudgetBar, BudgetLabel } from "../bar";
import { budgetChoices } from "../choices";
import { seenBy } from "../seen-by";
import { BudgetDelete, BudgetSide, SeenByLine } from "./side";
import { Spending } from "./spending";

// One budget: what's spent of it and on what. Whoever keeps the ledger
// records spending, edits, deletes and chooses who sees it; the President
// chooses who sees it too; anyone else it reaches reads it.
export const instant = false;

type Props = { params: Promise<{ id: string }> };

export default async function BudgetPage({ params }: Props) {
  await requireFeature("ledger");
  const access = await getRequestAccess();
  const { id } = await params;
  if (!access || !isUuid(id)) notFound();
  const db = getDb();
  // A budget this member may not see reads the same as one that isn't there.
  const budget = await getBudget(db, access, id);
  if (!budget) notFound();
  const keeps = can(access, "manage-the-ledger");
  const shares = keeps || (await isPresident(db, access.memberId));
  const choices = shares ? await budgetChoices(db, access) : null;
  const holderLink =
    can(access, "manage-groups-and-positions") &&
    (await isOn(db, "groups-and-positions", access))
      ? budget.groupId
        ? `/groups/${budget.groupId}`
        : `/groups?position=${budget.positionId}`
      : null;
  const extra = keeps
    ? await Promise.all([
        listCategories(db),
        getChapterSettings(db),
        termForToday(db).then((term) =>
          term ? listBudgets(db, access, term.id) : [],
        ),
      ])
    : null;
  const [categories, settings, current] = extra ?? [];
  const today = settings ? chapterToday(settings.timeZone) : "";
  // This term's budgets, and this one when it's from another term.
  const options = current
    ? current.some((b) => b.id === budget.id)
      ? current
      : [budget, ...current]
    : [];

  const edited = {
    id: budget.id,
    name: budget.name,
    cents: budget.cents,
    kind: budget.kind,
    termName: budget.term.name,
    holdersCanSee: budget.holdersCanSee,
    execBoardCanSee: budget.execBoardCanSee,
    groupIds: budget.groupIds,
    memberIds: budget.memberIds,
  };
  const seen = seenBy(edited);
  const holder = budget.kind === "group" ? "Group" : "Position";

  return (
    <Page title={budget.name} width="list">
      <NeedsJavaScript />
      <DetailGrid
        head={
          <>
            <p className="text-fg-muted">
              {holderLink ? (
                // The title above has the budget's name.
                <Link
                  href={holderLink}
                  aria-label={`${holder}, ${budget.name}`}
                  className="text-link underline"
                >
                  {holder}
                </Link>
              ) : (
                holder
              )}{" "}
              · {budget.term.name} budget
            </p>
            {choices && <SeenByLine budget={edited} choices={choices} />}
            {!choices && (
              <p className="text-fg-muted md:hidden">Visible to {seen}</p>
            )}
            <div>
              <BudgetLabel budget={budget} />
            </div>
          </>
        }
        side={
          <BudgetSide
            budget={edited}
            spentCents={budget.spentCents}
            choices={choices}
            keeps={
              keeps
                ? {
                    termId: budget.termId,
                    categories: categories!,
                    today,
                    options,
                  }
                : null
            }
          />
        }
        main={
          <>
            <section
              aria-label="Spent"
              className="rounded-md border border-border-default bg-canvas px-4 pt-1 pb-3"
            >
              <BudgetBar budget={budget} />
            </section>
            <Spending
              entries={budget.entries}
              budgetId={budget.id}
              keeps={keeps ? { categories: categories!, today, options } : null}
            />
          </>
        }
        remove={
          keeps ? (
            <BudgetDelete
              id={budget.id}
              name={budget.name}
              entries={budget.entries.length}
            />
          ) : undefined
        }
      />
    </Page>
  );
}
