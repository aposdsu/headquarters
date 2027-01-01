import {
  Cake,
  ChevronRight,
  KeyRound,
  Mail,
  Network,
  Pencil,
  Phone,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Page } from "@/app/(app)/_shell/page-frame";
import { FormerMemberAvatar, MemberAvatar } from "@/components/ui/avatar";
import { buttonClass } from "@/components/ui/button";
import { StatusLabel } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { telHref } from "@/lib/phone";
import { midSentence } from "@/lib/mid-sentence";
import { cn } from "@/lib/utils";
import type { ProfileFamily } from "@/server/family-tree";
import { FORMER_MEMBER } from "@/server/members/name";
import type { Profile } from "@/server/members/roster";
import {
  ON_MEMBER,
  onProfile,
  whoCanSee,
  type ShownField,
} from "@/server/profile-fields";
import { Flash } from "@/components/ui/flash";
import { MemberMenu, type ForceResetOffer } from "./member-menu";
import { RestoreButton, type RemoveOffer } from "./remove-member";
import type { DeleteOffer } from "./delete-account";
import type { LostStatus } from "@/server/members/removal";
import type { ProgressRow } from "@/server/progress";
import { ProgressRows } from "../requirements/progress-rows";
import { MessageLink } from "../messages/message-link";
import { CopyButton, WhoCanSee } from "./profile-parts";

// Phones: a centred header, Edit profile, then the About, Contact, Positions and Progress boxes. Tablet and desktop:
// the header and contact facts in a left column, the boxes in the main one.
// The full first name shows only to the member and officers who manage the
// roster. Every profile field arrives already filtered to what the viewer may
// see; on their own profile only, an eye after a value says who else can.

export type ProfileViewer = {
  isSelf: boolean;
  /** Has "Manage the roster": sees every field and can edit the profile. */
  managesRoster: boolean;
};

const ONLY_YOU_AND_ROSTER = "Only you and roster officers can see this";

/** Tablet and desktop: the left column (256px, 296px on desktop). */
const LEFT =
  "tablet-side:float-left tablet-side:clear-left tablet-side:mb-4 tablet-side:w-[256px] lg:float-left lg:clear-left lg:mb-4 lg:w-(--side-column)";
/** Tablet and desktop: the main column, 24px right of the left one. */
const RIGHT =
  "tablet-side:mb-4 tablet-side:ml-[calc(256px+1.5rem)] lg:mb-4 lg:ml-[calc(var(--side-column)+24px)]";

/** "major and hometown", "major, hometown and phone". */
const namesInSentence = (names: string[]) =>
  names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;

