import Link from "next/link";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { SharedFileRow } from "@/server/shared-files/list";
import { pictureSrc } from "@/server/shared-files/picture-src";
import { FilePicture } from "./file-picture";

/** One file in Home's box: its picture, name, and who added it when. */
export function HomeFileRow({
  file,
  href,
}: {
  file: Pick<
    SharedFileRow,
    | "id"
    | "kind"
    | "name"
    | "addedBy"
    | "addedOn"
    | "unavailable"
    | "driveFileId"
    | "hasPicture"
  >;
  /** Opens the file's preview. */
  href: string;
}) {
  return (
    <li className="border-border-muted not-first:border-t">
      <Link
        href={href}
        prefetch={false}
        className="flex min-h-14 items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
      >
        <FilePicture
          src={file.unavailable ? null : pictureSrc(file, "thumbnail")}
          kind={file.kind}
          unavailable={file.unavailable}
          className="size-8"
        />
        <span className="min-w-0 flex-1">
          <span className={cn("block truncate", TYPE.itemTitle)}>
            {file.name}
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            Added {file.addedOn} by {file.addedBy}
          </span>
        </span>
      </Link>
    </li>
  );
}
