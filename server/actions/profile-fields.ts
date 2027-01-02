import { and, count, eq, isNotNull, max } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db/index.ts";
import { profileAnswers, profileFields } from "../db/schema.ts";
import {
  ALWAYS_ASKED,
  listProfileFields,
  type ProfileField,
} from "../profile-fields.ts";
import { defineAction, InvalidInput, NotFound } from "./define.ts";

// The chapter's profile fields (Settings › Chapter › Profile fields). HQ's
// built-in fields come first and can't be renamed, moved or deleted; the
// chapter changes who sees them, who decides that and who edits them. Name's
// settings never change, since nothing in HQ works without names.

const fieldInput = z.object({
  // Made once by the form, so a double submit adds one field.
  id: z.uuid().optional(),
  name: z
    .string()
    .trim()
    .min(1, "Give the field a name.")
    .max(60, "Keep the name to 60 characters or fewer."),
  kind: z.enum(["short-text", "paragraph", "date", "choice"]),
  options: z
    .array(
      z.string().trim().max(80, "Keep each option to 80 characters or fewer."),
    )
    .max(100)
    .optional()
    .default([]),
  visibility: z.enum(["everyone", "some", "officers", "private"]),
  audience: z
    .object({
      accountTypeIds: z.array(z.uuid()).max(100),
      groupIds: z.array(z.uuid()).max(100),
      positionIds: z.array(z.uuid()).max(100),
    })
    .optional(),
  whoDecides: z.enum(["chapter", "member"]),
  whoEdits: z.enum(["member-and-officers", "only-officers", "nobody"]),
  askDuringOnboarding: z.boolean(),
});
type FieldInput = z.output<typeof fieldInput>;

const NO_AUDIENCE = { accountTypeIds: [], groupIds: [], positionIds: [] };

/** Who "Only some people" means; nobody chosen is refused. Empty for any other choice. */
function audienceOf(input: FieldInput) {
  if (input.visibility !== "some") return NO_AUDIENCE;
  const audience = input.audience ?? NO_AUDIENCE;
  if (
    !audience.accountTypeIds.length &&
    !audience.groupIds.length &&
    !audience.positionIds.length
  ) {
    throw new InvalidInput(
      "audience",
      "Choose who can see it: account types, groups or positions.",
    );
  }
  return audience;
}

/** The settings a chapter field is saved with, or a refusal for the form. */
function settings(input: FieldInput) {
  const options =
    input.kind === "choice" ? input.options.filter((o) => o !== "") : [];
  if (input.kind === "choice" && options.length === 0) {
    throw new InvalidInput("options", "Add at least one option.");
  }
  const audience = audienceOf(input);
  if (input.whoEdits === "nobody") {
    throw new InvalidInput("whoEdits", "Choose who can edit it.");
  }
  return {
    name: input.name,
    kind: input.kind,
    options,
    visibility: input.visibility,
    audience,
    whoDecides: input.whoDecides,
    whoEdits: input.whoEdits,
    askDuringOnboarding: input.askDuringOnboarding,
  };
}

/** Adds one of the chapter's own fields, after every other field. */
export const addProfileField = defineAction({
  name: "profile-fields.add",
  input: fieldInput,
  permission: "change-chapter-settings",
  feature: "roster",
  once: (input) => input,
  run: async ({ tx, input }) => {
    const values = settings(input);
    if (input.id) {
      const [existing] = await tx
        .select({ id: profileFields.id, name: profileFields.name })
        .from(profileFields)
        .where(eq(profileFields.id, input.id));
      // A retry of a save that already went through.
      if (existing) return { ...existing, added: false };
    }
    const [{ last }] = await tx
      .select({ last: max(profileFields.sortOrder) })
      .from(profileFields);
    const [field] = await tx
      .insert(profileFields)
      .values({ ...values, id: input.id, sortOrder: (last ?? -1) + 1 })
      .returning({ id: profileFields.id, name: profileFields.name });
    return { ...field, added: true };
  },
  audit: (_input, field) =>
    field.added
      ? {
          summary: "Added a profile field",
          recordType: "profile-field",
          recordId: field.id,
          recordName: field.name,
        }
      : null,
});

async function findField(tx: Database, id: string): Promise<ProfileField> {
  const field = (await listProfileFields(tx)).find((f) => f.id === id);
  if (!field) throw new NotFound("That field");
  return field;
}

/**
 * Changes a field's settings. On a built-in the name and kind stay as they
 * are, and Name, Contact phone and Contact email are always asked for in
 * onboarding.
 */
