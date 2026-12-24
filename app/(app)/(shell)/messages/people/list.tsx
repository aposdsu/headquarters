"use client";

import { UserPlus } from "lucide-react";
import { useDeferredValue, useEffect, useRef, useState } from "react";
import { TYPE } from "@/components/ui/type";
import { SearchField } from "@/components/ui/search-field";
import { LIMITS, type ChatView, type PersonView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { PersonPhoto } from "../chat-photo";
import { useMessages, useModel } from "../context";

import { isSmall } from "../presence/model";
import { SaysOnline } from "../presence/online";
import { AddPeople } from "./add";
import { PersonSheet, YouSheet } from "./person";

// Who's in a chat, on its page: the member looking, the group admins, then
// everyone else from A to Z.

const AT_A_TIME = 30;

export const row =
  "flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left focus-inside hover:bg-control-hover";

/** Me first, then group admins, then by name. */
function inPageOrder(people: readonly PersonView[], me: string): PersonView[] {
  const rank = (p: PersonView) => (p.memberId === me ? 0 : p.isAdmin ? 1 : 2);
  return people.toSorted(
    (a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name),
  );
}

export function PeopleInChat({ chat }: { chat: ChatView }) {
  const { me, people: everyone, showSheet } = useMessages();
  const { chatId } = chat;
  const inChat = useModel((state) => state.rooms[chatId]?.people);
  const [typed, setTyped] = useState("");
  const words = useDeferredValue(typed.trim().toLocaleLowerCase());
  const [shown, setShown] = useState(AT_A_TIME);
  const end = useRef<HTMLLIElement>(null);

  const found = inPageOrder(inChat ?? [], me).filter((p) =>
    p.name.toLocaleLowerCase().includes(words),
  );
  const more = found.length > shown;
  // The next ones, once the end of these is on screen.
  useEffect(() => {
    if (!more || !end.current) return;
    const seen = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setShown((n) => n + AT_A_TIME);
    });
    seen.observe(end.current);
    return () => seen.disconnect();
  }, [more, shown]);

  const isGroup = chat.kind === "group";
  return (
    <div className="pt-2">
      {chat.size > LIMITS.smallGroup && (
        <div className="px-4 pt-2">
          <SearchField
            label="Search people"
            className="mb-2"
            autoComplete="off"
            value={typed}
            onChange={({ target: { value: next } }) => {
              setTyped(next);
              setShown(AT_A_TIME);
            }}
          />
        </div>
      )}
      {isGroup && chat.you.inChat && (
        <button
          type="button"
          className={row}
          onClick={() =>
            showSheet({ Whole: () => <AddPeople chatId={chatId} /> })
          }
        >
          <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-control-hover">
            <UserPlus aria-hidden className="size-5" />
          </span>
          Add people
        </button>
      )}
      {found.length === 0 && words !== "" && (
        <p role="status" className="py-6 text-center text-fg-muted">
          {`No members match "${typed.trim()}".`}
        </p>
      )}
      <ul aria-label="People">
        {found.slice(0, shown).map((person) => (
          <li key={person.memberId}>
            <button
              type="button"
              className={row}
              onClick={() =>
                showSheet({
                  Whole: () =>
                    person.memberId === me ? (
                      <YouSheet chatId={chatId} />
                    ) : (
                      <PersonSheet chatId={chatId} memberId={person.memberId} />
                    ),
                })
              }
            >
              <PersonPhoto
                memberId={person.memberId}
                size="header"
                withDot={isSmall(chat)}
              />
              <span className="min-w-0 flex-1">
                <span className="relative block truncate">
                  {person.memberId === me ? "You" : person.name}
                  {isSmall(chat) && <SaysOnline memberId={person.memberId} />}
                </span>
                <span
                  className={cn("block truncate text-fg-muted", TYPE.small)}
                >
                  {everyone?.get(person.memberId)?.detail}
                </span>
              </span>
              {person.isAdmin && (
                <span className={cn("shrink-0 text-fg-muted", TYPE.small)}>
                  {chat.kind === "event" ? "Organiser" : "Group admin"}
                </span>
              )}
            </button>
          </li>
        ))}
        {more && <li ref={end} aria-hidden className="h-14" />}
      </ul>
    </div>
  );
}
