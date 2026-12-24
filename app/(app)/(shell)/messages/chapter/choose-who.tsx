"use client";

import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { MemberPicker } from "@/components/member-picker";
import { CheckboxRow } from "@/components/ui/checkbox";
import { TYPE } from "@/components/ui/type";
import { pickedTypes } from "@/lib/included-types";
import { cn } from "@/lib/utils";
import type { AudienceChoices } from "@/server/messages/chapter-chats";

/** More than this and they're searched instead of listed. */
const LISTED = 10;

/** Checkboxes for account types, groups and positions, or a picker when there are many. */
export function Choices({
  choices,
  chosen,
  title,
  onChange,
}: {
  choices: AudienceChoices;
  chosen: readonly string[];
  /** What they're chosen for: "Who's in it". */
  title: string;
  onChange: (chosen: string[]) => void;
}) {
  const offered = pickedTypes(
    choices.offered.map((one) => ({ ...one, initials: "" })),
    choices.types,
    chosen,
  );
  if (offered.length > LISTED)
    return (
      <MemberPicker
        members={offered}
        chosen={[...chosen]}
        onChange={onChange}
        label={`${title}: account types, groups and positions`}
        title={title}
        placeholder="Search account types, groups and positions"
        chosenDetail
        inDialog
      />
    );
  return offered.map((one) => (
    <CheckboxRow
      key={one.id}
      checked={chosen.includes(one.id) || one.included !== undefined}
      disabled={one.included !== undefined}
      onCheckedChange={(on) =>
        onChange(
          on ? [...chosen, one.id] : chosen.filter((id) => id !== one.id),
        )
      }
      detail={one.included ?? one.detail}
    >
      {one.name}
    </CheckboxRow>
  ));
}

/** The account types, groups and positions a chat is for. */
export function ChooseWho({
  choices,
  chosen,
  isMain,
  onChange,
}: {
  choices: AudienceChoices;
  chosen: readonly string[];
  /** They come to every current member. */
  isMain: boolean;
  onChange: (chosen: string[]) => void;
}) {
  const former = choices.offered.find((one) => one.id === choices.former);
  return (
    <>
      <Choices
        choices={choices}
        chosen={chosen}
        title="Who's in it"
        onChange={onChange}
      />
      <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
        It follows HQ. Someone who gets the position or joins the group is
        added, and someone who leaves it is taken out.
      </p>
      {isMain && former && (
        <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
          {`That's all current members. Someone who moves to ${former.name} leaves this chat.`}
        </p>
      )}
    </>
  );
}

/** How many people that is, or what's wrong, and then the buttons. */
export function WhoFooter({
  says,
  problem,
  children,
}: {
  says?: string;
  problem: string | null;
  children: ReactNode;
}) {
  return (
    <div className="flex w-full flex-col items-stretch gap-2 md:flex-row md:items-center md:justify-end">
      {problem ? (
        <p
          role="alert"
          className={cn("flex gap-1 text-danger-fg md:mr-auto", TYPE.small)}
        >
          <CircleAlert aria-hidden className="mt-px size-4 shrink-0" />
          {problem}
        </p>
      ) : says === undefined ? null : (
        <p
          role="status"
          className={cn(
            "text-center text-fg-muted md:mr-auto md:text-left",
            TYPE.small,
          )}
        >
          {says}
        </p>
      )}
      {children}
    </div>
  );
}
