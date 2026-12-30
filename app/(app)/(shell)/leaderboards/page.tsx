import { ListOrdered } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { getDb } from "@/server/db";
import { listMoneyTerms, type MoneyTerm } from "@/server/dues";
import { featureShown, requireFeature } from "@/server/features/page";
import {
  leaderboardRequirements,
  leaderboardTasks,
  loadLeaderboards,
} from "@/server/leaderboard";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { termForToday } from "@/server/terms";
import { Page } from "../../_shell/page-frame";
import { PeriodTitle } from "../money/period";
import { Board } from "./board";

// Leaderboards: a tab per requirement, each ranking every member by the credit
// they have this term. The term (?term=spring-2027) and requirement
// (?requirement=) are in the address so Back and shared links keep them. Past
// terms' boards are only ever read.
export const instant = false;

type Props = {
  searchParams: Promise<{
    term?: string;
    requirement?: string;
    task?: string;
  }>;
};

export default async function LeaderboardsPage({ searchParams }: Props) {
  await requireFeature("leaderboards");
  const db = getDb();
  const [
    { term: asked, requirement: askedRequirement, task: askedTask },
    terms,
    today,
    access,
  ] = await Promise.all([
    searchParams,
    listMoneyTerms(db),
    termForToday(db),
    getRequestAccess(),
  ]);
  const term =
    terms.find((t) => t.slug === asked) ??
    terms.find((t) => t.id === today?.id) ??
    terms.at(-1);
  const requirements = term ? await leaderboardRequirements(db, term.id) : [];
  if (!term || requirements.length === 0) {
    return (
      <Page title="Leaderboards" width="list" period={period(terms, term)}>
        <Empty canAdd={Boolean(access && can(access, "set-requirements"))} />
      </Page>
    );
  }
  const [boards, taskBoards] = await Promise.all([
    loadLeaderboards(db, term.id, requirements),
    (await featureShown("tasks")) ? leaderboardTasks(db, term.id) : [],
  ]);
  const first =
    requirements.find((r) => r.id === askedRequirement) ?? requirements[0]!;
  return (
    <Board
      period={period(terms, term)}
      boards={requirements.map((r) => ({
        id: r.id,
        name: r.name,
        kind: r.kind,
        members: boards.get(r.id) ?? [],
      }))}
      tasks={taskBoards}
      firstId={first.id}
      firstTaskId={taskBoards.find((t) => t.id === askedTask)?.id ?? null}
      viewerId={access?.memberId ?? null}
    />
  );
}

function period(terms: MoneyTerm[], term: MoneyTerm | undefined) {
  return (
    term && (
      <PeriodTitle
        terms={terms}
        term={term}
        href={(t) => `/leaderboards?term=${t.slug}`}
      />
    )
  );
}

/** Empty state for a whole page: icon, title, one sentence, at most one button. */
function Empty({ canAdd }: { canAdd: boolean }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
      <ListOrdered aria-hidden className="size-6 text-fg-muted" />
      <h2 className="text-base leading-6 font-semibold">No leaderboards yet</h2>
      <p className="text-fg-muted">
        A leaderboard shows for each requirement once officers add one.
      </p>
      {canAdd && (
        <Link
          href="/requirements/new"
          className={buttonClass("default", "control", "mt-2")}
        >
          Add a requirement
        </Link>
      )}
    </div>
  );
}
