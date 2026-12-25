import type { Database } from "../db/index.ts";
import { loadFolderTree } from "./folders.ts";
import type { SharedFolderRow } from "./folders.ts";
import { starredFiles } from "./list.ts";
import { pictureSrc } from "./picture-src.ts";
import type { ScreenRow } from "./screen.ts";
import { allIn } from "../in-turn.ts";

/** A folder or a file, as one list of both shows them. */
export type ListItem =
  ({ type: "folder" } & SharedFolderRow) | ({ type: "file" } & ScreenRow);

/**
 * What the Starred box holds: everything starred for everyone, then what only
 * this member starred, each by name.
 */
export async function starredBox(
  db: Database,
  { memberId }: { memberId: string },
): Promise<ListItem[]> {
  const [tree, files] = await allIn(db, [
    async () => loadFolderTree(db, memberId),
    async () => starredFiles(db, memberId),
  ]);
  const items: ListItem[] = [
    ...[...tree.byId.values()]
      .filter((f) => f.starred || f.starredForEveryone)
      .map((f) => ({ type: "folder" as const, ...f })),
    ...files.map((f) => ({
      type: "file" as const,
      ...f,
      picture: pictureSrc(f, "thumbnail"),
    })),
  ];
  return items.sort(
    (a, b) =>
      Number(!a.starredForEveryone) - Number(!b.starredForEveryone) ||
      a.name.localeCompare(b.name, "en", { sensitivity: "base" }),
  );
}
