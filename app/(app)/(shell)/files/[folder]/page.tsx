import { notFound } from "next/navigation";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { folderBySlug } from "@/server/shared-files/folders";
import { Page } from "../../../_shell/page-frame";
import { FilesScreen } from "../files-screen";

// One folder of Shared files, the same for everyone.
export const instant = false;

export default async function SharedFolderPage({
  params,
  searchParams,
}: PageProps<"/files/[folder]">) {
  await requireFeature("shared-files");
  const folder = await folderBySlug(getDb(), (await params).folder);
  if (!folder) notFound();
  const parent = folder.path.at(-2);
  return (
    <Page
      title={folder.name}
      width="full"
      backLabel={parent?.name}
      backHref={parent && `/files/${parent.slug}`}
    >
      <FilesScreen
        path="/files"
        folder={folder}
        manage={false}
        params={await searchParams}
      />
    </Page>
  );
}
