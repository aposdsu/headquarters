import { z } from "zod";
import { chapterSettings } from "../db/schema.ts";
import {
  FOLDER_NAME,
  uploadSetup,
  usableFolder,
} from "../shared-files/uploads.ts";
import { fieldEntries } from "../audit-changes.ts";
import { getUploadSettings, storeDocumentCap } from "../storage/files.ts";
import { defineSystemAction, InvalidInput } from "./define.ts";

// The largest document members can upload. Only the system admin changes it
// (the Settings page's Server Action checks the visit first).

const MB = 1024 * 1024;

const input = z.object({
  documentCapBytes: z
    .number()
    .int()
    .min(MB, "Enter a size from 1 to 100 MB.")
    .max(100 * MB, "Enter a size from 1 to 100 MB."),
});

export const saveUploadSettings = defineSystemAction({
  name: "system.upload-settings",
  input,
  run: async ({ tx, input: { documentCapBytes } }) => {
    const was = await getUploadSettings(tx);
    await storeDocumentCap(tx, documentCapBytes);
    const mb = (bytes: number) => `${Math.round((bytes / MB) * 100) / 100} MB`;
    return [
      {
        field: "Documents",
        before: mb(was.documentCapBytes),
        after: mb(documentCapBytes),
      },
    ];
  },
  audit: (_input, changes) =>
    fieldEntries(
      {
        summary: "Changed the upload settings",
        recordType: "upload-settings",
        recordId: "uploads",
        recordName: "Uploads",
      },
      changes,
    ),
});

/**
 * Saves the Drive folder uploaded shared files go in, which the system admin
 * picked signed in to Google as HQ's files account.
 */
export const chooseSharedFileUploadFolder = defineSystemAction({
  name: "system.shared-file-upload-folder",
  input: z.object({ folderId: z.string().regex(/^[\w-]{10,200}$/) }),
  run: async ({ tx, input }) => {
    const { state } = await uploadSetup(tx);
    const usable =
      (state === "ready" || state === "no-folder") &&
      (await usableFolder(tx, input.folderId));
    if (typeof usable !== "object") {
      throw new InvalidInput(
        "folderId",
        "The app can't add files to that folder. Choose another one.",
      );
    }
    const row = {
      name: "sharedFileUploadFolderId" as const,
      value: input.folderId,
    };
    const folderName = { name: FOLDER_NAME, value: usable.name };
    for (const saved of [row, folderName]) {
      await tx
        .insert(chapterSettings)
        .values(saved)
        .onConflictDoUpdate({ target: chapterSettings.name, set: saved });
    }
  },
  audit: () => ({
    summary: "Chose the folder for shared file uploads",
    recordType: "upload-settings",
    recordId: "shared-file-uploads",
    recordName: "Shared file uploads",
  }),
});
