"use client";

import { Plus, X } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button, wrapsLabel } from "@/components/ui/button";
import { fieldClass, fieldTap } from "@/components/ui/field";
import { StatusLabel } from "@/components/ui/status-label";
import { locationIcon } from "@/components/location-icon";
import { useKeptControl } from "@/components/signed-out/use-kept-control";
import { linkKind } from "@/lib/locations";
import { cn } from "@/lib/utils";

// Location field: one text field for a place, an address or a call link. A
// link is named by its kind at the field's end. Each location gets an
// optional note once it has something in it, and "Add another location"
// adds more. Address suggestions wait for a places service, so a place is
// kept as typed.

export type LocationValue = { key: string; text: string; note: string };

export const newLocation = (): LocationValue => ({
  key: crypto.randomUUID(),
  text: "",
  note: "",
});

export function LocationField({
  id,
  value,
  onChange,
  describedBy,
}: {
  id: string;
  value: LocationValue[];
  onChange: (value: LocationValue[]) => void;
  describedBy?: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  useKeptControl(root, {
    label: "Location",
    get: () => value.map(({ text, note }) => ({ text, note })),
    set: (kept) =>
      onChange(
        (kept as Omit<LocationValue, "key">[]).map((l) => ({
          ...newLocation(),
          ...l,
        })),
      ),
  });
  const added = useRef<string | null>(null);
  useEffect(() => {
    if (!added.current) return;
    document.getElementById(`location-${added.current}`)?.focus();
    added.current = null;
  }, [value]);

  const change = (key: string, patch: Partial<LocationValue>) =>
    onChange(value.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  return (
    <div ref={root} className="flex flex-col gap-4">
      {value.map((l, i) => {
        const kind = linkKind(l.text);
        const Icon = locationIcon(kind);
        return (
          <div key={l.key} className="flex flex-col gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className={cn(fieldTap, "min-w-20 flex-1")}>
                <Icon
                  aria-hidden
                  className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-fg-muted"
                />
                <input
                  id={i === 0 ? id : `location-${l.key}`}
                  aria-label={i === 0 ? "Location" : `Location ${i + 1}`}
                  aria-describedby={describedBy}
                  value={l.text}
                  onChange={(e) => change(l.key, { text: e.target.value })}
                  placeholder="Add a place, address or call link"
                  autoComplete="off"
                  maxLength={500}
                  className={cn(fieldClass(), "pl-9", kind && "pr-32")}
                />
                {kind && (
                  <StatusLabel className="absolute top-1/2 right-2 -translate-y-1/2">
                    {kind}
                  </StatusLabel>
                )}
              </label>
              {value.length > 1 && (
                <Button
                  variant="invisible"
                  size="icon"
                  aria-label={`Remove location ${i + 1}`}
                  onClick={() => onChange(value.filter((x) => x.key !== l.key))}
                >
                  <X aria-hidden className="text-fg-muted" />
                </Button>
              )}
            </div>
            {l.text.trim() && (
              <label className={cn(fieldTap, value.length > 1 && "lg:mr-10")}>
                <input
                  aria-label="Note"
                  value={l.note}
                  onChange={(e) => change(l.key, { note: e.target.value })}
                  // Placeholder copy, not yet worded by the designer.
                  placeholder="Add a note, like Meet at Drop-off 2"
                  autoComplete="off"
                  maxLength={200}
                  className={fieldClass()}
                />
              </label>
            )}
          </div>
        );
      })}
      {value.length < 10 && (
        <Button
          variant="invisible"
          className={cn(wrapsLabel, "-mt-2 self-start text-left")}
          onClick={() => {
            const next = newLocation();
            added.current = next.key;
            onChange([...value, next]);
          }}
        >
          <Plus aria-hidden />
          Add another location
        </Button>
      )}
    </div>
  );
}
