"use server";

import type { Action, ActionResult } from "@/server/actions/define";
import {
  closeReport,
  removeReportedMessage,
  reopenReport,
  reportAfter,
  reportFiles,
  turnOffSending,
  turnOnSending,
} from "@/server/actions/message-reports";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { showReport, type ShownReport } from "../show";

/** Does it, then answers with the report as it is now, so the page isn't opened (and recorded) again. */
async function then<T>(
  action: Action<T>,
  input: { reportId: string },
): Promise<ActionResult<{ report: ShownReport; did: T }>> {
  const db = getDb();
  const actor = await getRequestActor();
  const done = await action(db, actor, input);
  if (!done.ok) return done;
  const { reportId } = input;
  const report = await reportAfter(db, actor, { reportId });
  if (!report.ok) return report;
  const { timeZone } = await getChapterSettings(db);
  return {
    ok: true,
    data: { report: showReport(report.data, timeZone), did: done.data },
  };
}

export const files = async (input: { reportId: string; fileIds: string[] }) =>
  reportFiles(getDb(), await getRequestActor(), input);

type OfMember = { reportId: string; memberId: string };

export const close = async (input: { reportId: string; note: string }) =>
  then(closeReport, input);
export const reopen = async (input: { reportId: string }) =>
  then(reopenReport, input);
export const removeMessage = async (input: { reportId: string }) =>
  then(removeReportedMessage, input);
export const turnOff = async (input: OfMember) => then(turnOffSending, input);
export const turnOn = async (input: OfMember) => then(turnOnSending, input);
