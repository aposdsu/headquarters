import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { closingPage } from "../events/[id]/close/close-data";
import { eventPage } from "../events/[id]/event-body";
import { SuggestedEvent } from "../events/[id]/suggested-event";
import { ClosingScreen } from "../events/[id]/close/closing-screen";
import { postPage } from "../blog/[id]/post-body";
import { PostNotFoundBox } from "../blog/post-not-found";
import { loadReport } from "../message-reports/[id]/load";
import { Report } from "../message-reports/[id]/report";
import { accountPage } from "../money/members/[id]/account-body";
import { NoPermission } from "../settings/frame";
import { orderPage } from "../store/orders/[id]/order-body";
import { submissionPage } from "../tasks/[id]/members/[memberId]/submission-body";
import { taskPage } from "../tasks/[id]/task-body";
import type { PanelTarget } from "./panel-target";

/** The panel's title when its record can't be shown. */
export const PANEL_TITLE: Record<PanelTarget["kind"], string> = {
  event: "Event",
  task: "Task",
  submission: "Answers",
  close: "Close event",
  post: "Post",
  order: "Order",
  account: "Money",
  report: "Message report",
};

/** What the panel says it couldn't load. */
export const PANEL_THING: Record<PanelTarget["kind"], string> = {
  event: "event",
  task: "task",
  submission: "submission",
  close: "event",
  post: "post",
  order: "order",
  account: "account",
  report: "report",
};

/** The same words as the app's own page for something gone. */
function NoLongerAvailable() {
  return (
    <div className="flex flex-col items-start gap-1">
      <p className="font-semibold">This is no longer available</p>
      <p className="text-fg-muted">
        It may have been deleted, or you may not have access.
      </p>
    </div>
  );
}

function ReportGone() {
  return (
    <div className="flex flex-col items-start gap-3">
      <p>This report doesn&rsquo;t exist or was deleted.</p>
      <Link href="/message-reports" className={buttonClass()}>
        Back to Message reports
      </Link>
    </div>
  );
}

/**
 * A notification's record, for the details panel: its page's body arranged
 * as on phones, under the title the page has. One that can't be shown says
 * why, as its page would.
 */
export async function panelBody(
  target: PanelTarget,
): Promise<{ title: string; body: ReactNode }> {
  const gone = { title: PANEL_TITLE[target.kind], body: <NoLongerAvailable /> };
  const narrow = { narrow: true };
  switch (target.kind) {
    case "event": {
      const page = await eventPage(target.id);
      if (!page || page.kind === "redirect") return gone;
      if (page.kind === "suggestion") {
        return {
          title: page.event.title,
          body: (
            <SuggestedEvent event={page.event} access={page.access} narrow />
          ),
        };
      }
      return {
        title: page.title,
        body: (
          <>
            {page.sub && <p className="mb-4 text-fg-muted">{page.sub}</p>}
            {page.body}
          </>
        ),
      };
    }
    case "task":
      return (await taskPage(target.id, narrow)) ?? gone;
    case "submission": {
      const page = await submissionPage(target.taskId, target.memberId, narrow);
      if (page === "no-permission") return { ...gone, body: <NoPermission /> };
      return page ?? gone;
    }
    case "close": {
      const page = await closingPage(target.eventId);
      if (!page) return gone;
      if ("forbidden" in page) return { ...gone, body: <NoPermission /> };
      // The line under the title names the event.
      return {
        title: PANEL_TITLE.close,
        body: <ClosingScreen key={page.key} data={page.data} />,
      };
    }
    case "post": {
      const page = await postPage(target.id, narrow);
      if (page === "gone") return { ...gone, body: <PostNotFoundBox /> };
      return page
        ? { title: page.title || "Untitled post", body: page.body }
        : gone;
    }
    case "order":
      return (await orderPage(target.id, narrow)) ?? gone;
    case "account": {
      const page = await accountPage(target.id, narrow);
      if (page === "no-permission") return { ...gone, body: <NoPermission /> };
      return page ?? gone;
    }
    case "report": {
      const report = await loadReport(target.id);
      if (!report) return gone;
      if (report === "gone") return { ...gone, body: <ReportGone /> };
      return { title: report.title, body: <Report first={report} /> };
    }
  }
}
