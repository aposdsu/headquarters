import { connection } from "next/server";
import { getDb } from "@/server/db";
import { getUploadSettings } from "@/server/storage/files";
import { UploadsForm } from "./uploads-form";
import { requireSystemPage } from "@/server/system-page-access";

// How much uploads are compressed, and the size caps.
export const instant = false;
export default async function UploadsSettingsPage() {
  await requireSystemPage("/system/settings/uploads");
  await connection();
  return <UploadsForm saved={await getUploadSettings(getDb())} />;
}
