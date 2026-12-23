"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ReactNode } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { UnderlineTabs } from "@/components/ui/underline-tabs";
import { cn } from "@/lib/utils";
import type { LostStatus } from "@/server/members/removal";
import { RestoreButton } from "../remove-member";

// Phones and tablets: a row per member with Restore under the text.
// Desktop: a table of name, when, by whom and Restore. A deleted account has
// an "Account deleted" label where Restore would be.

export type RemovedItem = {
  id: string;
  name: string;
  initials: string;
  photoUrl: string | null;
  /** "Mar 15": when they were removed, or when the account was deleted. */
  on: string;
  /** Who removed them (or deleted the account), or null for an officer since deleted. */
  by: string | null;
  deleted: boolean;
  /** Their status, when it was deleted while they were away. */
  lost: LostStatus | null;
};

export function RemovedView({
  items,
  profilesOn,
  canRestore,
  counts,
}: {
  items: RemovedItem[];
  profilesOn: boolean;
  /** The officer may remove members, so may restore them. */
  canRestore: boolean;
  /** The other tabs' counts, or null where the officer doesn't see the tab. */
  counts: { members: number | null; invitations: number | null };
}) {
  const router = useRouter();
  const name = (item: RemovedItem) =>
    profilesOn ? (
      <Link href={`/members/${item.id}`} className="text-link">
        {item.name}
      </Link>
    ) : (
      item.name
    );
  const removedLine = (item: RemovedItem) =>
    `${item.deleted ? "Account deleted" : "Removed"} ${item.on}${item.by ? ` by ${item.by}` : ""}`;
  const action = (item: RemovedItem, className?: string) =>
    item.deleted ? (
      <StatusLabel>Account deleted</StatusLabel>
    ) : (
      canRestore && (
        <RestoreButton
          memberId={item.id}
          name={item.name}
          lost={item.lost}
          className={className}
        />
      )
    );

  return (
    <Page title="Membership" width="list">
      <UnderlineTabs
        label="Membership"
        tabs={[
          ...(counts.members === null
            ? []
            : [{ value: "members", label: "Members", count: counts.members }]),
          ...(counts.invitations === null
            ? []
            : [
                {
                  value: "invitations",
                  label: "Invitations",
                  count: counts.invitations,
                },
              ]),
          { value: "removed", label: "Removed", count: items.length },
        ]}
        value="removed"
        onChange={(tab) => {
          if (tab === "members") router.push("/members/manage");
          if (tab === "invitations") router.push("/members/invitations");
        }}
        className="mb-4 border-b border-border-default max-md:-mx-4 max-md:px-4"
      />
      <section
        aria-labelledby="removed-box"
        className="overflow-hidden rounded-md border border-border-default"
      >
        <div className="flex min-h-12 items-center border-b border-border-default bg-canvas-subtle px-4 py-3">
          <h2 id="removed-box" className={TYPE.sectionTitle}>
            {items.length} removed
          </h2>
        </div>
        {items.length === 0 ? (
          <p className="px-4 py-4 text-fg-muted">No one has been removed.</p>
        ) : (
          <>
            <ul className="lg:hidden">
              {items.map((item) => (
                <li
                  key={item.id}
                  className="flex gap-3 border-border-muted px-4 py-3 not-first:border-t"
                >
                  <MemberAvatar
                    initials={item.initials}
                    photoUrl={item.photoUrl}
                    size={40}
                  />
                  <div className="min-w-0 flex-1">
                    <p className={cn("truncate", TYPE.itemTitle)}>
                      {name(item)}
                    </p>
                    <p className={cn("text-fg-muted", TYPE.small)}>
                      {removedLine(item)}
                    </p>
                    {!item.deleted && action(item, "mt-2")}
                  </div>
                  {item.deleted && (
                    <div className="shrink-0">{action(item)}</div>
                  )}
                </li>
              ))}
            </ul>
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className={cn("text-fg-muted", TYPE.small)}>
                    <Th>Name</Th>
                    <Th>Removed</Th>
                    <Th>By</Th>
                    <th className="w-12 px-4 py-2">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {items.map((item) => (
                    <tr
                      key={item.id}
                      className="border-t border-border-muted align-middle"
                    >
                      <td className={cn("px-4 py-2", TYPE.itemTitle)}>
                        <span className="flex items-center gap-2">
                          <MemberAvatar
                            initials={item.initials}
                            photoUrl={item.photoUrl}
                            size={24}
                          />
                          {name(item)}
                        </span>
                      </td>
                      <td className="px-4 py-2 whitespace-nowrap">{item.on}</td>
                      <td className="px-4 py-2">
                        {item.by ?? <span className="text-fg-muted">—</span>}
                      </td>
                      <td className="px-4 py-2 text-right">{action(item)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </Page>
  );
}

function Th({ children }: { children: ReactNode }) {
  return (
    <th scope="col" className="px-4 py-2 font-semibold">
      {children}
    </th>
  );
}
