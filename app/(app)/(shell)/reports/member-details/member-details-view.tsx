"use client";

import { DownloadCsvButton } from "@/components/download-csv-button";
import { Page } from "@/app/(app)/_shell/page-frame";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { download } from "./actions";

// The table page: a box with the count, then every member under the column
// headings, scrolling sideways inside the box with the name column fixed.

export function MemberDetailsView({
  columns,
  rows,
  canDownload,
}: {
  columns: string[];
  rows: { memberId: string; cells: string[] }[];
  /** Holds "Download CSVs" as well as "View reports": otherwise no button. */
  canDownload: boolean;
}) {
  return (
    <Page
      title="Member details"
      width="full"
      actions={canDownload && <DownloadCsvButton download={download} />}
    >
      <section
        aria-labelledby="members-box"
        className="overflow-hidden rounded-md border border-border-default"
      >
        <h2
          id="members-box"
          className={cn(
            "border-b border-border-default bg-canvas-subtle px-4 py-3",
            TYPE.sectionTitle,
          )}
        >
          {rows.length.toLocaleString("en-US")}{" "}
          {rows.length === 1 ? "member" : "members"}
        </h2>
        {rows.length === 0 ? (
          // Placeholder copy, not yet worded by the designer.
          <p className="px-4 py-4 text-fg-muted">No members yet.</p>
        ) : (
          <div
            role="region"
            aria-label="Member details"
            tabIndex={0}
            className="overflow-x-auto"
          >
            <table className="w-full border-collapse text-left">
              <thead className="bg-canvas-subtle">
                <tr
                  className={cn(
                    "border-b border-border-default text-fg-muted",
                    TYPE.label,
                  )}
                >
                  {columns.map((name, i) => (
                    <th
                      key={name}
                      scope="col"
                      className={cn(
                        "h-9 px-4 font-semibold whitespace-nowrap",
                        i === 0 && "sticky left-0 z-10 bg-canvas-subtle",
                      )}
                    >
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.memberId}
                    className="h-11 border-b border-border-muted last:border-b-0"
                  >
                    {row.cells.map((cell, i) => (
                      <td
                        key={columns[i]}
                        className={cn(
                          "px-4 py-1",
                          TYPE.body,
                          i === 0
                            ? "sticky left-0 z-10 bg-canvas font-semibold max-md:w-32 max-md:min-w-32"
                            : "whitespace-nowrap",
                        )}
                      >
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </Page>
  );
}