export const editProfileField = defineAction({
  name: "profile-fields.edit",
  input: fieldInput.extend({ id: z.uuid() }),
  permission: "change-chapter-settings",
  feature: "roster",
  run: async ({ tx, input }) => {
    const field = await findField(tx, input.id);
    if (!field.builtIn) {
      await tx
        .update(profileFields)
        .set(settings(input))
        .where(eq(profileFields.id, field.id));
      return { id: field.id, name: input.name };
    }

    if (input.name !== field.name || input.kind !== field.kind) {
      throw new InvalidInput(
        "name",
        "This field comes with the app, so it can't be renamed or deleted.",
      );
    }
    const sameSettings =
      input.visibility === field.visibility &&
      input.whoDecides === field.whoDecides &&
      input.whoEdits === field.whoEdits &&
      input.askDuringOnboarding === field.askDuringOnboarding;
    if (field.key === "name" && !sameSettings) {
      throw new InvalidInput("visibility", "Every member always sees names.");
    }
    if (ALWAYS_ASKED.includes(field.key!) && !input.askDuringOnboarding) {
      throw new InvalidInput(
        "askDuringOnboarding",
        "The app always asks for this.",
      );
    }
    // Only an import fills the APOonline dates, whatever's chosen.
    const whoEdits = field.whoEdits === "nobody" ? "nobody" : input.whoEdits;
    if (whoEdits === "nobody" && field.whoEdits !== "nobody") {
      throw new InvalidInput("whoEdits", "Choose who can edit it.");
    }
    await tx
      .update(profileFields)
      .set({
        visibility: input.visibility,
        audience: audienceOf(input),
        whoDecides: input.whoDecides,
        whoEdits,
        askDuringOnboarding: input.askDuringOnboarding,
      })
      .where(eq(profileFields.id, field.id));
    return { id: field.id, name: field.name };
  },
  audit: (_input, field) => ({
    summary: "Changed a profile field",
    recordType: "profile-field",
    recordId: field.id,
    recordName: field.name,
  }),
});

/** Moves one of the chapter's fields up or down among the chapter's own. */
export const moveProfileField = defineAction({
  name: "profile-fields.move",
  input: z.object({ id: z.uuid(), direction: z.enum(["up", "down"]) }),
  permission: "change-chapter-settings",
  feature: "roster",
  run: async ({ tx, input }) => {
    // Two moves at once would each write an order built from the same read.
    await tx
      .select({ id: profileFields.id })
      .from(profileFields)
      .orderBy(profileFields.id)
      .for("update");
    // The ones kept without showing still take their place in the order.
    const all = await listProfileFields(tx, { imported: true });
    const own = all.filter((f) => !f.builtIn);
    const at = own.findIndex((f) => f.id === input.id);
    if (at === -1) {
      if (all.some((f) => f.id === input.id)) {
        throw new InvalidInput(
          "id",
          "Fields that come with the app can't be moved.",
        );
      }
      throw new NotFound("That field");
    }
    const to = input.direction === "up" ? at - 1 : at + 1;
    if (to < 0) throw new InvalidInput("direction", "It's already first.");
    if (to >= own.length) {
      throw new InvalidInput("direction", "It's already last.");
    }
    [own[at], own[to]] = [own[to]!, own[at]!];
    const builtIns = all.length - own.length;
    for (const [i, f] of own.entries()) {
      await tx
        .update(profileFields)
        .set({ sortOrder: builtIns + i })
        .where(eq(profileFields.id, f.id));
    }
    return { id: own[to]!.id, name: own[to]!.name };
  },
  audit: (_input, field) => ({
    summary: "Moved a profile field",
    recordType: "profile-field",
    recordId: field.id,
    recordName: field.name,
  }),
});

/** Deletes one of the chapter's fields and every member's answer to it. */
export const deleteProfileField = defineAction({
  name: "profile-fields.delete",
  input: z.object({ id: z.uuid() }),
  permission: "change-chapter-settings",
  feature: "roster",
  run: async ({ tx, input }) => {
    const field = await findField(tx, input.id);
    if (field.builtIn) {
      throw new InvalidInput(
        "id",
        "This field comes with the app, so it can't be renamed or deleted.",
      );
    }
    const [{ answerCount }] = await tx
      .select({ answerCount: count() })
      .from(profileAnswers)
      .where(
        and(
          eq(profileAnswers.fieldId, field.id),
          isNotNull(profileAnswers.value),
        ),
      );
    // Its answers go with it (the foreign key cascades).
    await tx.delete(profileFields).where(eq(profileFields.id, field.id));
    return { id: field.id, name: field.name, answerCount };
  },
  audit: (_input, field) => ({
    summary: "Deleted a profile field",
    recordType: "profile-field",
    recordId: field.id,
    recordName: field.name,
  }),
});
