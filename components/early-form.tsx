"use client";

import { useLayoutEffect, useRef, type ComponentProps } from "react";
import { flushSync } from "react-dom";

type Props = Omit<ComponentProps<"form">, "action" | "method" | "ref">;

/**
 * A form whose button can be pressed before the page's scripts have loaded, as
 * on a slow connection. The press is held, and once they have, the form submits
 * with what was typed, as it does for any later press. Without JavaScript the
 * press does nothing, so a password is never sent or put in the address.
 */
export function EarlyForm(props: Props) {
  const form = useRef<HTMLFormElement>(null);

  // What was typed so far is only in the fields. The form's own state takes it
  // over right away, since its next render would empty them. One at a time, as
  // typing does: a form may keep several fields in one value.
  useLayoutEffect(() => {
    const typed = [...form.current!.elements].filter(isTyped).map((field) => ({
      field,
      value: field.value,
    }));
    queueMicrotask(() => {
      for (const { field, value } of typed) {
        flushSync(() => announce(field, value));
      }
    });
  }, []);

  // React resets a form once its action has run, which would show a dropdown as
  // not chosen while the form's state still has the choice.
  useLayoutEffect(() => {
    const element = form.current!;
    const keep = (event: Event) => event.preventDefault();
    element.addEventListener("reset", keep);
    return () => element.removeEventListener("reset", keep);
  }, []);

  // React holds a press only for a form with an action, and runs the action
  // once the page is ready. Every other press goes to `onSubmit`, which
  // prevents the action.
  const submitHeld = () => {
    setTimeout(() => form.current?.requestSubmit());
  };
  return <form {...props} ref={form} action={submitHeld} />;
}

type Typed = HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement;

/** Whether a field holds something other than what the page came with. */
function isTyped(field: Element): field is Typed {
  if (field instanceof HTMLSelectElement) {
    return [...field.options].some((o) => o.selected !== o.defaultSelected);
  }
  if (field instanceof HTMLInputElement) {
    return (
      !["checkbox", "radio", "file", "hidden"].includes(field.type) &&
      field.value !== field.defaultValue
    );
  }
  return (
    field instanceof HTMLTextAreaElement && field.value !== field.defaultValue
  );
}

/**
 * Tells React of a value it hasn't seen change. It only hears of one that
 * differs from the last it saw, so the field holds another first.
 */
function announce(field: Typed, value: string) {
  field.value = value ? "" : " ";
  Object.getOwnPropertyDescriptor(
    Object.getPrototypeOf(field) as object,
    "value",
  )?.set?.call(field, value);
  const event = field instanceof HTMLSelectElement ? "change" : "input";
  field.dispatchEvent(new Event(event, { bubbles: true }));
}
