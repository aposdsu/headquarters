import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { listSharedFiles } from "@/server/shared-files/list";
import { Page } from "../../_shell/page-frame";
import { FilesList } from "./files-list";

// Shared files: every file the chapter's officers share, the same for
// everyone. Adding and managing them is on Manage shared files.
export const instant = false;

export default async function SharedFilesPage() {
  await requireFeature("shared-files");
  const files = await listSharedFiles(getDb());
  return (
    <Page title="Shared files" width="full">
      <FilesList files={files} manage={false} />
    </Page>
  );
}
