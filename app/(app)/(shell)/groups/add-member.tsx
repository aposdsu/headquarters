"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { address, onDesktop } from "./list";

export type Candidate = {
  id: string;
  name: string;
  initials: string;
  /** What they hold now, or their account type. */
  detail: string;
  account: boolean;
  alumni: boolean;
};

const PHONE = "(max-width: 47.9375rem)";

/** While assigning a term, the next position with nobody in it. */
export type Next = { id: string; name: string; termId: string };

/**
 * "Add member" in one term's part of Holders: type, then choose with the arrow
 * keys and Enter or a tap. Each choice saves at once.
 */
export function AddMember({
  term,
  past,
  members,
  held,
  onAdd,
  busy,
  focus = false,
  next,
}: {
  /** The term's name. */
  term: string;
  /** A term that's over takes anyone on the member list, alumni first. */
  past: boolean;
  members: Candidate[];
  held: string[];
  onAdd: (member: Candidate) => void;
  busy: boolean;
  /** Takes the cursor, on a desktop. */
  focus?: boolean;
  next?: Next | null;
}) {
  const router = useRouter();
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const field = useRef<HTMLInputElement>(null);
  const listId = useId();
  useEffect(() => {
    if (focus && onDesktop()) field.current?.focus({ preventScroll: true });
  }, [focus]);

  const needle = search.trim().toLocaleLowerCase();
  const matches = (m: Candidate) => {
    const name = m.name.toLocaleLowerCase();
    return (
      name.startsWith(needle) ||
      name.split(/\s+/).some((word) => word.startsWith(needle))
    );
  };
  const found = needle ? members.filter(matches) : [];
  const offered = found
    .filter((m) => !held.includes(m.id) && (past || m.account))
    .sort(
      (a, b) =>
        (past ? -1 : 1) * (Number(a.alumni) - Number(b.alumni)) ||
        a.name.localeCompare(b.name),
    );
  const most =
    typeof window !== "undefined" && window.matchMedia(PHONE).matches ? 5 : 6;
  const shown = offered.slice(0, most);
  const none = found.find((m) => !m.account && !held.includes(m.id));
  const says = shown.length
    ? null
    : found.some((m) => held.includes(m.id))
      ? "Already added"
      : !past && none
        ? `${none.name} has no account yet`
        : "No match";

  const goNext = () =>
    next &&
    router.push(address({ kind: "position", id: next.id }, next.termId), {
      scroll: false,
    });

  function choose(m: Candidate) {
    if (busy) return;
    setSearch("");
    setOpen(false);
    setActive(0);
    onAdd(m);
    field.current?.focus();
  }

  return (
    <div className="border-t border-border-muted px-4 py-3">
      <div className="relative lg:max-w-160">
        <input
          ref={field}
          role="combobox"
          aria-label={`Add member, ${term}`}
          aria-expanded={open && needle !== ""}
          aria-controls={listId}
          aria-activedescendant={
            open && shown[active] ? `${listId}-${active}` : undefined
          }
          placeholder="Add member"
          autoComplete="off"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setOpen(true);
            setActive(0);
          }}
          onBlur={() => setOpen(false)}
          onKeyDown={(e) => {
            if (e.key === "Escape") return setOpen(false);
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              const step = e.key === "ArrowDown" ? 1 : -1;
              setActive(Math.min(Math.max(active + step, 0), shown.length - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              if (!needle) goNext();
              else if (open && shown[active]) choose(shown[active]);
            }
          }}
          className={fieldClass()}
        />
        {open && needle !== "" && (
          <div
            // The field keeps focus through a press on a result.
            onMouseDown={(e) => e.preventDefault()}
            className="absolute inset-x-0 top-full z-20 mt-1 rounded-md border border-border-default bg-canvas py-1 shadow-overlay"
          >
            <ul id={listId} role="listbox" aria-label={`Add member, ${term}`}>
              {shown.map((m, i) => (
                <li
                  key={m.id}
                  id={`${listId}-${i}`}
                  role="option"
                  aria-selected={i === active}
                  onClick={() => choose(m)}
                  className={cn(
                    "flex min-h-12 cursor-pointer items-center gap-3 px-3 py-1.5 hover:bg-control-hover",
                    i === active && "bg-control-hover",
                  )}
                >
                  <MemberAvatar initials={m.initials} size={32} />
                  <span className="min-w-0 wrap-anywhere">
                    <span className={cn(TYPE.itemTitle, "block")}>
                      {m.name}
                    </span>
                    {m.detail && (
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {m.detail}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
            {says && (
              <p role="status" className="px-3 py-2 text-fg-muted">
                {says}
              </p>
            )}
          </div>
        )}
      </div>
      {next && (
        <button
          type="button"
          onClick={goNext}
          className={cn("mt-2 rounded-sm text-link", TYPE.small)}
        >
          Next: {next.name} (Enter)
        </button>
      )}
    </div>
  );
}
