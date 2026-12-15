import type { ProfileField } from "@/server/profile-fields";

// What the Profile fields screens show of each field.

export type FieldRow = ProfileField & {
  /** How many members answered it, for "Delete field?". */
  answerCount: number;
  /** Who sees a field shown to "some" people ("Actives and PNMs"). */
  audienceName?: string;
};

export const LIST = "/settings/chapter/profile-fields";

export const KIND_LABEL: Record<ProfileField["kind"], string> = {
  "short-text": "Short text",
  paragraph: "Paragraph",
  date: "Date",
  choice: "Choice from a list",
};

/** "Short text · Every member · Each member chooses · The member and officers edit it" */
export function rowLine(f: FieldRow): string {
  const who = {
    everyone: "Every member",
    some: f.audienceName || "Only some people",
    officers: "Officers",
    private: "Private",
  }[f.visibility];
  // Only "Each member chooses" and "The member and officers edit it" are
  // worded by the designer; the rest is placeholder copy.
  const decides =
    f.whoDecides === "member" ? "Each member chooses" : "Set by the chapter";
  const edits = {
    "member-and-officers": "The member and officers edit it",
    "only-officers": "Only officers edit it",
    nobody: "Only the APOonline import fills it",
  }[f.whoEdits];
  return [KIND_LABEL[f.kind], who, decides, edits].join(" · ");
}
