import { ManageFiles } from "../manage-files";

export const instant = false;

export default async function ManageSharedFolderPage({
  params,
  searchParams,
}: PageProps<"/files/manage/[folder]">) {
  return (
    <ManageFiles slug={(await params).folder} params={await searchParams} />
  );
}
