import { CalendarRange } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { z } from "zod";
import { buttonClass } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { monthDay } from "@/lib/term-changes";
import { cn } from "@/lib/utils";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { notFoundOrKept } from "@/server/kept-page";
import { can, type Access } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import {
  loadTermReview,
  type CarryOver,
  type TermReview,
} from "@/server/term-review";
import { loadToDo, type ToDo } from "@/server/term-to-do";
import { NoPermission } from "../../../../frame";
import {
  GrantsBox,
  PositionsBox,
  RequirementsBox,
  StatusesBox,
  type Ticks,
} from "./boxes";
import { KeptPage } from "@/components/kept-page";
import { StartDayNote } from "../../../../../requirements/start-day-note";
import { ReviewForm } from "./review-form";
import { ToDoBox } from "./to-do";
import { introLine, movedLine, startedLine } from "./time-words";
import { leftAloneLine, savedLine } from "./words";

// Settings › Chapter › Terms › what carries over to a term: a review before it
// starts, and a record of it afterwards.
export const instant = false;
export default async function StartPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  await requireFeature("chapter-setup");
  await requireFeature("start-a-term");
  const { id } = await params;
  const access = await getRequestAccess();
  if (!access || !can(access, "change-chapter-settings")) {
    return (
      <KeptPage lost="not-allowed">
        <NoPermission />
      </KeptPage>
    );
  }
  if (!z.uuid().safeParse(id).success) notFound();
  const db = getDb();
  const [review, { timeZone }] = await Promise.all([
    loadTermReview(db, id),
    getChapterSettings(db),
  ]);
  if (review.state === "none") return notFoundOrKept();
  return <KeptPage>{await showTerm(review, access, timeZone)}</KeptPage>;
}

async function showTerm(
  review: Exclude<TermReview, { state: "none" }>,
  access: Access,
  timeZone: string,
): Promise<ReactNode> {
  const db = getDb();
  if (review.state === "another-first") {
    const { term, first } = review;
    return (
      <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
        <CalendarRange aria-hidden className="size-6 text-fg-muted" />
        <p className="text-base leading-6 font-semibold">
          {`${first.name} starts first`}
        </p>
        <p className="text-fg-muted">
          {`What carries over to ${term.name} shows here once ${first.name} has started, on ${monthDay(first.startsOn)}.`}
        </p>
      </div>
    );
  }
  if (review.state === "left-alone") {
    const { term, because, begun } = review;
    return (
      <Record
        title={`What ${begun ? "carried" : "carries"} over to ${term.name}`}
        line={leftAloneLine(term, because, begun)}
      >
        <ToDoBox
          title="Set it up"
          rows={await loadToDo(db, access, term, "left-alone")}
        />
      </Record>
    );
  }
  const { carryOver } = review;
  if (carryOver.started) {
    return (
      <Started
        carryOver={carryOver}
        line={startedLine(carryOver, timeZone)}
        toDo={await loadToDo(db, access, carryOver.term, "started")}
      />
    );
  }
  return (
    <ReviewForm
      // Loading the latest after someone else saved starts from their ticks.
      key={`${carryOver.from.id} ${carryOver.saved?.at.getTime()}`}
      carryOver={carryOver}
      can={{
        positions: can(access, "manage-groups-and-positions"),
        grants: can(access, "change-permissions"),
        requirements: can(access, "set-requirements"),
      }}
      intro={introLine(carryOver, timeZone)}
      startDay={<StartDayNote termId={carryOver.term.id} className="mt-4" />}
      moved={
        carryOver.requirementsMoved ? movedLine(carryOver, timeZone) : null
      }
      savedToast={savedLine(carryOver)}
    />
  );
}

function Record({
  title,
  line,
  children,
}: {
  title: string;
  line: string;
  children: ReactNode;
}) {
  return (
    <div>
      <h3 className="text-base leading-6 font-semibold">{title}</h3>
      <p className={cn("text-fg-muted", TYPE.small)}>{line}</p>
      <div className="mt-4 flex flex-col gap-4">{children}</div>
    </div>
  );
}

/** What was kept when the term started, with nothing to change. */
function Started({
  carryOver,
  line,
  toDo,
}: {
  carryOver: CarryOver;
  line: string;
  toDo: ToDo[];
}) {
  const { term, reviewed } = carryOver;
  const ticks: Ticks = { isTicked: (_key, carry) => carry };
  return (
    <Record title={`What carried over to ${term.name}`} line={line}>
      {!reviewed && (
        <Flash
          variant="attention"
          action={
            <Link
              href={`/groups/assign?term=${term.id}`}
              className={buttonClass("default", "small")}
            >
              Assign positions
            </Link>
          }
        >
          <span className="block">
            Nobody reviewed this, so last term&apos;s officers carried on.
          </span>
          <span className="block">
            Someone who should have left may still have a position.
          </span>
        </Flash>
      )}
      <ToDoBox title="Left to do" rows={toDo} />
      <PositionsBox carryOver={carryOver} ticks={ticks} />
      <GrantsBox carryOver={carryOver} ticks={ticks} />
      <RequirementsBox carryOver={carryOver} ticks={ticks} />
      <StatusesBox carryOver={carryOver} />
    </Record>
  );
}
