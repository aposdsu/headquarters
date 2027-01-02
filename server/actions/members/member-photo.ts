import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../../db/index.ts";
import { members, storedFiles } from "../../db/schema.ts";
import { removeStoredFileAfterCommit } from "../../storage/files.ts";
import { confirmUpload } from "../files.ts";
import { memberName, memberNameColumns } from "../../members/name.ts";
import { loadPhotoFiles, photoOwner } from "../../members/photos.ts";
import { defineAction, InvalidInput, NotFound } from "../define.ts";
import { notDeleted } from "./member-input.ts";

/** Deletes a member's current photo files, through their records. */
export async function removePhotoFiles(
  tx: Database,
  memberId: string,
  by: string,
  reason: string,
  except: string[] = [],
) {
  const current = [
    ...(await loadPhotoFiles(tx, [memberId], "large")),
    ...(await loadPhotoFiles(tx, [memberId], "small")),
  ].filter((f) => !except.includes(f.id));
  for (const file of current) {
    await removeStoredFileAfterCommit(tx, file, by, reason);
  }
}

const photoInput = z.object({
  memberId: z.uuid(),
  largeFileId: z.uuid(),
  smallFileId: z.uuid(),
});

/**
 * Makes a member's photo the two uploads the browser just made (the 512 and
 * 128 pixel copies of the crop) and deletes the photo they replace. Members
 * change their own; officers who manage the roster change anyone's.
 */
export const setMemberPhoto = defineAction({
  name: "members.setPhoto",
  input: photoInput,
  permission: "manage-the-roster",
  orOwnRecord: (input) => input.memberId,
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(notDeleted(input.memberId))
      .for("update");
    if (!member) throw new NotFound("That member");
    const copies = [
      [input.largeFileId, "large"],
      [input.smallFileId, "small"],
    ] as const;
    for (const [fileId, size] of copies) {
      const [file] = await tx
        .select()
        .from(storedFiles)
        .where(and(eq(storedFiles.id, fileId), isNull(storedFiles.deletedAt)));
      if (
        !file ||
        file.uploadedBy !== actor.memberId ||
        file.kind !== "profile-photo" ||
        file.contentType !== "image/jpeg" ||
        file.belongsToType !== photoOwner(size) ||
        file.belongsToId !== input.memberId
      ) {
        throw new InvalidInput(
          "fileId",
          "Couldn't save your photo. Try again.",
        );
      }
      const confirmed = await confirmUpload(tx, actor, { fileId });
      if (!confirmed.ok) {
        throw new InvalidInput(
          "fileId",
          "Couldn't save your photo. Try again.",
        );
      }
    }
    await removePhotoFiles(
      tx,
      input.memberId,
      actor.memberId,
      "Replaced by a new photo",
      [input.largeFileId, input.smallFileId],
    );
    return { id: member.id, name: memberName(member) };
  },
  audit: (_input, member) => ({
    summary: "Changed a member's photo",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});

/** Deletes a member's photo, so their initials show. Same people as setMemberPhoto. */
export const removeMemberPhoto = defineAction({
  name: "members.removePhoto",
  input: z.object({ memberId: z.uuid() }),
  permission: "manage-the-roster",
  orOwnRecord: (input) => input.memberId,
  feature: "roster",
  run: async ({ tx, actor, input }) => {
    const [member] = await tx
      .select(memberNameColumns)
      .from(members)
      .where(eq(members.id, input.memberId))
      .for("update");
    if (!member) throw new NotFound("That member");
    await removePhotoFiles(tx, input.memberId, actor.memberId, "Photo removed");
    return { id: member.id, name: memberName(member) };
  },
  audit: (_input, member) => ({
    summary: "Removed a member's photo",
    recordType: "member",
    recordId: member.id,
    recordName: member.name,
  }),
});
