import { getDb } from "@/server/db";
import { getPreference } from "@/server/preferences";
import { getRequestActor } from "@/server/request";
import { parseAddress } from "@/server/shared-files/address";
import { loadFilesScreen, type OpenFolder } from "@/server/shared-files/screen";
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
  const [screen, kept] = await Promise.all([
    loadFilesScreen(db, actor.memberId, address, folder),
    getPreference(db, actor, "shared-files-view"),
  ]);
  return (
    <FilesList
      path={path}
      manage={manage}
      address={{ ...address, view: address.view || kept }}
      screen={screen}
      saveView={saveView}
    />
  );
}
