"use client";

import {
  ArrowDown,
  ArrowUp,
  Ellipsis,
  Pencil,
  Plus,
  Trash2,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useKeptPage } from "@/components/kept-page";
import { Button, buttonClass } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, within15s } from "@/lib/utils";
import type { AccountTypeRow, GivenToType } from "@/server/account-types";
import { moveType } from "../../actions";
import { DeleteAccountTypeDialog, rosterTab } from "./delete-dialog";

// Account types: rows on phones, a table from tablet up, every action on the
// row's "…" menu. Each change saves on its own.

const small =
  "text-[0.8125rem] leading-4.5 md:text-sm md:leading-5 lg:text-xs lg:leading-4.5";
const itemTitle =
  "text-[0.9375rem] leading-5 font-semibold md:leading-5.5 lg:text-sm lg:leading-5";

/** "1st", "2nd", "11th", "22nd". */
function ordinal(n: number) {
  const teen = n % 100 >= 11 && n % 100 <= 13;
  const suffix = teen ? "th" : (["st", "nd", "rd"][(n % 10) - 1] ?? "th");
  return `${n}${suffix}`;
}

const countText = (n: number) => `${n} member${n === 1 ? "" : "s"} this term`;

export function AccountTypesList({
  types,
  given,
  rosterOn,
  order,
}: {
  types: AccountTypeRow[];
  /** What each type was given, which deleting it takes away. */
  given: Record<string, GivenToType>;
  /** The Members page is on, so counts can link to its tabs. */
  rosterOn: boolean;
  /** The graduation order's account type ids, or null to leave its column out. */
  order: string[] | null;
}) {
  const [deleting, setDeleting] = useState<AccountTypeRow | null>(null);
  const [busy, setBusy] = useState(false);
  // Saved apart from the form, so a page kept by a refused save shows it too.
  const { showLatest } = useKeptPage();
  // What was just moved keeps keyboard focus once the page re-renders.
  const [focus, setFocus] = useState<string | null>(null);
  useEffect(() => {
    if (focus) document.getElementById(focus)?.focus();
  }, [focus, types]);

  async function move(type: AccountTypeRow, direction: "up" | "down") {
    setBusy(true);
    try {
      const result = await within15s(moveType({ id: type.id, direction }));
      if (!result.ok) throw new Error(result.error);
      setFocus(`more-${type.id}`);
      showLatest();
      toast.success("Moved.");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't move the account type. Try again.");
    } finally {
      setBusy(false);
    }
  }

  const menu = (type: AccountTypeRow, i: number) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={busy}>
        <Button
          id={`more-${type.id}`}
          variant="invisible"
          size="icon"
          aria-label={`More for ${type.name}`}
          className="-mr-2"
        >
          <Ellipsis aria-hidden className="text-fg-muted" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        aria-labelledby={`more-${type.id}`}
        align="end"
        className="min-w-48"
      >
        <DropdownMenuItem asChild>
          <Link href={`/settings/chapter/account-types/${type.id}`}>
            <Pencil aria-hidden />
            Edit
          </Link>
        </DropdownMenuItem>
        {i > 0 && (
          <DropdownMenuItem onSelect={() => void move(type, "up")}>
            <ArrowUp aria-hidden />
            Move up
          </DropdownMenuItem>
        )}
        {i < types.length - 1 && (
          <DropdownMenuItem onSelect={() => void move(type, "down")}>
            <ArrowDown aria-hidden />
            Move down
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() => setDeleting(type)}
          className="text-danger-fg [&_svg]:text-danger-fg"
        >
          <Trash2 aria-hidden />
          Delete…
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );

  const add = (className?: string) => (
    <Link
      href="/settings/chapter/account-types/new"
      className={buttonClass("primary", "small", className)}
    >
      <Plus aria-hidden />
      New account type
    </Link>
  );

  if (types.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-md border border-border-default p-8 text-center">
        <Users aria-hidden className="size-6 text-fg-muted" />
        <p className="text-base leading-6 font-semibold">
          No account types yet
        </p>
        <p className="text-fg-muted">
          Add the kinds of member your chapter has, like Potential New Member,
          Active and Alumni.
        </p>
        {add("mt-2 h-9 md:h-10 lg:h-8")}
      </div>
    );
  }

  return (
    <div>
      <section
        aria-labelledby="account-types-box"
        className="@container overflow-hidden rounded-md border border-border-default"
      >
        <div className="flex min-h-12 items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3 @max-[16rem]:flex-wrap">
          <h3
            id="account-types-box"
            className="text-base leading-6 font-semibold"
          >
            Account types
          </h3>
          <span className="min-w-5.5 rounded-full bg-counter-bg px-[7px] text-center text-xs leading-5 font-medium tabular-nums">
            {types.length}
          </span>
          <div className="ml-auto hidden md:block">{add()}</div>
        </div>

        <ul className="md:hidden">
          {types.map((type, i) => (
            <li
              key={type.id}
              className="flex min-h-14 items-center gap-3 border-border-muted px-4 py-2 not-first:border-t"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-avatar-bg">
                <Users aria-hidden className="size-4 text-fg-muted" />
              </span>
              <Link
                href={`/settings/chapter/account-types/${type.id}`}
                className="min-w-0 flex-1"
              >
                <span className={cn(itemTitle, "block truncate")}>
                  {type.name}
                </span>
                <span className={cn("block text-fg-muted", small)}>
                  {type.buildsOnName ? `Builds on ${type.buildsOnName} · ` : ""}
                  {countText(type.memberCount)}
                </span>
              </Link>
              {menu(type, i)}
            </li>
          ))}
        </ul>

        <div className="hidden overflow-x-auto md:block">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr className={cn("text-fg-muted", small)}>
                <Th>Account type</Th>
                <Th>Builds on</Th>
                {order && <Th>Graduation order</Th>}
                <Th className="text-right">Members this term</Th>
                <th className="w-12 px-4 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {types.map((type, i) => (
                <tr
                  key={type.id}
                  className="border-t border-border-muted align-middle"
                >
                  <td className="px-4 py-2">
                    <Link
                      href={`/settings/chapter/account-types/${type.id}`}
                      className={cn(itemTitle, "text-link")}
                    >
                      {type.name}
                    </Link>
                  </td>
                  <td className="px-4 py-2">
                    {type.buildsOnName ?? (
                      <span className="text-fg-muted">Nothing</span>
                    )}
                  </td>
                  {order && (
                    <td className="px-4 py-2 tabular-nums">
                      {order.includes(type.id) ? (
                        ordinal(order.indexOf(type.id) + 1)
                      ) : (
                        <span className="text-fg-muted">Not in it</span>
                      )}
                    </td>
                  )}
                  <td className="px-4 py-2 text-right tabular-nums">
                    {rosterOn && type.memberCount > 0 ? (
                      <Link href={rosterTab(type.id)} className="text-link">
                        {type.memberCount}
                      </Link>
                    ) : (
                      type.memberCount
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">{menu(type, i)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <div className="mt-2 md:hidden">{add("w-full h-9")}</div>

      <DeleteAccountTypeDialog
        type={deleting}
        types={types}
        given={given}
        rosterOn={rosterOn}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setFocus(null);
          showLatest();
        }}
      />
    </div>
  );
}

function Th({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <th scope="col" className={cn("px-4 py-2 font-semibold", className)}>
      {children}
    </th>
  );
}
