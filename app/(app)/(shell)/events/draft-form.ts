import type { AddedFile } from "@/components/add-file-dialog";
import type { EventValues, When } from "./event-form";
import type { RepeatState } from "./repeat-fields";

/**
 * What a draft keeps of the new event form: everything it holds that isn't a
 * default, in the shapes the form reads back.
 */
export type DraftForm = {
  values: EventValues;
  added: AddedFile[];
  repeat: RepeatState;
  /** The sign-up lock when it was chosen; null while it follows the start. */
  lock: When | null;
  makeChat: boolean;
  chatEach: boolean;
};

/** A draft's form as the server kept it, or null when it isn't one this form can read. */
export function readDraftForm(form: Record<string, unknown>): DraftForm | null {
  const { values, added, repeat } = form;
  if (!values || typeof values !== "object") return null;
  if (!Array.isArray(added) || !repeat || typeof repeat !== "object") {
    return null;
  }
  return form as DraftForm;
}

/** What the Drafts list shows of a draft's form. */
export function draftSummary(form: Record<string, unknown>) {
  const values = form.values as
    | {
        title?: string;
        calendar?: string;
        attendCredit?: { requirementId?: string }[];
        start?: { date?: string; time?: number | null };
      }
    | undefined;
  return {
    title: values?.title?.trim() ?? "",
    date: values?.start?.date || null,
    time: values?.start?.time ?? null,
    calendar: values?.calendar ?? null,
    /** The requirement "main" stands for. */
    mainRequirement: values?.attendCredit?.[0]?.requirementId || null,
  };
}
