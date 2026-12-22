import { getDb } from "@/server/db";
import { can, loadAccess } from "@/server/permissions/check";
import { getPreference } from "@/server/preferences";
import { getRequestActor } from "@/server/request";
import { narrowed, parseAddress } from "@/server/shared-files/address";
import { loadFilesScreen, type OpenFolder } from "@/server/shared-files/screen";
import { starredBox } from "@/server/shared-files/stars";
import { saveView } from "./actions";
import { FilesList } from "./files-list";

// What Shared files and Manage shared files both show, at the top level and in
// a folder: the list for the address the page was opened with. The view is the one the address names,
// else the one the member chose last, else List.

export async function FilesScreen({
  path,
  folder = null,
  manage,
  params,
}: {
  path: "/files" | "/files/manage";
  folder?: OpenFolder | null;
  manage: boolean;
  params: Record<string, string | string[] | undefined>;
}) {
  const actor = await getRequestActor();
  if (!actor) return null;
  const address = parseAddress(params);
  const db = getDb();
  // The Starred box is on Shared files' top level, while it isn't searched.
  const boxed = !manage && !folder && !narrowed(address);
  const [screen, kept, access, starred] = await Promise.all([
    loadFilesScreen(db, actor.memberId, address, folder),
    getPreference(db, actor, "shared-files-view"),
    loadAccess(db, actor.memberId),
    boxed ? starredBox(db, actor) : [],
  ]);
  return (
    <FilesList
      path={path}
      manage={manage}
      address={{ ...address, view: address.view || kept }}
      screen={screen}
      starred={starred}
      canStarForEveryone={can(access, "manage-shared-files")}
      saveView={saveView}
    />
  );
}
