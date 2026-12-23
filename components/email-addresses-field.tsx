"use client";

import { CircleAlert, Mail, X } from "lucide-react";
import { useId, useRef } from "react";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { SquareAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { isEmailAddress, splitAddresses } from "@/lib/guests";
import { cn } from "@/lib/utils";

/** The list with what was typed or pasted added, each address once whatever its capitals. */
export function withAddresses(list: string[], raw: string): string[] {
  const next = [...list];
  for (const address of splitAddresses(raw)) {
    if (!address) continue;
    if (next.some((a) => a.toLowerCase() === address.toLowerCase())) continue;
    next.push(address);
  }
  return next;
}

/**
 * A field that takes several email addresses: Enter, a comma or Add puts
 * what's typed on the list, and a pasted list goes on whole. A wrong address
 * stays on the list and says so; the form sends once it's gone.
 */
export function EmailAddressesField({
  label,
  hint,
  text,
  onText,
  addresses,
  onAddresses,
  disabled = false,
}: {
  label: string;
  hint?: string;
  text: string;
  onText: (text: string) => void;
  addresses: string[];
  onAddresses: (addresses: string[]) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  // The list and what's still being typed, as one value.
  useKeptControl(root, {
    label,
    get: () => ({ addresses, text }),
    set: (kept) => {
      const was = kept as { addresses: string[]; text: string };
      onAddresses(was.addresses);
      onText(was.text);
    },
  });
  const take = (raw: string) => {
    onAddresses(withAddresses(addresses, raw));
    onText("");
  };
  return (
    <div ref={root}>
      <Field id={id} label={label} hint={hint}>
        {(props) => (
          <div className="flex flex-wrap gap-2">
            <input
              {...props}
              type="text"
              inputMode="email"
              autoComplete="off"
              autoCapitalize="off"
              disabled={disabled}
              value={text}
              onChange={(e) => onText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== ",") return;
                e.preventDefault();
                take(text);
              }}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData("text");
                if (splitAddresses(pasted).length < 2) return;
                e.preventDefault();
                take(`${text} ${pasted}`);
              }}
              className={cn(fieldClass(), "min-w-20 flex-1")}
            />
            <Button
              disabled={disabled || !text.trim()}
              onClick={() => take(text)}
            >
              Add
            </Button>
          </div>
        )}
      </Field>
      {addresses.length > 0 && (
        <ul
          aria-label={label}
          className="mt-2 overflow-hidden rounded-md border border-border-default"
        >
          {addresses.map((address) => {
            const wrong = !isEmailAddress(address);
            return (
              <li
                key={address}
                className="flex min-h-14 flex-wrap items-center gap-3 border-border-muted px-4 not-first:border-t max-lg:py-1 lg:min-h-11"
              >
                <SquareAvatar
                  icon={wrong ? CircleAlert : Mail}
                  size={32}
                  className={
                    wrong ? "bg-danger-muted text-danger-fg" : undefined
                  }
                />
                <span className="min-w-20 flex-1">
                  <span className="block truncate">{address}</span>
                  {wrong && (
                    <span className={cn("block text-danger-fg", TYPE.small)}>
                      Not an email address.
                    </span>
                  )}
                </span>
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Remove ${address}`}
                  disabled={disabled}
                  onClick={() =>
                    onAddresses(addresses.filter((a) => a !== address))
                  }
                  className="-mr-2"
                >
                  <X aria-hidden className="text-fg-muted" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
