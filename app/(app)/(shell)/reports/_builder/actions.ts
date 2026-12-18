"use server";

import type { Definition, Subject } from "@/lib/report-builder";
import {
  deleteReport,
  downloadCustomReport,
  renameReport,
  saveReport,
  viewReportData,
} from "@/server/actions/reports";
import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";

// The report builder's Server Actions: the actions hold every rule.

export async function load(subject: Subject, term: string) {
  return viewReportData(getDb(), await getRequestActor(), { subject, term });
}

export async function save(
  input: Definition & { id?: string; name: string; shared: boolean },
) {
  return saveReport(getDb(), await getRequestActor(), input);
}

export async function rename(reportId: string, name: string) {
  return renameReport(getDb(), await getRequestActor(), { reportId, name });
}

export async function remove(reportId: string) {
  return deleteReport(getDb(), await getRequestActor(), { reportId });
}

export async function download(definition: Definition, reportId?: string) {
  return downloadCustomReport(getDb(), await getRequestActor(), {
    reportId,
    definition,
  });
}
