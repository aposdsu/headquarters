import { z } from "zod";
import { chapterSettings } from "../db/schema.ts";
import { isUsableFolder, uploadSetup } from "../shared-files/uploads.ts";
import { storeUploadSettings } from "../storage/files.ts";
import { defineSystemAction, InvalidInput } from "./define.ts";

// How much uploads are compressed. Only the system admin changes it (the
// Settings page's Server Action checks the visit first).

const MB = 1024 * 1024;

// Ranges are checked together so each error is keyed by its own field, such
// as "photo.quality". Values that would break uploads are refused.
const level = z.object({ longestSide: z.number(), quality: z.number() });

const input = z
  .object({
    photo: level,
    graphic: level,
    imageCapBytes: z.number(),
    documentCapBytes: z.number(),
  })
  .superRefine((settings, ctx) => {
    const check = (
      field: string,
      value: number,
      min: number,
      max: number,
      message: string,
    ) => {
      if (!Number.isInteger(value) || value < min || value > max) {
        ctx.addIssue({ code: "custom", path: [field], message });
      }
    };
    for (const name of ["photo", "graphic"] as const) {
      const { quality, longestSide } = settings[name];
      check(
        `${name}.quality`,
        quality,
        50,
        100,
        "Enter a quality from 50 to 100.",
      );
      check(
        `${name}.longestSide`,
        longestSide,
        640,
        4096,
        "Enter a longest side from 640 to 4,096 pixels.",
      );
    }
    check(
      "imageCapBytes",
      settings.imageCapBytes,
      1,
      5 * MB,
      "Enter a cap of 5 MB or less. Bigger images fail on phones.",
    );
    // Placeholder copy, not yet worded by the designer.
    check(
      "documentCapBytes",
      settings.documentCapBytes,
      1,
      100 * MB,
      "Enter a document cap from 1 to 100 MB.",
    );
  });

export const saveUploadSettings = defineSystemAction({
  name: "system.upload-settings",
  input,
  run: ({ tx, input }) => storeUploadSettings(tx, input),
  audit: () => ({
    summary: "Changed the upload settings",
    recordType: "upload-settings",
    recordId: "uploads",
    recordName: "Uploads",
  }),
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
      (await isUsableFolder(tx, input.folderId));
    if (usable !== true) {
      // Placeholder copy, not yet worded by the designer.
      throw new InvalidInput("folderId", "HQ can't use that folder.");
    }
    const row = {
      name: "sharedFileUploadFolderId" as const,
      value: input.folderId,
    };
    await tx
      .insert(chapterSettings)
      .values(row)
      .onConflictDoUpdate({ target: chapterSettings.name, set: row });
  },
  audit: () => ({
    summary: "Chose the folder for shared file uploads",
    recordType: "upload-settings",
    recordId: "shared-file-uploads",
    recordName: "Shared file uploads",
  }),
});
