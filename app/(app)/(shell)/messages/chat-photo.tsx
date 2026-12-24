"use client";

import { Users } from "lucide-react";
import { useState, type CSSProperties } from "react";
import { FormerMemberAvatar, MemberAvatar } from "@/components/ui/avatar";
import type { ChatView, PersonView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "./context";

// The round photos of Messages. They have sizes of their own, which give way
// on a narrow screen with large text.

const SIZE = {
  /** In the list, 56px. */
  row: "min(3.5rem, 18vw)",
  /** In a chat's header and in lists of people, 40px. */
  header: "min(2.5rem, 13vw)",
  /** On a chat's page, 104px. */
  page: "min(6.5rem, 40vw)",
  /** Where it's changed, 64px. */
  edit: "min(4rem, 20vw)",
  /** On a photo listed on a chat's page, 26px. */
  tile: "min(1.625rem, 8vw)",
  /** Beside a message, 30px. */
  message: "min(1.875rem, 9vw)",
  /** Under a message, for who has seen it, 18px. */
  seen: "min(1.125rem, 6vw)",
};
export type PhotoSize = keyof typeof SIZE;

const CIRCLE = "size-(--s) text-[calc(var(--s)*0.36)]";
const sized = (size: string) => ({ "--s": size }) as CSSProperties;

const initialsOf = (name: string) =>
  name
    .split(" ")
    .map((word) => [...word][0] ?? "")
    .filter((_, i, all) => i === 0 || i === all.length - 1)
    .join("")
    .toLocaleUpperCase();

/** One person's photo. */
export function PersonPhoto({
  memberId,
  size,
  withDot = false,
}: {
  memberId: string;
  size: PhotoSize;
  /** Whether it shows that they're online: only where that's looked for. */
  withDot?: boolean;
}) {
  const { parts } = useMessages();
  return (
    <span
      aria-hidden
      className="relative flex shrink-0"
      style={sized(SIZE[size])}
    >
      <Face memberId={memberId} />
      {withDot &&
        parts.map(
          ({ OnPhoto }, i) =>
            OnPhoto && <OnPhoto key={i} memberId={memberId} />,
        )}
    </span>
  );
}

function Face({
  memberId,
  className,
}: {
  memberId: string;
  className?: string;
}) {
  const { people, nameOf } = useMessages();
  const person = people?.get(memberId);
  const name = nameOf(memberId);
  if (!person && name === "Former member")
    return <FormerMemberAvatar size={40} className={cn(CIRCLE, className)} />;
  return (
    <MemberAvatar
      size={40}
      initials={person?.initials ?? initialsOf(name)}
      photoUrl={person?.photoUrl}
      className={cn(CIRCLE, className)}
    />
  );
}

/** A chat's photo: the other person's, the one someone set, or its first two people. */
export function ChatPhoto({ chat, size }: { chat: ChatView; size: PhotoSize }) {
  const { me, model } = useMessages();
  /** One that doesn't load gives way to the first two people. */
  const [failed, setFailed] = useState<string | null>(null);
  if (chat.kind === "direct" && chat.first[0])
    return (
      <PersonPhoto memberId={chat.first[0].memberId} size={size} withDot />
    );
  if (chat.photo && failed !== chat.photo.address) {
    const { address } = chat.photo;
    return (
      <span aria-hidden className="flex shrink-0" style={sized(SIZE[size])}>
        <MemberAvatar
          size={40}
          initials=""
          photoUrl={model.fileUrl(address)}
          onPhotoFailed={() => setFailed(address)}
          className={CIRCLE}
        />
      </span>
    );
  }
  const two: Pick<PersonView, "memberId">[] = chat.first.slice(0, 2);
  if (two.length === 1) two.unshift({ memberId: me });
  if (two.length === 0) {
    return (
      <span
        aria-hidden
        style={sized(SIZE[size])}
        className="flex size-(--s) shrink-0 items-center justify-center rounded-full bg-avatar-bg text-fg-muted"
      >
        <Users className="size-1/2" />
      </span>
    );
  }
  return (
    <span
      aria-hidden
      className="relative block size-(--whole) shrink-0"
      style={
        {
          "--whole": SIZE[size],
          "--s": `calc(${SIZE[size]} * 0.68)`,
        } as CSSProperties
      }
    >
      {two.map(({ memberId }, i) => (
        <span
          key={memberId}
          className={cn(
            "absolute flex rounded-full ring-2 ring-canvas",
            i === 0 ? "top-0 right-0" : "bottom-0 left-0",
          )}
        >
          <Face memberId={memberId} />
        </span>
      ))}
    </span>
  );
}
