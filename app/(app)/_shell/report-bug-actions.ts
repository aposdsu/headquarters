"use server";

import { headers } from "next/headers";
import { deviceName } from "@/lib/device";
import { bugReportStatus, reportBug } from "@/server/actions/bugs";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

const userAgent = async () => (await headers()).get("user-agent") ?? "";

/** What the dialog says when it opens, or null when the member can't report. */
export async function loadBugReport() {
  const result = await bugReportStatus(getDb(), await getRequestActor(), {});
  if (!result.ok) return null;
  return { ...result.data, device: deviceName(await userAgent()) };
}

export async function sendBugReport(input: {
  key: string;
  description: string;
  path: string;
  recordingUrl?: string;
}) {
  return reportBug(getDb(), await getRequestActor(), {
    ...input,
    userAgent: (await userAgent()).slice(0, 1000),
  });
}
