import type { Area, Line } from "../line.ts";
import type { World } from "../world.ts";

// Reports. A download needs its own permission on top of the report's.

const id = "70000000-0000-4000-8000-000000000001";
const withReports = (input?: Line["input"]): Line => ({
  who: "with View reports too",
  input,
  allowed: ["all-but:manage-the-ledger", "admin"],
  refused: ["plain", "only:download-csvs", "all-but:view-reports"],
});
const days = () => ({ from: "2027-01-01", to: "2027-03-01" });
const seen = {
  who: "to see it",
  allowed: ["only:view-reports"],
  refused: ["plain"],
};
const definition = {
  subject: "members",
  term: "current",
  columns: ["name"],
  filters: { rows: [] },
  view: "table",
};
const saved = (shared: boolean) => (w: World) =>
  w.db.insert(w.tables.savedReports).values({
    id,
    memberId: w.only["view-reports"],
    name: "A report",
    ...definition,
    shared,
  } as never);
const changes = (more: object): Line => ({
  who: "their own, and an admin any shared one",
  given: saved(false),
  input: () => ({ reportId: id, ...more }),
  allowed: ["only:view-reports"],
  refused: ["plain", "admin", "all-but:manage-the-ledger"],
});

export default {
  "reports.downloadMemberDetails": withReports(),
  "reports.downloadProgress": withReports((w) => ({ termId: w.term })),
  "reports.downloadAttendance": withReports(days),
  "reports.downloadCustomReport": {
    ...withReports(() => ({
      definition,
    })),
  },
  "reports.viewAttendance": {
    ...seen,
    who: "within the dates asked for",
    input: days,
  } as Line,
  "reports.viewReportData": {
    ...seen,
    who: "with money only for someone who sees it on its own pages",
    input: () => ({ subject: "members", term: "current" }),
  } as Line,
  "reports.viewProfilesToFix": {
    who: "with Edit member details too",
    allowed: ["all-but:manage-the-ledger", "admin"],
    refused: ["plain", "only:view-reports", "all-but:edit-member-details"],
  },
  "reports.downloadProfilesToFix": {
    who: "with View reports and Edit member details too",
    allowed: ["all-but:manage-the-ledger", "admin"],
    refused: ["plain", "only:download-csvs", "all-but:view-reports"],
  },
  "reports.saveReport": {
    who: "a new one, their own, and an admin any shared one",
    input: () => ({ name: "New", ...definition, shared: false }),
    allowed: ["only:view-reports"],
    refused: [
      "plain",
      {
        as: "all-but:manage-the-ledger",
        given: saved(true),
        input: () => ({
          id,
          name: "New",
          ...definition,
          shared: false,
        }),
      },
    ],
  },
  "reports.renameReport": {
    ...changes({ name: "New name" }),
  },
  "reports.deleteReport": changes({}),
} satisfies Area;
