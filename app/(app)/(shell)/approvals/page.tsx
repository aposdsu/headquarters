import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Flash } from "@/components/ui/flash";
import { timeAgo } from "@/lib/time-ago";
import { listApprovals, type ApprovalKind } from "@/server/approvals";
import { getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { now } from "@/server/clock";
import { getDb } from "@/server/db";
import { canSeeEvent, getEvent } from "@/server/events";
import { getRequestAccess } from "@/server/request";
import { Page } from "../../_shell/page-frame";
import { postPage } from "../blog/[id]/post-body";
import { closingPage } from "../events/[id]/close/close-data";
import { ClosingScreen } from "../events/[id]/close/closing-screen";
import { SuggestedEvent } from "../events/[id]/suggested-event";
import { TryAgain } from "../requirements/try-again";
import { submissionPage } from "../tasks/[id]/members/[memberId]/submission-body";
import { Approvals, type ApprovalBox, type OpenApproval } from "./queue";

// Approvals: everything waiting on the member's approval, by kind. On tablet
// and desktop a row opens its own page in the details panel.
export const instant = false;

const KIND_TEXT: Record<
  ApprovalKind,
  { title: string; empty: string; noun: string }
> = {
  "closed-events": {
    title: "Closed events",
    empty: "No closed events to approve.",
    noun: "closed events",
  },
  "suggested-events": {
    title: "Suggested events",
    empty: "No suggested events to approve.",
    noun: "suggested events",
  },
  "blog-posts": {
    title: "Blog posts",
    empty: "No blog posts to approve.",
    noun: "blog posts",
  },
  "form-answers": {
    title: "Form answers",
    empty: "No form answers to approve.",
    noun: "form answers",
  },
};

const UUID = /^[0-9a-f-]{36}$/i;

/** The page an open item shows in the panel; null when it isn't waiting. */
async function openItem(
  key: string,
  title: string,
  fullPage: string,
): Promise<OpenApproval | null> {
  const [kind, first, second] = key.split(":");
  const done = (body: React.ReactNode, heading = title): OpenApproval => ({
    key,
    title: heading,
    fullPage,
    body,
  });
  if (kind === "closed-events" && first) {
    const page = await closingPage(first);
    if (!page || "forbidden" in page) return null;
    return done(
      <ClosingScreen key={page.key} data={page.data} />,
      "Close event",
    );
  }
  if (kind === "suggested-events" && first) {
    const access = await getRequestAccess();
    const event = await getEvent(getDb(), first);
    if (!access || !event?.suggestion || !canSeeEvent(access, event)) {
      return null;
    }
    return done(<SuggestedEvent event={event} access={access} narrow />);
  }
  if (kind === "blog-posts" && first) {
    const page = await postPage(first, { narrow: true });
    return page && page !== "gone" ? done(page.body, page.title) : null;
  }
  if (kind === "form-answers" && first && second) {
    const page = await submissionPage(first, second, { narrow: true });
    return page && page !== "no-permission"
      ? done(page.body, page.title)
      : null;
  }
  return null;
}

export default async function ApprovalsPage({
  searchParams,
}: PageProps<"/approvals">) {
  await connection();
  const access = await getRequestAccess();
  if (!access) return null;
  const db = getDb();
  const { open: asked } = await searchParams;
  const [approvals, { timeZone, suggestingEvents }] = await Promise.all([
    listApprovals(db, access),
    getChapterSettings(db),
  ]);
  if (approvals.kinds.length === 0) notFound();
  const day = (d: Date) => formatChapterTime(d, timeZone, "EEE, MMM d");
  const today = now();

  const rows: Record<ApprovalKind, ApprovalBox["rows"]> = {
    "closed-events": approvals.closedEvents.map((e) => ({
      key: `closed-events:${e.id}`,
      href: `/events/${e.id}/close`,
      title: e.title,
      line: `Closed ${day(e.closedAt)} by ${e.closedBy} · ${e.approved} approved, ${e.rejected} rejected`,
      credit: e.credit,
    })),
    "suggested-events": approvals.suggestedEvents.map((e) => ({
      key: `suggested-events:${e.id}`,
      href: `/events/${e.id}`,
      title: e.title,
      line: [
        day(e.startsAt),
        !e.allDay && formatChapterTime(e.startsAt, timeZone, "h:mm a"),
        `Suggested by ${e.suggestedBy} ${timeAgo(e.suggestedAt, today)}`,
      ]
        .filter(Boolean)
        .join(" · "),
      credit: e.credit,
    })),
    "blog-posts": approvals.blogPosts.map((p) => ({
      key: `blog-posts:${p.id}`,
      href: `/blog/${p.id}`,
      title: p.title,
      line: p.changes
        ? `Changes to a published post · ${p.authorName} · ${day(p.submittedAt)}`
        : `${p.authorName} · submitted ${day(p.submittedAt)}`,
      avatar: { initials: p.initials ?? "", photoUrl: p.photoUrl },
    })),
    "form-answers": approvals.formAnswers.map((a) => ({
      key: `form-answers:${a.taskId}:${a.memberId}`,
      href: `/tasks/${a.taskId}/members/${a.memberId}`,
      title: a.name,
      line: `${a.task} · sent ${day(a.submittedAt)}`,
      avatar: { initials: a.initials, photoUrl: a.photoUrl },
    })),
  };
  const boxes: ApprovalBox[] = approvals.kinds.map((kind) => ({
    kind,
    title: KIND_TEXT[kind].title,
    empty: KIND_TEXT[kind].empty,
    rows: rows[kind],
    // What waits can still be approved or declined once suggesting is off.
    note:
      kind === "suggested-events" && !suggestingEvents
        ? "Suggesting is turned off, so no new ones come in. You can still approve or decline these."
        : undefined,
  }));

  // Only an item that is waiting opens; anything else opens nothing.
  const wanted =
    typeof asked === "string" &&
    asked.split(":").every((p) => UUID.test(p) || p in KIND_TEXT)
      ? asked
      : null;
  const item = wanted
    ? boxes.flatMap((b) => b.rows).find((r) => r.key === wanted)
    : undefined;
  const panel = item
    ? await openItem(item.key, item.title, item.href).catch(
        (): OpenApproval => ({
          key: item.key,
          title: item.title,
          fullPage: item.href,
          body: (
            <Flash variant="danger" action={<TryAgain />}>
              Couldn&rsquo;t load this item.
            </Flash>
          ),
        }),
      )
    : null;
  const nouns = approvals.kinds.map((k) => KIND_TEXT[k].noun);
  const list =
    nouns.length > 1
      ? `${nouns.slice(0, -1).join(", ")} and ${nouns.at(-1)}`
      : nouns[0]!;
  const emptyLine = `${list[0]!.toUpperCase()}${list.slice(1)} you can approve show here.`;
  return (
    <Page title="Approvals" width="full">
      <Approvals
        boxes={boxes}
        emptyLine={emptyLine}
        panel={panel}
        asked={wanted}
      />
    </Page>
  );
}
