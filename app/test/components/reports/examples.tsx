"use client";

import { ReportChart } from "../../../(app)/(shell)/reports/_builder/chart";
import type { ReportRow } from "@/lib/report-builder";

const event = (id: string, date: string, attended: number): ReportRow => ({
  id,
  cells: {
    event: { text: id, sort: id },
    date: { text: date, sort: date },
    attended: { text: String(attended), sort: attended },
  },
});

const rows = [
  event("Chapter meeting", "2026-09-14", 42),
  event("Park cleanup and recycling drive with the city", "2026-09-22", 27),
  event("Food bank shift", "2026-10-05", 18),
  event("Tabling on the quad", "2026-11-09", 9),
];

const shows = { key: "attended", label: "Attended", type: "number" as const };

export function ReportsExamples() {
  return (
    <>
      <div data-testid="chart-bar" className="bg-canvas">
        <ReportChart
          rows={rows}
          choice={{
            view: "bar",
            shows,
            forEach: { key: "event", label: "Event", type: "text" },
            by: "week",
          }}
        />
      </div>
      <div data-testid="chart-line" className="bg-canvas">
        <ReportChart
          rows={rows}
          choice={{
            view: "line",
            shows,
            forEach: { key: "date", label: "Date", type: "date" },
            by: "month",
          }}
        />
      </div>
    </>
  );
}
