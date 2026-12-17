import { Folder } from "lucide-react";
import { cn } from "@/lib/utils";
import { TYPE } from "@/components/ui/type";
import { KIND_WORDS } from "@/server/shared-files/kinds";
import type { SharedFileRow } from "@/server/shared-files/list";
import { KindIcon, KindSquare } from "./kind-icon";

// The shared files, newest first: rows on phones and tablets, a table on
// desktop. Everyone sees the same list; Manage shared files draws it too.

const head = cn("h-9 px-4 text-left font-semibold text-fg-muted", TYPE.label);

/** "Google Doc · Updated Mar 10", or "Web page · canva.com" for a link with no date of its own. */
function details(file: SharedFileRow) {
  return file.updatedOn
    ? `${KIND_WORDS[file.kind]} · Updated ${file.updatedOn}`
    : `${KIND_WORDS[file.kind]} · ${file.site}`;
}

function FileLink({ file }: { file: SharedFileRow }) {
  return (
    <a
      href={file.url}
      target="_blank"
      rel="noopener noreferrer"
      className={cn("text-link", TYPE.itemTitle)}
    >
      {file.name}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

export function FilesList({
  files,
  manage,
}: {
  files: SharedFileRow[];
  manage: boolean;
}) {
  if (files.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
        <Folder aria-hidden className="size-6 text-fg-muted" />
        <h2 className="text-base leading-6 font-semibold">
          No shared files yet
        </h2>
        <p className="text-fg-muted">
          {manage
            ? "Add the files the chapter needs, like schedules and handbooks."
            : "Files your officers share show up here."}
        </p>
      </div>
    );
  }
  return (
    <section
      aria-labelledby="files-title"
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <h2
        id="files-title"
        className={cn(
          "flex items-center gap-2 border-b border-border-default px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        Files
        <span className={cn("font-normal text-fg-muted", TYPE.small)}>
          {files.length}
        </span>
      </h2>
      <ul className="lg:hidden">
        {files.map((file) => (
          <li
            key={file.id}
            id={`file-${file.id}`}
            className="flex items-center gap-3 border-t border-border-muted px-4 py-3 first:border-0"
          >
            <KindSquare kind={file.kind} />
            <span className="min-w-0 flex-1">
              <span className="block break-words">
                <FileLink file={file} />
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {details(file)}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                Added by {file.addedBy}, {file.addedOn}
              </span>
            </span>
          </li>
        ))}
      </ul>
      <div className="hidden overflow-x-auto lg:block">
        <table className="w-full border-collapse">
          <thead className="bg-canvas-subtle">
            <tr className="border-b border-border-default">
              <th scope="col" className={head}>
                Name
              </th>
              <th scope="col" className={head}>
                Kind
              </th>
              <th scope="col" className={head}>
                Added by
              </th>
              <th scope="col" className={head}>
                Added
              </th>
              <th scope="col" className={head}>
                Last updated
              </th>
            </tr>
          </thead>
          <tbody>
            {files.map((file) => (
              <tr
                key={file.id}
                id={`file-row-${file.id}`}
                className="h-11 border-b border-border-muted last:border-b-0"
              >
                <td className="px-4 py-2">
                  <span className="flex items-center gap-2">
                    <KindIcon kind={file.kind} />
                    <FileLink file={file} />
                  </span>
                </td>
                <td className="px-4 py-2 whitespace-nowrap">
                  {KIND_WORDS[file.kind]}
                </td>
                <td className="px-4 py-2 whitespace-nowrap">{file.addedBy}</td>
                <td className="px-4 py-2 whitespace-nowrap">{file.addedOn}</td>
                <td className="px-4 py-2 whitespace-nowrap">
                  {file.updatedOn ?? (
                    <>
                      <span aria-hidden className="text-fg-muted">
                        –
                      </span>
                      <span className="sr-only">Not known</span>
                    </>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
