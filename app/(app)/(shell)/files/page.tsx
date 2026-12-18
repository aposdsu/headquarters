import { requireFeature } from "@/server/features/page";
import { Page } from "../../_shell/page-frame";
import { FilesScreen } from "./files-screen";

// Shared files: every file the chapter's officers share, the same for
// everyone. Adding and managing them is on Manage shared files. The search,
// filters, sort, view and the file open in the preview are in the address.
export const instant = false;

export default async function SharedFilesPage({
  searchParams,
}: PageProps<"/files">) {
  await requireFeature("shared-files");
  return (
    <Page title="Shared files" width="full">
      <FilesScreen path="/files" manage={false} params={await searchParams} />
    </Page>
  );
}
