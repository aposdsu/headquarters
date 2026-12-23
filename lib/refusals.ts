/** What a refusal says when nobody wrote words for it, in place of the validation library's own. */
export const CHECK_THIS = "Check this and try again.";

/** Why an action said no, when it gave a reason to show, or null. */
export const reasonFor = (result: {
  ok: boolean;
  fieldErrors?: Record<string, string[]>;
}): string | null => Object.values(result.fieldErrors ?? {}).flat()[0] ?? null;
