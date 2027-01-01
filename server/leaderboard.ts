import { and, eq, inArray, isNull } from "drizzle-orm";
import { audienceReader } from "./audience.ts";
import { getChapterSettings } from "./chapter-settings.ts";
import { formatChapterTime } from "./chapter-time.ts";
import { isOn } from "./features/check.ts";
import type { Access } from "./permissions/check.ts";
import type { BoardMember, TaskBoardMember } from "../lib/leaderboard.ts";
import { countCredits } from "./credit.ts";
import type { Database } from "./db/index.ts";
import {
  credits,
  memberAccountTypes,
  members,
  taskCompletions,
  tasks,
  terms,
} from "./db/schema.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { classStart } from "./members/pnm-class.ts";
import { loadDetails } from "./members/roster.ts";
import { listRequirements, type Requirement } from "./requirements.ts";
import { allIn } from "./in-turn.ts";
import { loadAudiences } from "./tasks.ts";

// A requirement's leaderboard for one term: every member of the chapter that
// term, with the credit that counts, worked out when the page loads. Ranking
// is in lib/leaderboard.ts, since the browser re-ranks as the filter changes.

/**
 * The requirements that get a tab, oldest first: all but percentage ones,
 * which count events attended rather than credit.
 */
// ponytail: percentage requirements get no board until attendance is counted.
export async function leaderboardRequirements(
  db: Database,
  termId: string,
): Promise<Requirement[]> {
  return (await listRequirements(db, termId)).filter(
    (r) => r.kind !== "percentage",
  );
}

/**
 * Every requirement's board for the term, by requirement id: everyone still
 * in the chapter who held an account type in the term, and anyone with credit
 * in it, each with this term's credit that counts (the cap on outside credit
 * applies). In no order: ranking is the caller's. They're all read at once so
 * the page can switch tabs without another trip to the server.
 */
export async function loadLeaderboards(
  db: Database,
  termId: string,
  requirements: readonly Requirement[],
): Promise<Map<string, BoardMember[]>> {
  const boards = new Map<string, BoardMember[]>();
  if (requirements.length === 0) return boards;
  const [held, given] = await allIn(db, [
    async () =>
      db
        .select({ memberId: memberAccountTypes.memberId })
        .from(memberAccountTypes)
        .where(eq(memberAccountTypes.termId, termId)),
    async () =>
      db
        .select({
          requirementId: credits.requirementId,
          memberId: credits.memberId,
          amount: credits.amount,
          createdAt: credits.createdAt,
          source: credits.source,
        })
        .from(credits)
        .where(
          and(
            inArray(
              credits.requirementId,
              requirements.map((r) => r.id),
            ),
            eq(credits.termId, termId),
          ),
        ),
  ]);
  const wanted = [...new Set([...held, ...given].map((row) => row.memberId))];
  const inChapter = wanted.length
    ? await db
        .select({ id: members.id })
        .from(members)
        .where(and(inArray(members.id, wanted), isNull(members.removedAt)))
    : [];
  const ids = inChapter.map((m) => m.id);
  const people = await loadPeople(db, ids);
  const heldIds = new Set(held.map((h) => h.memberId));
  for (const requirement of requirements) {
    const byMember = Map.groupBy(
      given.filter((c) => c.requirementId === requirement.id),
      (c) => c.memberId,
    );
    boards.set(
      requirement.id,
      people
        .filter((p) => heldIds.has(p.memberId) || byMember.has(p.memberId))
        .map((p) => ({
          ...p,
          credit: countCredits(
            (byMember.get(p.memberId) ?? []).map((c) => ({
              ...c,
              fromEvent: c.source !== "hand",
            })),
            requirement.cap,
          ).total,
        })),
    );
  }
  return boards;
}

/** Names, initials and PNM classes for these members, as a board shows them. */
async function loadPeople(
  db: Database,
  ids: string[],
): Promise<Omit<BoardMember, "credit">[]> {
  const [names, photos, details, allTerms] = await allIn(db, [
    async () => loadMemberNames(db, ids),
    async () => loadPhotoUrls(db, ids, "small"),
    async () => loadDetails(db, null, ids),
    async () =>
      db.select({ name: terms.name, startsOn: terms.startsOn }).from(terms),
  ]);
  const starts = new Map(allTerms.map((t) => [t.name, t.startsOn]));
  return ids.map((id) => {
    const pnmClass = details(id).pnmClass;
    return {
      memberId: id,
      name: names.get(id)?.name ?? "",
      initials: names.get(id)?.initials ?? "",
      photoUrl: photos.get(id) ?? null,
      pnmClass,
      classStart: (pnmClass && classStart(pnmClass, starts)) || "",
    };
  });
}

export type LeaderboardTask = { id: string; title: string; dueOn: string };

/**
 * The term's tasks that get a board, soonest due first: ones set for more than
 * one member. Tasks the app adds (dues, hand-overs) have none. None while
 * tasks are off for the reader.
 */
export async function leaderboardTasks(
  db: Database,
  termId: string,
  access: Access | null,
): Promise<(LeaderboardTask & { members: TaskBoardMember[] })[]> {
  if (!(await isOn(db, "tasks", access))) return [];
  const rows = await db
    .select({ id: tasks.id, title: tasks.title, dueOn: tasks.dueOn })
    .from(tasks)
    .where(and(eq(tasks.termId, termId), inArray(tasks.how, ["tick", "form"])));
  const [{ timeZone }, done] = await allIn(db, [
    async () => getChapterSettings(db),
    async () =>
      rows.length
        ? db
            .select()
            .from(taskCompletions)
            .where(
              inArray(
                taskCompletions.taskId,
                rows.map((r) => r.id),
              ),
            )
        : [],
  ]);
  const [audiences, reach] = await allIn(db, [
    async () =>
      loadAudiences(
        db,
        rows.map((r) => r.id),
      ),
    async () => audienceReader(db, termId),
  ]);
  const found = rows.map((task) => ({
    task,
    ids: reach(audiences.get(task.id)!),
  }));
  const people = await loadPeople(db, [
    ...new Set(found.flatMap((f) => f.ids)),
  ]);
  const doneAt = new Map(
    done.map((d) => [`${d.taskId}:${d.memberId}`, d.doneAt]),
  );
  const person = new Map(people.map((p) => [p.memberId, p]));
  return found
    .filter((f) => f.ids.length > 1)
    .sort(
      (a, b) =>
        a.task.dueOn.localeCompare(b.task.dueOn) ||
        a.task.title.localeCompare(b.task.title),
    )
    .map(({ task, ids }) => ({
      ...task,
      members: ids.flatMap((id) => {
        const p = person.get(id);
        if (!p) return [];
        const at = doneAt.get(`${task.id}:${id}`);
        return [
          {
            ...p,
            doneDay: at ? formatChapterTime(at, timeZone, "yyyy-MM-dd") : null,
            doneOn: at ? formatChapterTime(at, timeZone, "MMM d") : null,
          },
        ];
      }),
    }));
}
