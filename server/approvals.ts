import { and, asc, eq } from "drizzle-orm";
import { listWaiting } from "./blog/read.ts";
import { listEventsToClose, type CreditLabel } from "./closing.ts";
import type { Database } from "./db/index.ts";
import { members, taskSubmissions, tasks } from "./db/schema.ts";
import { allIn } from "./in-turn.ts";
import { isOn } from "./features/check.ts";
import { loadMemberNames } from "./members/name.ts";
import { loadPhotoUrls } from "./members/photos.ts";
import { can, editsACalendar, type Access } from "./permissions/check.ts";
import { listSuggestions } from "./suggestions.ts";

// Everything waiting on one member's approval, gathered for the Approvals
// page and its menu entry. Each kind shows only for someone who can approve
// it, and only while its feature is on.

export const APPROVAL_KINDS = [
  "closed-events",
  "suggested-events",
  "blog-posts",
  "form-answers",
] as const;
export type ApprovalKind = (typeof APPROVAL_KINDS)[number];

export type ClosedEventApproval = {
  id: string;
  title: string;
  closedAt: Date;
  closedBy: string;
  approved: number;
  rejected: number;
  credit: CreditLabel[];
};

export type SuggestedEventApproval = {
  id: string;
  title: string;
  startsAt: Date;
  allDay: boolean;
  suggestedAt: Date;
  suggestedBy: string;
  credit: CreditLabel[];
};

export type BlogPostApproval = {
  id: string;
  title: string;
  authorName: string;
  initials: string | null;
  photoUrl: string | null;
  submittedAt: Date;
  /** Changes to a post that's already published. */
  changes: boolean;
};

export type FormAnswersApproval = {
  /** The task's id and the sender's, which together name one submission. */
  taskId: string;
  memberId: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  task: string;
  submittedAt: Date;
};

export type Approvals = {
  /** The kinds this member can approve, in the page's order. */
  kinds: ApprovalKind[];
  closedEvents: ClosedEventApproval[];
  suggestedEvents: SuggestedEventApproval[];
  blogPosts: BlogPostApproval[];
  formAnswers: FormAnswersApproval[];
};

/** How many items wait in all, for the menu's counter. */
export function approvalCount(a: Approvals): number {
  return (
    a.closedEvents.length +
    a.suggestedEvents.length +
    a.blogPosts.length +
    a.formAnswers.length
  );
}

/** Submitted answers to forms this member is named to approve, the oldest first. */
async function listFormAnswers(
  db: Database,
  access: Access,
): Promise<FormAnswersApproval[]> {
  const rows = await db
    .select({
      taskId: taskSubmissions.taskId,
      memberId: taskSubmissions.memberId,
      submittedAt: taskSubmissions.submittedAt,
      task: tasks.title,
      deletedAt: members.deletedAt,
    })
    .from(taskSubmissions)
    .innerJoin(tasks, eq(tasks.id, taskSubmissions.taskId))
    .innerJoin(members, eq(members.id, taskSubmissions.memberId))
    .where(
      and(
        eq(taskSubmissions.state, "submitted"),
        eq(tasks.how, "form"),
        eq(tasks.approverMemberId, access.memberId),
      ),
    )
    .orderBy(asc(taskSubmissions.submittedAt));
  const live = rows.filter((r) => !r.deletedAt);
  if (!live.length) return [];
  const ids = [...new Set(live.map((r) => r.memberId))];
  const [names, photos] = await allIn(db, [
    () => loadMemberNames(db, ids),
    () => loadPhotoUrls(db, ids, "small"),
  ]);
  return live.flatMap((r) => {
    const who = names.get(r.memberId);
    return who
      ? [
          {
            taskId: r.taskId,
            memberId: r.memberId,
            name: who.name,
            initials: who.initials,
            photoUrl: photos.get(r.memberId) ?? null,
            task: r.task,
            submittedAt: r.submittedAt,
          },
        ]
      : [];
  });
}

/** What waits on this member, each kind only when they can approve it. */
export async function listApprovals(
  db: Database,
  access: Access,
): Promise<Approvals> {
  const [events, blog, forms] = await allIn(db, [
    () => isOn(db, "events", access),
    () => isOn(db, "blog", access),
    () => isOn(db, "form-builder", access),
  ]);
  const [closing, suggestions, posts, answers] = await allIn(db, [
    async () => (events ? await listEventsToClose(db, access) : null),
    async () => (events ? await listSuggestions(db, access) : []),
    async () =>
      blog && can(access, "publish-blog-posts") ? await listWaiting(db) : [],
    async () =>
      forms && can(access, "approve-form-answers")
        ? await listFormAnswers(db, access)
        : [],
  ]);
  const closedEvents = closing?.toApprove ?? [];
  const result: Approvals = {
    kinds: [],
    closedEvents,
    suggestedEvents: suggestions,
    blogPosts: posts.map((p) => ({
      id: p.id,
      title: p.title,
      authorName: p.author.name,
      initials: p.author.initials,
      photoUrl: p.author.photoUrl,
      submittedAt: new Date(p.at),
      changes: p.changes,
    })),
    formAnswers: answers,
  };
  // A kind is there while the member can approve it, even with none waiting.
  if (events && (can(access, "close-events") || closedEvents.length > 0)) {
    result.kinds.push("closed-events");
  }
  if (
    events &&
    (can(access, "edit-all-calendars") ||
      editsACalendar(access) ||
      suggestions.length)
  ) {
    result.kinds.push("suggested-events");
  }
  if (blog && can(access, "publish-blog-posts"))
    result.kinds.push("blog-posts");
  if (forms && can(access, "approve-form-answers")) {
    result.kinds.push("form-answers");
  }
  return result;
}
