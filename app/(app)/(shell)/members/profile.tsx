import { Cake, Mail, Pencil, Phone } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberAvatar } from "@/components/ui/avatar";
import { buttonClass } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { Profile } from "@/server/members/roster";
import { CopyButton, WhoCanSee } from "./profile-parts";

// DESIGN.md › Screens designed so far › Member profile, and Members and
// access › Profile fields › On profiles. Phones: a centred header, Edit
// profile, then the About, Contact and Positions boxes. Tablet and desktop:
// the header and contact facts in a left column, the boxes in the main one.
// The full first name shows only to the member and officers who manage the
// roster; on their own profile, the member sees who can see it.

export type ProfileViewer = {
  isSelf: boolean;
  /** Has "Manage the roster": sees every field and can edit the profile. */
  managesRoster: boolean;
};

const ONLY_YOU_AND_ROSTER = "Only you and roster officers can see this";

export function MemberProfile({
  profile: p,
  viewer,
}: {
  profile: Profile;
  viewer: ProfileViewer;
}) {
  const seesPrivate = viewer.isSelf || viewer.managesRoster;
  const canEdit = viewer.isSelf || viewer.managesRoster;
  const birthday =
    p.birthday &&
    new Date(
      Date.UTC(2000, p.birthday.month - 1, p.birthday.day),
    ).toLocaleDateString("en-US", {
      month: "long",
      day: "numeric",
      timeZone: "UTC",
    });

  const contact = [
    p.phone && (
      <Fact key="phone" icon={<Phone aria-hidden />}>
        <a href={`tel:${p.phone}`} className="text-link tabular-nums">
          {p.phone}
        </a>
        <CopyButton value={p.phone} what="phone number" />
      </Fact>
    ),
    p.email && (
      <Fact key="email" icon={<Mail aria-hidden />}>
        <a href={`mailto:${p.email}`} className="min-w-0 truncate text-link">
          {p.email}
        </a>
        <CopyButton value={p.email} what="email" />
      </Fact>
    ),
    birthday && (
      <Fact key="birthday" icon={<Cake aria-hidden />}>
        {birthday}
      </Fact>
    ),
  ].filter(Boolean);

  // The full first name is shown only when a preferred one replaces it.
  const about =
    seesPrivate && p.preferredFirstName?.trim() ? (
      <Box title="About" className="max-md:order-3">
        <div className="flex gap-3 px-4 py-3">
          <span className="w-24 shrink-0 text-fg-muted md:w-[120px]">
            Full first name
          </span>
          <span className="min-w-0">
            {p.fullFirstName}
            {viewer.isSelf && <WhoCanSee who={ONLY_YOU_AND_ROSTER} />}
          </span>
        </div>
      </Box>
    ) : null;

  const positions =
    p.positionsHeld.length > 0 ? (
      <Box title="Positions" className="max-md:order-5">
        <ul className="divide-y divide-border-muted">
          {p.positionsHeld.map((h) => (
            <li key={`${h.group}/${h.name}`} className="px-4 py-3">
              <p className={TYPE.itemTitle}>{h.name}</p>
              <p className={cn("text-fg-muted", TYPE.small)}>
                {h.group} · {h.term}
              </p>
            </li>
          ))}
        </ul>
      </Box>
    ) : null;

  const edit = canEdit && (
    <Link
      href={`/members/${p.id}/edit`}
      className={buttonClass("default", "control", "w-full")}
    >
      <Pencil aria-hidden />
      Edit profile
    </Link>
  );

  return (
    <Page title={p.name} width="list" titleInContent>
      {/* Phones show one column in DESIGN.md's order (header, Edit
          profile, About, Contact, Positions), so both columns dissolve
          into it there and each part takes its place. */}
      <div className="flex flex-col gap-4 md:flex-row md:items-start md:gap-6">
        <div className="flex flex-col gap-4 max-md:contents md:w-64 md:shrink-0 lg:w-[296px]">
          <header className="flex flex-col items-center text-center max-md:order-1">
            {/* 96px on phones and tablets, 128px on desktop (Avatar › Sizes). */}
            <MemberAvatar
              initials={p.initials}
              size={96}
              className="lg:size-32 lg:text-[40px]"
            />
            <h1
              id="page-title"
              tabIndex={-1}
              className="mt-3 text-xl leading-7 font-semibold break-words lg:text-2xl lg:leading-8"
            >
              {p.name}
            </h1>
            {p.pronouns && (
              <p className={cn("text-fg-muted", TYPE.small)}>{p.pronouns}</p>
            )}
            {(p.status || p.positions.length > 0) && (
              <p className="mt-2 flex flex-wrap justify-center gap-2">
                {p.status && <StatusLabel>{p.status.name}</StatusLabel>}
                {p.positions.map((name) => (
                  <StatusLabel key={name}>{name}</StatusLabel>
                ))}
              </p>
            )}
          </header>
          {edit && <div className="max-md:order-2">{edit}</div>}
          {contact.length > 0 && (
            // Phones: a box. Tablet and desktop: the facts without one.
            <Box title="Contact" bare className="max-md:order-4">
              <ul className="divide-y divide-border-muted md:divide-y-0">
                {contact}
              </ul>
            </Box>
          )}
        </div>
        {(about || positions) && (
          <div className="flex min-w-0 flex-1 flex-col gap-4 max-md:contents">
            {about}
            {positions}
          </div>
        )}
      </div>
    </Page>
  );
}

function Box({
  title,
  bare = false,
  className,
  children,
}: {
  title: string;
  /** Drawn as a box on phones only. */
  bare?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      className={cn(
        "overflow-hidden rounded-md border border-border-default bg-canvas",
        bare && "md:rounded-none md:border-0 md:bg-transparent",
        className,
      )}
    >
      <h2
        className={cn(
          "border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
          bare && "md:sr-only",
        )}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function Fact({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <li className="flex min-h-11 items-center gap-3 px-4 py-2 md:px-0 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-fg-muted">
      {icon}
      {children}
    </li>
  );
}
