import { ManageFiles } from "./manage-files";

export const instant = false;

export default async function ManageSharedFilesPage({
  searchParams,
}: PageProps<"/files/manage">) {
  return <ManageFiles params={await searchParams} />;
}
