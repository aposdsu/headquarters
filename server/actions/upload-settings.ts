import { z } from "zod";
import { chapterSettings } from "../db/schema.ts";
import { isUsableFolder, uploadSetup } from "../shared-files/uploads.ts";
import { fieldEntries } from "../audit-changes.ts";
import { getUploadSettings, storeUploadSettings } from "../storage/files.ts";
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
  run: async ({ tx, input }) => {
    const was = await getUploadSettings(tx);
    await storeUploadSettings(tx, input);
    const mb = (bytes: number) => `${Math.round((bytes / MB) * 100) / 100} MB`;
    const px = (n: number) => `${n.toLocaleString("en-US")} px`;
    const field = (name: string, before: string, after: string) => ({
      field: name,
      before,
      after,
    });
    // Named as the Uploads page names them.
    return [
      field(
        "Photos: Quality",
        `${was.photo.quality}`,
        `${input.photo.quality}`,
      ),
      field(
        "Photos: Longest side",
        px(was.photo.longestSide),
        px(input.photo.longestSide),
      ),
      field(
        "Graphics: Quality",
        `${was.graphic.quality}`,
        `${input.graphic.quality}`,
      ),
      field(
        "Graphics: Longest side",
        px(was.graphic.longestSide),
        px(input.graphic.longestSide),
      ),
      field("Images", mb(was.imageCapBytes), mb(input.imageCapBytes)),
      field("Documents", mb(was.documentCapBytes), mb(input.documentCapBytes)),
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
      (await isUsableFolder(tx, input.folderId));
    if (usable !== true) {
      throw new InvalidInput(
        "folderId",
        "HQ can't add files to that folder. Choose another one.",
      );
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
