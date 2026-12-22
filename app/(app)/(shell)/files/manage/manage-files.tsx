import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { can } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { googleUrl } from "@/server/google/urls";
import { positionAccountsOf } from "@/server/shared-files/check";
import { folderBySlug } from "@/server/shared-files/folders";
import { Page } from "../../../_shell/page-frame";
import { NoPermission } from "../../settings/frame";
import { FilesScreen } from "../files-screen";
import { AddFileButton } from "./add-file";
import { NewFolderButton } from "./new-folder";

// Manage shared files, at the top level or in a folder: the same list as Shared
// files, with the ways to add a file and a folder there. Only for people who
// may manage shared files.

export async function ManageFiles({
  slug,
  params,
}: {
  /** The folder's address; left out, the top level. */
  slug?: string;
  params: Record<string, string | string[] | undefined>;
}) {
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
  const folder = slug === undefined ? null : await folderBySlug(db, slug);
  if (slug !== undefined && !folder) notFound();
  const parent = folder?.path.at(-2);
  const accounts = await positionAccountsOf(db, access.positionIds);
  const clientId = process.env.GOOGLE_INTERNAL_CLIENT_ID;
  return (
    <Page
      title={folder?.name ?? "Manage shared files"}
      width="full"
      backLabel={parent?.name}
      backHref={parent && `/files/manage/${parent.slug}`}
      phoneActionsRow
      actions={
        <>
          <NewFolderButton parent={folder} />
          <AddFileButton
            folderId={folder?.id ?? null}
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
        </>
      }
    >
      <FilesScreen
        path="/files/manage"
        folder={folder}
        manage
        params={params}
      />
    </Page>
  );
}
