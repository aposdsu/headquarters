import type { ComponentProps } from "react";
import { typePhone } from "@/lib/phone";

/** A phone field that puts the number in the standard form as it's typed. */
export function PhoneInput({
  value,
  onChange,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type"> & {
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <input
      autoComplete="tel"
      {...props}
      type="tel"
      inputMode="tel"
      value={value}
      onChange={(e) => {
        const input = e.target;
        const next = typePhone(
          {
            value: input.value,
            caret: input.selectionStart ?? input.value.length,
          },
          value,
          (e.nativeEvent as InputEvent).inputType,
        );
        // Set here, so the caret is where the person was editing and not at
        // the end once React writes the value.
        if (next.value !== input.value) {
          input.value = next.value;
          input.setSelectionRange(next.caret, next.caret);
        }
        onChange(next.value);
      }}
    />
  );
}
