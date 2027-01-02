import { Briefcase, Users } from "lucide-react";
import type { ReactNode } from "react";
import { MemberAvatar, SquareAvatar } from "@/components/ui/avatar";
import type { Holder, HolderKind } from "@/server/roles";

// The words and avatars every Permissions page uses for who a grant is
// given to, so the pages agree.

const KIND: Record<HolderKind, string> = {
  group: "Group",
  position: "Position",
  "account-type": "Account type",
  member: "Member",
};

export const kindName = (kind: HolderKind) => KIND[kind];

/** "Group: Executive Board · Spring 2027", or "Assigned to Alex Kim · Spring 2027". */
export function grantLine(holder: Holder, termName: string, leads?: boolean) {
  const who = leads
    ? `Leads ${holder.name}`
    : holder.kind === "member"
      ? `Assigned to ${holder.name}`
      : `${KIND[holder.kind]}: ${holder.name}`;
  return `${who} · ${termName}`;
}

/** A member's circle with initials, or a square with an icon for anything else. */
export function HolderAvatar({
  holder,
  small = false,
}: {
  holder: Pick<Holder, "kind" | "name">;
  /** 24px, for desktop rows; otherwise 32px, 24px on desktop. */
  small?: boolean;
}) {
  const desktop = small ? undefined : "lg:size-6 lg:text-xs";
  if (holder.kind !== "member") {
    return (
      <SquareAvatar
        icon={holder.kind === "position" ? Briefcase : Users}
        size={small ? 24 : 32}
        className={desktop}
      />
    );
  }
  return (
    <MemberAvatar
      initials={initialsOf(holder.name)}
      size={small ? 24 : 32}
      className={desktop}
    />
  );
}

/** "AK" for "Alex Kim": the first letters of the first and last words. */
export const initialsOf = (name: string) => {
  const words = name.split(/\s+/).filter(Boolean);
  return (
    ([...(words[0] ?? "")][0] ?? "") +
    (words.length > 1 ? [...words.at(-1)!][0]! : "")
  ).toLocaleUpperCase();
};

/** Said only without JavaScript: these pages' buttons, tabs and forms need it. */
export function NeedsJavaScript({ children }: { children: ReactNode }) {
  return (
    <noscript>
      <p className="mb-4 rounded-md border border-border-default bg-canvas-subtle px-3 py-2">
        {children}
      </p>
    </noscript>
  );
}
