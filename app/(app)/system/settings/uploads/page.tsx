import { connection } from "next/server";
import { getDb } from "@/server/db";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { isOnForAnyone } from "@/server/features/check";
import { pickerSetup } from "@/server/google/picker";
import { uploadSetup } from "@/server/shared-files/uploads";
import { getUploadSettings } from "@/server/storage/files";
import { SharedFileUploads } from "./shared-file-uploads";
import { UploadsForm } from "./uploads-form";
import { requireSystemPage } from "@/server/system-page-access";

// How much uploads are compressed, the size caps, and where uploaded shared
// files go.
export const instant = false;
export default async function UploadsSettingsPage() {
  await requireSystemPage();
  await connection();
  const db = getDb();
  // Shown from the first testers on, so it's set up before everyone has it.
  const sharedFilesOn = await isOnForAnyone(db, "shared-files");
  return (
    <UploadsForm
      saved={await getUploadSettings(db)}
      sharedFiles={
        sharedFilesOn && (
          <SharedFileUploads
            appName={appName(await getChapterSettings(db))}
            setup={await uploadSetup(db)}
            picker={pickerSetup()}
          />
        )
      }
    />
  );
}
