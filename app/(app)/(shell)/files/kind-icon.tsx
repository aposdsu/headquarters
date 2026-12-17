import {
  File,
  FileSpreadsheet,
  FileText,
  Image,
  Link,
  Presentation,
  type LucideIcon,
} from "lucide-react";
import type { FileKind } from "@/server/shared-files/kinds";

// A file kind's icon (DESIGN's table of kinds): Lucide's, never Google's.
const ICONS: Record<FileKind, LucideIcon> = {
  doc: FileText,
  sheet: FileSpreadsheet,
  slides: Presentation,
  pdf: File,
  image: Image,
  page: Link,
  file: File,
};

export function KindIcon({
  kind,
  className = "size-4",
}: {
  kind: FileKind;
  className?: string;
}) {
  const Icon = ICONS[kind];
  return <Icon aria-hidden className={`${className} text-fg-muted`} />;
}

/** The 40px square a file's icon sits in on phones and tablets, and in the Add file dialog. */
export function KindSquare({ kind }: { kind: FileKind }) {
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-md bg-canvas-subtle outline outline-1 -outline-offset-1 outline-border-muted">
      <KindIcon kind={kind} />
    </span>
  );
}
