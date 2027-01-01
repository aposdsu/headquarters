export type Problems = {
  label?: string;
  options?: string;
  /** Goes back to an earlier section: the message, and the select to change. */
  loop?: { message: string; field: string };
};

export const UNTITLED = "Untitled question";
export const LOOP = "Choose a later section or Submit form.";
