"use client";

import { useModel } from "../context";
import { isOnline } from "./model";

/** The green dot, on a person's photo. */
export function OnlineDot({ memberId }: { memberId: string }) {
  const online = useModel((state) => isOnline(state, memberId));
  if (!online) return null;
  return (
    <span className="absolute right-0 bottom-0 size-[calc(0.5rem+var(--s)*0.12)] rounded-full border-[2.5px] border-canvas bg-success-fg" />
  );
}

/** What the dot says, for screen readers, after the person's name. */
export function SaysOnline({ memberId }: { memberId: string | undefined }) {
  const online = useModel((state) =>
    memberId ? isOnline(state, memberId) : false,
  );
  if (!online) return null;
  return (
    <>
      {" "}
      <span className="sr-only">Online</span>
    </>
  );
}
