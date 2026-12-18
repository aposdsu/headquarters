import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { googleUrl } from "@/server/google/urls";
import { positionAccountsOf } from "@/server/shared-files/check";
import { listSharedFiles } from "@/server/shared-files/list";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { FilesList } from "../files-list";
import { AddFileButton } from "./add-file";

// Manage shared files: the same list as Shared files, with the way to add a
// file. Only for people who may manage shared files.
export const instant = false;

export default async function ManageSharedFilesPage() {
  await requireFeature("shared-files");
  const access = await getRequestAccess();
  if (!access || !can(access, "manage-shared-files")) {
    return (
      <Page title="Manage shared files" width="full">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [files, accounts] = await Promise.all([
    listSharedFiles(db),
    positionAccountsOf(db, access.positionIds),
  ]);
  const clientId = process.env.GOOGLE_INTERNAL_CLIENT_ID;
  return (
    <Page
      title="Manage shared files"
      width="full"
      phoneActionsRow
      actions={
        <AddFileButton
          accounts={accounts}
          picker={
            clientId
              ? {
                  clientId,
                  apiScript: googleUrl("https://apis.google.com/js/api.js"),
                  signInScript: googleUrl(
                    "https://accounts.google.com/gsi/client",
                  ),
                }
              : null
          }
        />
      }
    >
      <FilesList files={files} manage />
    </Page>
  );
}
