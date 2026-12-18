import { getDb } from "@/server/db";
import { getRequestActor } from "@/server/request";
import { parseAddress } from "@/server/shared-files/address";
import { loadFilesScreen } from "@/server/shared-files/screen";
import { FilesList } from "./files-list";

// What Shared files and Manage shared files both show: the list for the
// address the page was opened with.

export async function FilesScreen({
  path,
  manage,
  params,
}: {
  path: "/files" | "/files/manage";
  manage: boolean;
  params: Record<string, string | string[] | undefined>;
}) {
  const actor = await getRequestActor();
  if (!actor) return null;
  const address = parseAddress(params);
  const screen = await loadFilesScreen(getDb(), actor.memberId, address);
  return (
    <FilesList
      path={path}
      manage={manage}
      address={{ ...address, view: address.view || "list" }}
      screen={screen}
      saveView={null}
    />
  );
}
