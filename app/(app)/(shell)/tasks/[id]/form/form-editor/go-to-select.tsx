"use client";

import { SUBMIT } from "@/server/task-form-model";
import { NEXT, type SectionDraft } from "../draft";

/** Where a section or an option goes: the next section, a named one, or the end. */
export function GoToSelect({
  value,
  at,
  sections,
  nextLabel,
  named,
  onChange,
  className,
  ...props
}: {
  /** NEXT, SUBMIT or a section's key. */
  value: string;
  /** The section it's in, counting from 0. */
  at: number;
  sections: SectionDraft[];
  nextLabel: string;
  /** The words for section 3, "Go to section 3" say, before its title. */
  named: (number: number) => string;
  onChange: (value: string) => void;
} & Omit<React.ComponentProps<"select">, "value" | "onChange">) {
  const last = at === sections.length - 1;
  return (
    <select
      {...props}
      // After the last section comes the end of the form.
      value={last && value === NEXT ? SUBMIT : value}
      onChange={(e) => onChange(e.target.value)}
      className={className}
    >
      {!last && <option value={NEXT}>{nextLabel}</option>}
      {sections.map(
        (s, i) =>
          // Its own section shows only once a move has made it the choice.
          (i !== at || value === s.key) && (
            <option key={s.key} value={s.key}>
              {named(i + 1)}
              {s.title.trim() && `: ${s.title.trim()}`}
            </option>
          ),
      )}
      <option value={SUBMIT}>Submit form</option>
    </select>
  );
}
