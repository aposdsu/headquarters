"use client";

import { Plus, X } from "lucide-react";
import { useRef } from "react";
import { PickFromButton } from "@/components/member-picker";
import { useKeptRows } from "@/components/signed-out/use-kept-rows";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { LinkChoice } from "@/server/linked-events";

// The event form's Linked events section: the parts of this event's set,
// this one fixed, and "Add an event". Changes are kept with the form and
// saved with it.

export type Part = {
  id: string;
  title: string;
  date: string;
  at: number;
};

export type LinkedValue = {
  /** This event, which every part list includes. */
  here: Part;
  /** The set it's in when the form opened; none while it isn't linked. */
  linkId: string | null;
  /** Every part in date order, this event included; empty while it's alone. */
  parts: Part[];
  /** The member can edit every part; otherwise the set is shown, not changed. */
  changeable: boolean;
};

const keyed = (parts: Part[]) => parts.map((p) => ({ ...p, key: p.id }));

export function LinkedEventsField({
  value,
  saved,
  title,
  choices,
  onChange,
}: {
  value: LinkedValue;
  /** The parts as they're saved; empty while the event isn't linked. */
  saved: Part[];
  /** This event's title as typed. */
  title: string;
  choices: LinkChoice[];
  onChange: (parts: Part[]) => void;
}) {
  const { here, parts } = value;
  const chosen = new Set(parts.map((p) => p.id));
  const box = useRef<HTMLElement>(null);
  useKeptRows(box, {
    label: "Linked events",
    rows: keyed(parts),
    saved: keyed(saved),
    nameOf: () => "",
    onRestore: (rows) => {
      // An event kept may be gone, or can't be linked any more.
      const known = [here, ...saved, ...choices];
      const left = known.filter(
        (p, i) =>
          rows.some((r) => r.id === p.id) &&
          known.findIndex((k) => k.id === p.id) === i,
      );
      onChange(left.length > 1 ? left.sort((a, b) => a.at - b.at) : []);
    },
  });
  const add = (id: string) => {
    const picked = choices.find((c) => c.id === id);
    if (!picked) return;
    const next = parts.length ? parts : [here];
    onChange([...next, picked].sort((a, b) => a.at - b.at));
  };
  const remove = (id: string) => {
    const left = parts.filter((p) => p.id !== id);
    // A single part isn't a link.
    onChange(left.length > 1 ? left : []);
  };
  return (
    <section ref={box} className="flex flex-col gap-4">
      <h2 className={TYPE.sectionTitle}>Linked events</h2>
      <div>
        <p className={cn("text-fg-muted", TYPE.small)}>
          Each part gives its own credit. A member gets every part&apos;s credit
          once they&apos;ve attended every part that still exists. An excused
          part counts as attended.
        </p>
        {parts.length > 1 && (
          <ul className="mt-2 overflow-hidden rounded-md border border-border-default">
            {parts.map((part) => {
              const mine = part.id === here.id;
              const name = mine ? title.trim() || here.title : part.title;
              return (
                <li
                  key={part.id}
                  className="flex flex-wrap items-center gap-3 px-4 py-2.5 not-first:border-t not-first:border-border-muted md:py-3"
                >
                  <span className="min-w-20 flex-1">
                    <span className={cn("block truncate", TYPE.itemTitle)}>
                      {name}
                    </span>
                    <span className={cn("block text-fg-muted", TYPE.small)}>
                      {mine ? `${part.date} · This event` : part.date}
                    </span>
                  </span>
                  {!mine && value.changeable && (
                    <Button
                      variant="invisible"
                      size="icon"
                      aria-label={`Remove ${part.title}`}
                      onClick={() => remove(part.id)}
                    >
                      <X aria-hidden className="text-fg-muted" />
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {value.changeable && (
          <div className="mt-2">
            <PickFromButton
              items={choices
                .filter((c) => !chosen.has(c.id))
                .map((c) => ({
                  id: c.id,
                  name: c.title,
                  initials: "",
                  detail: c.detail,
                }))}
              avatars={false}
              onPick={add}
              label="Search events"
              placeholder="Search events"
              noMatch={(search) => `No events match "${search}".`}
            >
              <Plus aria-hidden />
              Add an event
            </PickFromButton>
          </div>
        )}
      </div>
    </section>
  );
}
