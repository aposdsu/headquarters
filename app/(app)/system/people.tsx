import { Ellipsis, Mail, Plus } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";

// The parts Admins and System admins are both built from, so the two pages
// stay one design with different people: the line under the title, the main
// button, and the rows.

/** The small line under the page's title: what these people can do. */
export function PeopleLine({ children }: { children: ReactNode }) {
  return <span className={cn("block", TYPE.small)}>{children}</span>;
}

/**
 * The page's main button: green with its name on tablets and desktop, and on
 * phones a default button with the `plus` icon and its name.
 */
export function AddPersonButton({
  label,
  onClick,
}: {
  label: string;
  onClick: () => void;
}) {
  return (
    <>
      <Button variant="primary" onClick={onClick} className="max-md:hidden">
        {label}
      </Button>
      <Button onClick={onClick} className="w-full md:hidden">
        <Plus aria-hidden />
        {label}
      </Button>
    </>
  );
}

const AVATAR = "lg:size-8 lg:text-[0.8125rem]";

/** Their photo or initials, 40px on phones and tablets and 32px on desktop. */
export function PersonAvatar({
  initials,
  photoUrl,
}: {
  initials: string;
  /** Left out only where the photo isn't loaded yet. */
  photoUrl?: string | null;
}) {
  return (
    <MemberAvatar
      initials={initials}
      photoUrl={photoUrl ?? null}
      size={40}
      className={AVATAR}
    />
  );
}

/** In a person's place until they've set their login up. */
export function WaitingAvatar() {
  return (
    <span
      aria-hidden
      className="flex size-10 shrink-0 items-center justify-center rounded-full bg-avatar-bg text-fg-muted shadow-[inset_0_0_0_1px_var(--logo-outline)] lg:size-8"
    >
      <Mail className="size-4" />
    </span>
  );
}

/** The "…" button that opens a row's menu, as the menu's trigger. */
export function RowMenuButton({
  name,
  ...props
}: { name: string } & ComponentProps<typeof Button>) {
  return (
    <Button
      {...props}
      variant="invisible"
      size="icon"
      aria-label={`More for ${name}`}
    >
      <Ellipsis aria-hidden className="text-fg-muted" />
    </Button>
  );
}

/**
 * One person: their picture or initials, who they are with any labels, small
 * lines under it (since when, who added them), and their "…" menu.
 */
export function PersonRow({
  avatar,
  name,
  labels,
  lines,
  menu,
  after,
}: {
  avatar: ReactNode;
  name: string;
  labels?: ReactNode;
  lines: ReactNode[];
  menu?: ReactNode;
  /** A note under the row, inside it. */
  after?: ReactNode;
}) {
  return (
    <li className="flex min-h-14 items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0">
      {avatar}
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <span className={cn("max-w-full wrap-anywhere", TYPE.itemTitle)}>
            {name}
          </span>
          {labels}
        </div>
        {lines.map((line, i) => (
          <p key={i} className={cn("wrap-anywhere text-fg-muted", TYPE.small)}>
            {line}
          </p>
        ))}
        {after}
      </div>
      {menu}
    </li>
  );
}
