"use client";

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Counter } from "@/components/ui/label";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import { midSentence } from "@/lib/mid-sentence";
import { cn } from "@/lib/utils";
import type { ProfilesToFix, ProfileToFix } from "@/server/missing-fields";

const ROWS = 10;
const MEMBERSHIP = "/members/manage";

const count = (n: number) => n.toLocaleString("en-US");

/** Who is missing a field, and whose email bounces: a table on desktop, rows below it. */
export function ProfilesView({
  missing,
  bounces,
  leftOut,
  canFix,
}: ProfilesToFix & {
  /** Whether "Fix in Membership" is offered. */
  canFix: boolean;
}) {
  const [chosen, setChosen] = useState("any");

  const fields = new Map<string, { name: string; members: number }>();
  for (const { id, name } of missing.flatMap((m) => m.fields)) {
    fields.set(id, { name, members: (fields.get(id)?.members ?? 0) + 1 });
  }
  // Once nobody is missing the chosen field, it's gone from the list.
  const field = fields.has(chosen) ? chosen : "any";
  const shown =
    field === "any"
      ? missing
      : missing.filter((m) => m.fields.some((f) => f.id === field));
  const options = [
    { value: "any", label: "Any field" },
    ...[...fields]
      .sort(([, a], [, b]) => b.members - a.members)
      .map(([id, f]) => ({
        value: id,
        label: `${f.name} (${count(f.members)})`,
      })),
  ];
  const names = (m: (typeof missing)[number]) =>
    m.fields.map((f) => f.name).join(", ");
  const show = (className: string) =>
    missing.length > 0 && (
      <div className={cn("flex items-center gap-2", className)}>
        <span aria-hidden className={cn("font-semibold", TYPE.small)}>
          Show
        </span>
        <Select
          aria-label="Show"
          value={field}
          onChange={setChosen}
          options={options}
          className="lg:w-56"
        />
      </div>
    );

  return (
    <div className="flex flex-col gap-4">
      <FixBox
        id="missing-fields"
        title="Missing fields"
        rows={shown}
        list={field}
        empty={`${leftOut ? `Everyone except ${midSentence(leftOut)}` : "Every profile"} has the fields your chapter asks for.`}
        fix={canFix && `${MEMBERSHIP}?missing=${field}`}
        aside={show("max-lg:hidden")}
        above={
          <>
            {leftOut && (
              <p
                className={cn(
                  "border-b border-border-muted px-4 py-2 text-fg-muted",
                  TYPE.small,
                )}
              >
                {leftOut} aren&apos;t included.
              </p>
            )}
            {missing.length > 0 && (
              <div className="border-b border-border-muted px-4 py-2 lg:hidden">
                {show("")}
              </div>
            )}
          </>
        }
        columns={["Missing", "Account type", "Last signed in"]}
        cells={(m) => [names(m), m.accountType, m.lastSignedIn ?? "Never"]}
        under={(m) => (
          <p className={cn("text-fg-muted", TYPE.small)}>Missing: {names(m)}</p>
        )}
      />
      <FixBox
        id="email-bounces"
        title="Email bounces"
        rows={bounces}
        empty="No emails are bouncing."
        fix={canFix && `${MEMBERSHIP}?bounces=1`}
        columns={["Email", "Bounced", "Account type"]}
        cells={(m) => [m.email ?? "–", m.bouncedOn, m.accountType]}
        under={(m) => (
          <>
            {m.email && (
              <p className={cn("break-words text-fg-muted", TYPE.small)}>
                {m.email}
              </p>
            )}
            <p className={cn("text-danger-fg", TYPE.small)}>
              Bounced {m.bouncedOn}
            </p>
          </>
        )}
      />
    </div>
  );
}

function FixBox<T extends ProfileToFix>({
  id,
  title,
  rows,
  list = "",
  empty,
  fix,
  aside,
  above,
  columns,
  cells,
  under,
}: {
  id: string;
  title: string;
  rows: T[];
  /** Which list the rows are: a different one starts from its first rows. */
  list?: string;
  /** What it says with no rows. */
  empty: string;
  /** Membership's table filtered to the same people, for someone who may. */
  fix: string | false;
  aside?: ReactNode;
  /** Rows between the header and the members. */
  above?: ReactNode;
  /** The table's columns after Member. */
  columns: string[];
  cells: (row: T) => ReactNode[];
  /** What goes under the name on tablets and phones. */
  under: (row: T) => ReactNode;
}) {
  const [allOf, setAllOf] = useState<string | null>(null);
  const shown = allOf === list ? rows : rows.slice(0, ROWS);
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-md border border-border-default bg-canvas"
    >
      <div className="flex min-h-12 flex-wrap items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-2">
        <h2 id={id} className={TYPE.sectionTitle}>
          {title}
        </h2>
        <Counter>{count(rows.length)}</Counter>
        <div className="ml-auto flex items-center gap-4">
          {aside}
          {fix && rows.length > 0 && (
            <Link href={fix} prefetch={false} className="text-link">
              Fix in Membership
            </Link>
          )}
        </div>
      </div>
      {above}
      {rows.length === 0 ? (
        <p className="flex min-h-11 items-center px-4 py-3 text-fg-muted">
          {empty}
        </p>
      ) : (
        <>
          <div
            role="region"
            aria-label={`Table of ${title.toLowerCase()}`}
            tabIndex={0}
            className="overflow-x-auto max-lg:hidden"
          >
            <table className="w-full border-collapse text-left">
              <thead className="bg-canvas-subtle">
                <tr
                  className={cn(
                    "border-b border-border-default text-fg-muted",
                    TYPE.label,
                  )}
                >
                  {["Member", ...columns].map((name, i) => (
                    <th
                      key={name}
                      scope="col"
                      className={cn(
                        "h-9 px-4 font-semibold whitespace-nowrap",
                        i === 0 && "sticky left-0 z-10 bg-canvas-subtle",
                      )}
                    >
                      {name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {shown.map((row) => (
                  <tr
                    key={row.memberId}
                    className="h-11 border-b border-border-muted last:border-b-0"
                  >
                    <td className="sticky left-0 z-10 bg-canvas px-4 py-2">
                      <span className="flex items-center gap-2">
                        <MemberAvatar initials={row.initials} size={24} />
                        <Link
                          href={`/members/${row.memberId}`}
                          prefetch={false}
                          className="font-semibold text-link hover:underline"
                        >
                          {row.name}
                        </Link>
                      </span>
                    </td>
                    {cells(row).map((cell, i) => (
                      <td key={columns[i]} className="px-4 py-2">
                        {cell}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ul className="lg:hidden">
            {shown.map((row) => (
              <li
                key={row.memberId}
                className="relative flex gap-3 border-b border-border-muted px-4 py-3 last:border-b-0 hover:bg-control-hover"
              >
                <MemberAvatar initials={row.initials} size={32} />
                <div className="min-w-0 flex-1">
                  {/* The link covers the row, so the whole row opens it. */}
                  <Link
                    href={`/members/${row.memberId}`}
                    prefetch={false}
                    className="font-semibold after:absolute after:inset-0"
                  >
                    {row.name}
                  </Link>
                  {under(row)}
                </div>
              </li>
            ))}
          </ul>
          {shown.length < rows.length && (
            <button
              type="button"
              onClick={() => setAllOf(list)}
              aria-label={`Show all ${count(rows.length)} in ${title}`}
              className={cn(
                "flex w-full items-center border-t border-border-muted px-4 py-2.5 text-link hover:bg-control-hover max-lg:min-h-11",
                TYPE.body,
              )}
            >
              Show all
            </button>
          )}
        </>
      )}
    </section>
  );
}