export function MemberProfile({
  profile: p,
  viewer,
  audienceNames,
  forceReset,
  bouncedOn,
  permissionsHref,
  canMessage = false,
  remove,
  deleteAccount,
  removed,
  progress,
  missingFields,
  timeline,
  family,
  roles,
  roleMenu,
}: {
  profile: Profile;
  viewer: ProfileViewer;
  /** Who sees each field shown to "some" people, by field id. */
  audienceNames: Record<string, string>;
  /** Set for whoever may see where this member's permissions come from. */
  permissionsHref?: string;
  /** Whether the viewer can write to them in Messages. */
  canMessage?: boolean;
  /** Set for officers who may force a password reset: in the "…" menu. */
  forceReset?: ForceResetOffer;
  /** The day their email first bounced, for whoever can mark it as working: in the "…" menu. */
  bouncedOn?: string;
  /** Set for officers who may remove members: in the "…" menu. */
  remove?: RemoveOffer;
  /** Set for officers who may delete accounts: in the "…" menu. */
  deleteAccount?: DeleteOffer;
  /** Set when they're removed from the chapter: when ("Mar 15"), by whom, and whether the viewer may restore them. */
  removed?: {
    on: string;
    by: string | null;
    canRestore: boolean;
    lost: LostStatus | null;
    /** Whether HQ shares the chapter's Google calendars. */
    sharing: boolean;
  } | null;
  /** Their progress this term, for themselves and officers allowed to see it; left out when they owe nothing. */
  progress?: ProgressRow[];
  /** On their own profile: what the chapter asks for that's still empty. */
  missingFields?: string[];
  /** The Roles box, for whoever can assign roles, on someone else's profile. */
  roles?: ReactNode;
  /** The same person's "…" menu items for it: whether they're an admin and the only one. */
  roleMenu?: { admin: boolean; lastAdmin: boolean };
  /** The Timeline box, the last one; left out while its switch is off. */
  timeline?: ReactNode;
  /** Set while the family tree is on for the viewer and they may see some of it. */
  family?: ProfileFamily;
}) {
  const seesPrivate = viewer.isSelf || viewer.managesRoster;
  // A removed member's profile can't be edited until they're restored.
  const canEdit = !removed && (viewer.isSelf || viewer.managesRoster);
  const byKey = new Map(p.fields.map((f) => [f.key, f]));
  /** The eye after a value, on the member's own profile only. */
  const eye = (field: ShownField | undefined) => {
    if (!viewer.isSelf || !field) return null;
    const who = whoCanSee(field.shownTo, audienceNames[field.id]);
    return who && <WhoCanSee who={who} />;
  };
  const facts = onProfile(
    p.fields.filter((f) => !f.key || !ON_MEMBER.includes(f.key)),
    viewer.isSelf,
  );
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
        <span className="min-w-0">
          <a href={telHref(p.phone)} className="text-link tabular-nums">
            {p.phone}
          </a>
          {eye(byKey.get("phone"))}
        </span>
        <CopyButton value={p.phone} what="phone number" />
      </Fact>
    ),
    p.email && (
      <Fact key="email" icon={<Mail aria-hidden />} wraps>
        <span className="min-w-0 pt-[calc((1.75rem-1lh)/2)]">
          <span className="flex min-w-0 items-center">
            <a
              href={`mailto:${p.email}`}
              className="min-w-0 wrap-anywhere text-link"
            >
              {p.email}
            </a>
            {eye(byKey.get("email"))}
          </span>
          {/* Officers who may change it see a change waiting to be confirmed. */}
          {forceReset?.signIn?.waiting && (
            <span className={cn("block text-fg-muted", TYPE.small)}>
              Changing to {forceReset.signIn.waiting.email}, waiting for{" "}
              {p.firstName} to confirm
            </span>
          )}
        </span>
        <span className="ml-auto flex h-7 shrink-0 items-center">
          <CopyButton value={p.email} what="email" />
        </span>
      </Fact>
    ),
    birthday && (
      <Fact key="birthday" icon={<Cake aria-hidden />}>
        <span>
          {birthday}
          {eye(byKey.get("birthday"))}
        </span>
      </Fact>
    ),
    permissionsHref && (
      <Fact key="permissions" icon={<KeyRound aria-hidden />}>
        <Link
          href={permissionsHref}
          prefetch={false}
          className="flex min-h-11 flex-1 items-center justify-between text-link"
        >
          Permissions
          <ChevronRight aria-hidden className="size-4 text-fg-muted" />
        </Link>
      </Fact>
    ),
  ].filter(Boolean);

  // The full first name is shown only when a preferred one replaces it.
  const fullFirstName = seesPrivate && p.preferredFirstName?.trim();
  const about =
    fullFirstName || facts.length > 0 ? (
      <Box title="About" className={RIGHT}>
        <ul className="divide-y divide-border-muted">
          {fullFirstName && (
            <AboutFact label="Full first name">
              <span>{p.fullFirstName}</span>
              {viewer.isSelf && <WhoCanSee who={ONLY_YOU_AND_ROSTER} />}
            </AboutFact>
          )}
          {facts.map((f) => (
            <AboutFact key={f.id} label={f.name}>
              {f.value === null ? (
                <span className="text-fg-muted">Not filled in</span>
              ) : (
                <span
                  className={cn(
                    f.kind === "paragraph" && "whitespace-pre-line",
                  )}
                >
                  {shownValue(f.kind, f.value)}
                </span>
              )}
              {f.value !== null && eye(f)}
            </AboutFact>
          ))}
        </ul>
      </Box>
    ) : null;

  const positions =
    p.positionsHeld.length > 0 ? (
      <Box title="Positions" className={RIGHT}>
        <ul className="divide-y divide-border-muted">
          {p.positionsHeld.map((h) => {
            const text = (
              <span className="min-w-0 flex-1">
                <span className={cn("block", TYPE.itemTitle)}>{h.name}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {h.group} · {h.term}
                </span>
              </span>
            );
            return (
              <li key={`${h.group}/${h.name}/${h.term}`}>
                {h.href ? (
                  <Link
                    href={h.href}
                    prefetch={false}
                    className="flex min-h-14 items-center gap-2 px-4 py-2 focus-inside hover:bg-control-hover"
                  >
                    {text}
                    <ChevronRight
                      aria-hidden
                      className="size-4 shrink-0 text-fg-muted"
                    />
                  </Link>
                ) : (
                  <div className="px-4 py-3">{text}</div>
                )}
              </li>
            );
          })}
        </ul>
      </Box>
    ) : null;

  const message = canMessage && <MessageLink memberId={p.id} />;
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
      {/* The parts are in phones' order (header, Edit profile, About,
          Contact, Positions), so screen readers and Tab follow what's on
          screen. Tablet and desktop float the header, Edit profile and
          Contact into the left column beside the rest. */}
      <div className="flex flex-col gap-4 lg:flow-root tablet-side:flow-root">
        <header className={cn("flex flex-col items-center text-center", LEFT)}>
          {/* 96px on phones and tablets, 128px on desktop. */}
          <MemberAvatar
            initials={p.initials}
            size={96}
            photoUrl={p.photoUrl}
            className="lg:size-32 lg:text-[2.5rem]"
          />
          <h1
            id="page-title"
            tabIndex={-1}
            className="mt-3 text-xl leading-7 font-semibold wrap-anywhere lg:text-2xl lg:leading-8"
          >
            {p.name}
          </h1>
          {p.pronouns && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              {p.pronouns}
              {eye(byKey.get("pronouns"))}
            </p>
          )}
          {(removed || p.status || p.positions.length > 0) && (
            <p className="mt-2 flex flex-wrap justify-center gap-2">
              {removed && <StatusLabel>Removed</StatusLabel>}
              {p.status && <StatusLabel>{p.status.name}</StatusLabel>}
              {p.positions.map((name) => (
                <StatusLabel key={name}>{name}</StatusLabel>
              ))}
            </p>
          )}
        </header>
        {removed && (
          <Flash
            variant="info"
            className={RIGHT}
            action={
              removed.canRestore && (
                <RestoreButton
                  memberId={p.id}
                  name={p.name}
                  lost={removed.lost}
                  sharing={removed.sharing}
                />
              )
            }
          >
            Removed from the chapter {removed.on}
            {removed.by && ` by ${removed.by}`}.
          </Flash>
        )}
        {missingFields && missingFields.length > 0 && (
          <Flash
            variant="attention"
            className={RIGHT}
            action={
              <Link
                href={`/members/${p.id}/edit`}
                className={buttonClass("default", "control")}
              >
                Edit profile
              </Link>
            }
          >
            {missingFields.length === 1
              ? `Add your ${midSentence(missingFields[0]!)}. Your chapter asks every member for it.`
              : `Add ${missingFields.length} details your chapter asks for: ${namesInSentence(missingFields.map(midSentence))}.`}
          </Flash>
        )}
        {(message ||
          edit ||
          forceReset ||
          bouncedOn ||
          remove ||
          deleteAccount ||
          roleMenu) && (
          <div className={cn("flex flex-wrap gap-2", LEFT)}>
            {message && <div className="min-w-20 flex-1">{message}</div>}
            {edit && <div className="min-w-20 flex-1">{edit}</div>}
            {(forceReset ||
              bouncedOn ||
              remove ||
              deleteAccount ||
              roleMenu) && (
              <MemberMenu
                memberId={p.id}
                name={p.name}
                firstName={p.firstName}
                forceReset={forceReset}
                bouncedOn={bouncedOn}
                remove={remove}
                deleteAccount={deleteAccount}
                roles={roleMenu}
              />
            )}
          </div>
        )}
        {about}
        {contact.length > 0 && (
          // Phones: a box. Tablet and desktop: the facts without one.
          <Box title="Contact" bare className={LEFT}>
            <ul className="divide-y divide-border-muted lg:divide-y-0 tablet-side:divide-y-0">
              {contact}
            </ul>
          </Box>
        )}
        {family?.bigs === null && (
          <p
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-md border border-border-default bg-canvas px-4 py-2 lg:border-0 lg:bg-transparent lg:px-0 tablet-side:border-0 tablet-side:bg-transparent tablet-side:px-0",
              LEFT,
            )}
          >
            <Network aria-hidden className="size-4 shrink-0 text-fg-muted" />
            {family.line}
          </p>
        )}
        {family?.bigs && (
          // Opens the tree on this member.
          <Link
            href={`/members/family-tree?member=${p.id}`}
            className={cn(
              "flex min-h-11 items-center gap-3 rounded-md border border-border-default bg-canvas px-4 py-2 hover:bg-control-hover lg:border-0 lg:bg-transparent lg:px-0 tablet-side:border-0 tablet-side:bg-transparent tablet-side:px-0",
              LEFT,
            )}
          >
            <Network aria-hidden className="size-4 shrink-0 text-fg-muted" />
            <span className="min-w-0">
              <span className="block text-link">{family.line}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {family.bigs.length === 0
                  ? "No big on record"
                  : `${family.bigs.length > 1 ? "Bigs" : "Big"}: ${family.bigs.join(", ")}`}
              </span>
            </span>
          </Link>
        )}
        {positions}
        {roles && <div className={RIGHT}>{roles}</div>}
        {progress && progress.length > 0 && (
          <Box title="Progress" className={RIGHT}>
            <ul>
              <ProgressRows rows={progress} own={viewer.isSelf} />
            </ul>
          </Box>
        )}
        {timeline && <div className={RIGHT}>{timeline}</div>}
      </div>
    </Page>
  );
}

