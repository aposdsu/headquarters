import { can } from "@/server/permissions/check";

/** What Reports says when the chapter has no term yet, by who can add one. */
export function noTerm(access: Parameters<typeof can>[0]): string {
  return can(access, "change-chapter-settings")
    ? "Add a term first, in Settings › Terms."
    : "There's no term yet. An admin adds one in Settings › Terms.";
}
