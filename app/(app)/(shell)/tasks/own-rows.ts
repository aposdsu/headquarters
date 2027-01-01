import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { listEventsToClose } from "@/server/closing";
import { isOn } from "@/server/features/check";
import { can } from "@/server/permissions/check";
import type { EventToCloseRow } from "./events-to-close";
import { viewOwnTasks } from "@/server/actions/tasks";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { loadPositionNames } from "@/server/position-names";
import { getRequestAccess, getRequestActor } from "@/server/request";
import { loadTransition } from "@/server/transitions";
import { rowLine } from "./[id]/transition";
import type { TaskRowView } from "./task-list";
import { taskMeta } from "./words";

/** The signed-in member's task rows by tab, or null while tasks are off for them. */
export async function ownTaskRows(): Promise<Record<
  "todo" | "done" | "closed",
  TaskRowView[]
> | null> {
  const db = getDb();
  const actor = await getRequestActor();
  const [result, { timeZone }] = await Promise.all([
    viewOwnTasks(db, actor, {}),
    getChapterSettings(db),
  ]);
  if (!result.ok || !actor) return null;
  // A hand-over to do says what's next for this member after its due date.
  const handOvers = result.data.todo.filter((t) => t.how === "transition");
  const called = handOvers.length ? await loadPositionNames(db) : undefined;
  const next = new Map(
    await Promise.all(
      handOvers.map(async (t) => {
        const h = await loadTransition(db, { taskId: t.id }, called);
        return [t.id, h && rowLine(h, actor.memberId)] as const;
      }),
    ),
  );
  const view = (list: typeof result.data.todo) =>
    list.map((t) => ({
      id: t.id,
      title: t.title,
      meta: [taskMeta(t, timeZone), next.get(t.id)].filter(Boolean).join(" · "),
      auto: t.how === "dues" || t.event !== undefined,
      handOver: t.how === "transition",
      form: t.how === "form",
      answers: t.answers?.state,
      href: t.event?.href,
      state: t.state,
    }));
  return {
    todo: view(result.data.todo),
    done: view(result.data.done),
    closed: view(result.data.closed),
  };
}

const DAY = 24 * 60 * 60_000;

/**
 * The events this member can close, the one that ended longest ago first, or
 * null while events are off for them. `all` is whether they can close any
 * event, so Mine and All split the list.
 */
export async function ownEventsToClose(): Promise<{
  rows: EventToCloseRow[];
  all: boolean;
} | null> {
  const db = getDb();
  const access = await getRequestAccess();
  if (!access || !(await isOn(db, "events", access))) return null;
  const [{ toClose }, { timeZone }] = await Promise.all([
    listEventsToClose(db, access),
    getChapterSettings(db),
  ]);
  const today = now().getTime();
  return {
    all: can(access, "close-events"),
    rows: toClose.map((e) => {
      const waited = today - e.endsAt.getTime();
      return {
        id: e.id,
        title: e.title,
        mine: e.mine,
        // An event that ends at midnight ended the day before.
        ended: formatChapterTime(
          new Date(e.endsAt.getTime() - 1),
          timeZone,
          "EEE, MMM d",
        ),
        waitedDays: Math.floor(waited / DAY),
        // The chapter's goal is to close within a week.
        overdue: waited > 7 * DAY,
        onList: e.onList,
        sentAttendance: e.sentAttendance,
        credit: e.credit,
      };
    }),
  };
}