/** A deleted account's profile, for an old link to it: when it went, and no name. */
export function DeletedProfile({
  on,
}: {
  /** When it was deleted: "Mar 2". */
  on: string;
}) {
  return (
    <Page title={FORMER_MEMBER} width="list" titleInContent>
      <header className="flex flex-col items-center text-center">
        <FormerMemberAvatar size={96} className="lg:size-32" />
        <h1
          id="page-title"
          tabIndex={-1}
          className="mt-3 text-xl leading-7 font-semibold lg:text-2xl lg:leading-8"
        >
          {FORMER_MEMBER}
        </h1>
        <p className="mt-2 text-fg-muted">This account was deleted {on}.</p>
      </header>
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
        bare &&
          "lg:rounded-none lg:border-0 lg:bg-transparent tablet-side:rounded-none tablet-side:border-0 tablet-side:bg-transparent",
        className,
      )}
    >
      <h2
        className={cn(
          "border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
          bare && "lg:sr-only tablet-side:sr-only",
        )}
      >
        {title}
      </h2>
      {children}
    </section>
  );
}

function Fact({
  icon,
  wraps = false,
  children,
}: {
  icon: ReactNode;
  /** Its value can take more lines: the icon stays level with the first. */
  wraps?: boolean;
  children: ReactNode;
}) {
  return (
    <li
      className={cn(
        "flex min-h-11 items-center gap-3 px-4 py-2 lg:px-0 tablet-side:px-0 [&>svg]:size-4 [&>svg]:shrink-0 [&>svg]:text-fg-muted",
        wraps && "items-start [&>svg]:mt-1.5",
      )}
    >
      {icon}
      {children}
    </li>
  );
}

/** One labelled fact in the About box. */
function AboutFact({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <li className="flex gap-3 px-4 py-3">
      <span className="w-24 shrink-0 text-fg-muted md:w-[120px]">{label}</span>
      <span className="min-w-0 break-words">{children}</span>
    </li>
  );
}

/** A date answer as "March 18, 2024"; anything else as it was written. */
function shownValue(kind: ShownField["kind"], value: string) {
  if (kind !== "date") return value;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString("en-US", {
        month: "long",
        day: "numeric",
        year: "numeric",
        timeZone: "UTC",
      });
}
