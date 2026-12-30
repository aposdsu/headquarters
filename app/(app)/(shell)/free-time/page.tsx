import { Calendar, Info, Lock, Users } from "lucide-react";
import { Suspense } from "react";
import { HeatMap, HeatMapEmpty, HeatMapSkeleton } from "@/components/heat-map";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import {
  findsFreeTime,
  getFreeTime,
  loadChoices,
  weekRange,
  type Audience,
} from "@/server/free-time";
import { getRequestActor } from "@/server/request";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { NoPermission } from "../settings/frame";
import { WhoPicker } from "./who-picker";

// Free time: how many people are free at each time, behind
// `calendar-reading`, for people who can edit a calendar. Counts only.
export const instant = false;

type Params = Record<string, string | string[] | undefined>;
type Props = { searchParams: Promise<Params> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Ids from `?name=a&name=b` or `?name=a,b`; anything that isn't an id is dropped. */
function idsOf(value: string | string[] | undefined): string[] {
  const all = [value ?? []].flat().flatMap((v) => v.split(","));
  return [...new Set(all.map((v) => v.trim()).filter((v) => UUID.test(v)))];
}

export default async function FreeTimePage({ searchParams }: Props) {
  await requireFeature("calendar-reading");
  return (
    <Page title="Free time" width="full">
      <Suspense fallback={<HeatMapSkeleton />}>
        <FreeTimeBody searchParams={searchParams} />
      </Suspense>
    </Page>
  );
}

async function FreeTimeBody({ searchParams }: Props) {
  const access = await getRequestAccess();
  if (!access || !(await findsFreeTime(getDb(), access))) {
    return <NoPermission />;
  }
  const params = await searchParams;
  const audience: Audience = {
    accountTypeIds: idsOf(params.accountTypes),
    groupIds: idsOf(params.groups),
    positionIds: idsOf(params.positions),
  };
  const chosen =
    audience.accountTypeIds.length +
    audience.groupIds.length +
    audience.positionIds.length;
  const db = getDb();
  const choices = await loadChoices(db);
  const week = typeof params.week === "string" ? params.week : undefined;
  const range = await weekRange(
    db,
    week && /^\d{4}-\d{2}-\d{2}$/.test(week) ? week : undefined,
  );
  const actor = await getRequestActor();
  const result = chosen
    ? await getFreeTime(db, actor, { ...audience, weekStart: range.weekStart })
    : null;
  if (result && !result.ok)
    throw new Error(`Free time failed: ${result.error}`);
  const answer = result?.ok ? result.data : null;
  const data = answer && {
    ...range,
    connected: answer.connected,
    cells: answer.cells,
    total: answer.members,
  };

  const query = new URLSearchParams();
  for (const id of audience.accountTypeIds) query.append("accountTypes", id);
  for (const id of audience.groupIds) query.append("groups", id);
  for (const id of audience.positionIds) query.append("positions", id);
  const weekHref = (w: string) => {
    const q = new URLSearchParams(query);
    q.set("week", w);
    return `/free-time?${q}`;
  };

  return (
    <div className="flex flex-col gap-4">
      <p className="text-fg-muted">
        How many people are free at each time, from those who connected Google
        Calendar.
      </p>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="flex min-w-0 flex-col gap-4">
          <WhoPicker
            week={week ?? null}
            choices={choices}
            audience={audience}
            summary={
              answer
                ? `${answer.members} ${answer.members === 1 ? "person" : "people"}`
                : null
            }
          />
          {!data ? (
            <HeatMapEmpty range={range} weekHref={weekHref} label="Free time">
              <p className="p-4 text-center text-fg-muted">
                Choose who to see when they&apos;re free.
              </p>
            </HeatMapEmpty>
          ) : data.connected === 0 ? (
            <HeatMapEmpty range={range} weekHref={weekHref} label="Free time">
              <div className="flex flex-col items-center gap-2 p-8 text-center">
                <Calendar aria-hidden className="size-6 text-fg-muted" />
                <p className="text-base leading-6 font-semibold">
                  No calendars connected
                </p>
                <p className="text-fg-muted">
                  {data.total === 1
                    ? "That member hasn’t connected Google Calendar. The map shows as soon as they do."
                    : `None of these ${data.total} members have connected Google Calendar. The map shows as soon as one does.`}
                </p>
              </div>
            </HeatMapEmpty>
          ) : (
            <>
              <HeatMap data={data} weekHref={weekHref} label="Free time" />
              <div className="flex flex-col gap-2 text-[0.8125rem] leading-4.5 text-fg-muted md:text-sm md:leading-5 lg:text-xs lg:leading-4.5">
                <p className="flex items-start gap-2">
                  <Info aria-hidden className="mt-0.5 size-4 shrink-0" />
                  <span>
                    <b className="font-semibold text-fg-default">
                      {data.connected} of {data.total}
                    </b>{" "}
                    {data.connected === 1 ? "has" : "have"} connected Google
                    Calendar. You see how many are free, never who.
                  </span>
                </p>
                <p>Shows 7:00 AM to 11:00 PM. The app looks 8 weeks ahead.</p>
              </div>
            </>
          )}
        </div>
        {data && data.connected > 0 && (
          <aside className="hidden overflow-hidden rounded-md border border-border-default lg:block">
            <h2 className="border-b border-border-default bg-canvas-subtle px-4 py-3 text-base leading-6 font-semibold">
              About these counts
            </h2>
            <ul className="divide-y divide-border-muted">
              <Fact
                icon={<Users aria-hidden />}
                title={`${data.connected} of ${data.total} ${data.connected === 1 ? "has" : "have"} connected Google Calendar`}
              >
                Counts come only from them.
              </Fact>
              <Fact
                icon={<Lock aria-hidden />}
                title="How many are free, never who"
              >
                Names and event details never show here.
              </Fact>
              <Fact icon={<Calendar aria-hidden />} title="Busy times only">
                From the calendars each member chose to show, for the next 8
                weeks.
              </Fact>
            </ul>
          </aside>
        )}
      </div>
    </div>
  );
}

function Fact({
  icon,
  title,
  children,
}: {
  icon: React.ReactNode;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <li className="flex gap-3 px-4 py-3 [&_svg]:mt-0.5 [&_svg]:size-4 [&_svg]:shrink-0 [&_svg]:text-fg-muted">
      {icon}
      <div>
        <p className="font-medium">{title}</p>
        <p className="text-fg-muted">{children}</p>
      </div>
    </li>
  );
}
