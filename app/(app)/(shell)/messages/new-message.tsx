"use client";

import { Check, CircleAlert, Users, X } from "lucide-react";
import {
  useDeferredValue,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button } from "@/components/ui/button";
import { DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { SearchField } from "@/components/ui/search-field";
import { LIMITS, type ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { ChatPhoto, PersonPhoto } from "./chat-photo";
import { unblockPerson, useBlocked } from "./blocking/use-blocked";
import { ALL_CURRENT } from "./chapter/audience";
import { useMessages, useModel, useTools } from "./context";
import { inOrder } from "./part";
import type { Person } from "./service";
import { TextButton } from "./states";
import { useStartChat } from "./use-start-chat";
import { chatName, firstName } from "./words";

// New message: choosing a person opens the chat with them. New group chooses
// several, and opens the chat the same people already have.

const line =
  "flex min-h-13 w-full items-center gap-3 py-1.5 text-left focus-inside hover:bg-control-hover disabled:opacity-50 -mx-4 px-4 box-content";
const round =
  "flex size-[min(2.5rem,13vw)] shrink-0 items-center justify-center rounded-full bg-control-hover";

export function NewMessage() {
  const { nav, parts, people, me, newMessageSearch, service } = useMessages();
  const tools = useTools();
  const chats = useModel((state) => state.chats);
  const { start, starting } = useStartChat();
  const [group, setGroup] = useState(false);
  const [chosen, setChosen] = useState<readonly string[]>([]);
  const [name, setName] = useState("");
  const [typed, setTyped] = useState(newMessageSearch);
  const [failed, setFailed] = useState<string | null>(null);
  /** Who it was about, when it's someone this member blocked. */
  const [blocked, setBlocked] = useState<string | null>(null);
  const isBlocked = useBlocked();
  const search = useDeferredValue(typed.trim());
  /** The line pinned above the list, which the row in focus is kept clear of. */
  const problemAbove = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const line = problemAbove.current;
    const body = line?.parentElement;
    if (!line || !body) return;
    const keepClear = () => {
      body.style.scrollPaddingTop = `${line.offsetHeight}px`;
    };
    keepClear();
    // Safari doesn't hold the scroll position when the line appears above, so
    // the row in focus is brought back into view beneath it.
    const focused = document.activeElement;
    if (focused && body.contains(focused) && !line.contains(focused)) {
      focused.scrollIntoView({ block: "nearest" });
    }
    const watch = new ResizeObserver(keepClear);
    watch.observe(line);
    return () => {
      watch.disconnect();
      body.style.scrollPaddingTop = "";
    };
  }, [failed]);

  // The main chat, for the people in it, and not one that was deleted.
  const everyone = Object.values(chats).find(
    (chat) => chat.everyone && chat.you.inChat && !chat.readOnly,
  );
  const more = inOrder(parts.map((part) => part.newMessage?.(tools)));
  const twin = group ? samePeople(chats, chosen) : null;
  const picked = chosen.flatMap((id) => people?.get(id) ?? []);

  async function begin(ids: readonly string[], called?: string) {
    setFailed(null);
    const why = await start([...ids], called);
    setFailed(why);
    setBlocked(ids.find((id) => why && isBlocked.includes(id)) ?? null);
  }
  const toggle = (id: string) => {
    setFailed(null);
    setChosen((some) =>
      some.includes(id) ? some.filter((one) => one !== id) : [...some, id],
    );
  };
  const openChat = (chat: ChatView) =>
    nav.go({ chatId: chat.chatId, about: false });

  const members = (
    <PeopleList
      me={me}
      search={search}
      chosen={group ? chosen : null}
      starting={starting}
      onChoose={(id) => (group ? toggle(id) : void begin([id]))}
    />
  );
  const problem = failed && (
    <Problem>
      {failed}
      {blocked && (
        <>
          {" "}
          <TextButton
            onClick={async () => {
              const { name: whom } = people!.get(blocked)!;
              if (await unblockPerson(service, blocked, whom)) setFailed(null);
            }}
          >
            Unblock
          </TextButton>
        </>
      )}
    </Problem>
  );

  return (
    <DialogContent
      title={group ? "New group" : "New message"}
      changed={chosen.length > 0 || name.trim() !== ""}
      bodyClassName="flex flex-col pt-1"
      className="md:max-h-[min(82dvh,calc(100dvh-var(--toast-room,0px)-8px))]"
      footer={
        group ? (
          <Button
            variant="primary"
            disabled={chosen.length < 2}
            busy={starting !== null}
            onClick={() =>
              twin ? openChat(twin) : begin(chosen, name.trim() || undefined)
            }
          >
            {twin ? "Open that chat" : "Start group"}
          </Button>
        ) : null
      }
    >
      <Chosen people={picked} onRemove={toggle} />
      {!group && failed && (
        <div
          ref={problemAbove}
          className="sticky top-0 z-20 -mx-4 flow-root bg-canvas px-4 before:absolute before:inset-x-0 before:bottom-[calc(100%-1px)] before:h-2 before:bg-canvas"
        >
          {problem}
        </div>
      )}
      <SearchField
        label="Search members"
        className="mb-2 shrink-0"
        autoComplete="off"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
      />
      {!group && !search && (
        <>
          {everyone && (
            <button
              type="button"
              className={line}
              onClick={() => openChat(everyone)}
            >
              <ChatPhoto chat={everyone} size="header" />
              <span className="min-w-0">
                <span className="block truncate">{chatName(everyone)}</span>
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {ALL_CURRENT}
                </span>
              </span>
            </button>
          )}
          <button type="button" className={line} onClick={() => setGroup(true)}>
            <span className={round}>
              <Users aria-hidden className="size-5" />
            </span>
            New group
          </button>
          {more.map(({ label, note, icon: Icon, choose }) => (
            <button key={label} type="button" className={line} onClick={choose}>
              <span className={round}>
                <Icon aria-hidden className="size-5" />
              </span>
              <span className="min-w-0">
                <span className="block">{label}</span>
                {note && (
                  <span className={cn("block text-fg-muted", TYPE.small)}>
                    {note}
                  </span>
                )}
              </span>
            </button>
          ))}
        </>
      )}
      {group ? <ScrollingMembers>{members}</ScrollingMembers> : members}
      {group && (chosen.length > 0 || problem) && (
        <div className="shrink-0 pt-3">
          {chosen.length === 1 && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              Choose at least one more person.
            </p>
          )}
          {twin && <SameChat chat={twin} />}
          {chosen.length > 1 && !twin && (
            <Field id="group-name" label="Group name" optional>
              {(props) => (
                <input
                  {...props}
                  maxLength={LIMITS.chatName}
                  autoComplete="off"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={picked
                    .map((person) => firstName(person.name))
                    .join(", ")}
                  className={cn(fieldClass(), "text-ellipsis")}
                />
              )}
            </Field>
          )}
          {problem && <div className="mt-2">{problem}</div>}
        </div>
      )}
    </DialogContent>
  );
}

/**
 * The members of a new group, which scroll on their own between who's chosen
 * and the group's name. Those grow as people are ticked, so the row just
 * pressed is put back where it was. With too little room for that, on a short
 * screen or with large text, the rest scrolls too.
 */
function ScrollingMembers({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const pressed = useRef<{ row: Element; top: number } | null>(null);
  useLayoutEffect(() => {
    if (!pressed.current) return;
    const { row, top } = pressed.current;
    pressed.current = null;
    box.current!.scrollTop += row.getBoundingClientRect().top - top;
  });
  return (
    <div
      ref={box}
      onClickCapture={(e) => {
        const row = (e.target as Element).closest("li");
        if (row)
          pressed.current = { row, top: row.getBoundingClientRect().top };
      }}
      className="-mx-4 min-h-40 overflow-y-auto overscroll-contain px-4"
    >
      {children}
    </div>
  );
}

/** The people chosen so far; pressing one takes them out again. */
export function Chosen({
  people,
  onRemove,
}: {
  people: readonly Person[];
  onRemove: (id: string) => void;
}) {
  if (people.length === 0) return null;
  return (
    <ul
      aria-label="Chosen"
      className="mb-2 flex shrink-0 flex-wrap gap-x-1.5 gap-y-2.5 pt-1"
    >
      {people.map((person) => (
        <li key={person.id}>
          <button
            type="button"
            aria-label={`Remove ${person.name}`}
            onClick={() => onRemove(person.id)}
            className={cn(
              "relative flex min-h-8.5 items-center gap-1 rounded-full bg-control-hover pr-2 pl-3 before:absolute before:inset-x-0 before:-inset-y-1.5",
              TYPE.small,
            )}
          >
            {firstName(person.name)}
            <X aria-hidden className="size-3.5" />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Says there's a chat with these people already, and which, when this tab has it. */
export function SameChat({ chat }: { chat?: ChatView }) {
  return (
    <div
      role="status"
      className="mb-3 flex items-center gap-3 rounded-lg border border-border-default bg-canvas-subtle px-3 py-2.5"
    >
      {chat && <ChatPhoto chat={chat} size="header" />}
      <span className="min-w-0">
        <span className="block font-semibold">
          You already have a chat with these people
        </span>
        {chat && chatName(chat)}
        {chat?.you.archived && ", archived"}
      </span>
    </div>
  );
}

/** Why it didn't work, above the list. */
export function Problem({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className={cn("mb-2 flex items-start gap-1.5 text-danger-fg", TYPE.small)}
    >
      <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
      <span>{children}</span>
    </p>
  );
}

/** The group these people already share, among the chats this tab knows. */
export function samePeople(
  chats: Readonly<Record<string, ChatView>>,
  chosen: readonly string[],
): ChatView | null {
  if (chosen.length < 2) return null;
  return (
    Object.values(chats).find(
      ({ kind, you, size, first }) =>
        kind === "group" &&
        you.inChat &&
        size === chosen.length + 1 &&
        first.length === chosen.length &&
        first.every((person) => chosen.includes(person.memberId)),
    ) ?? null
  );
}

export function PeopleList({
  me,
  search,
  chosen,
  starting,
  offSays,
  onChoose,
}: {
  me: string;
  search: string;
  /** Null while choosing one person opens the chat. */
  chosen: readonly string[] | null;
  starting: readonly string[] | null;
  /** Why someone can't be chosen, in place of their position; null for the rest. */
  offSays?: (id: string) => string | null;
  onChoose: (id: string) => void;
}) {
  const blocked = useBlocked();
  const { people, peopleFailed, loadPeople } = useMessages();
  if (!people) {
    return peopleFailed ? (
      <p role="alert" className="py-4 text-center text-fg-muted">
        {"Couldn't load the members. "}
        <TextButton onClick={loadPeople}>Try again</TextButton>
      </p>
    ) : (
      <div role="status" aria-label="Loading members…">
        <SkeletonRows />
      </div>
    );
  }
  const words = search.toLocaleLowerCase();
  const found = [...people.values()]
    .filter(
      (person) =>
        // You are listed, as "(You)", only when choosing one person to write to.
        (person.id !== me || chosen === null) &&
        (person.id === me ? `${person.name} (You)` : person.name)
          .toLocaleLowerCase()
          .includes(words),
    )
    // You come first, then everyone else from A to Z.
    .sort(
      (a, b) =>
        Number(b.id === me) - Number(a.id === me) ||
        a.name.localeCompare(b.name),
    );
  if (found.length === 0) {
    if (!search)
      return (
        <p role="status" className="py-2 text-fg-muted">
          No other members.
        </p>
      );
    return (
      <p role="status" className="py-6 text-center text-fg-muted">
        {`No members match "${search}".`}
      </p>
    );
  }
  return (
    <ul aria-label="Members" className="@container">
      {found.map((person) => (
        <li key={person.id}>
          <PersonLine
            person={person}
            yours={person.id === me}
            checked={chosen?.includes(person.id) ?? null}
            busy={starting !== null}
            off={
              offSays?.(person.id) ??
              (chosen && blocked.includes(person.id)
                ? `You blocked ${firstName(person.name)}. Unblock them to add them.`
                : null)
            }
            note={
              blocked.includes(person.id) ? "You blocked them" : person.detail
            }
            onChoose={onChoose}
          />
        </li>
      ))}
    </ul>
  );
}

function PersonLine({
  person,
  yours,
  checked,
  busy,
  off,
  note,
  onChoose,
}: {
  person: Person;
  /** Whether this is the member themself. */
  yours: boolean;
  checked: boolean | null;
  busy: boolean;
  /** Why they can't be chosen. */
  off: string | null;
  note: string | null;
  onChoose: (id: string) => void;
}) {
  return (
    <button
      type="button"
      {...(checked !== null && { role: "checkbox", "aria-checked": checked })}
      disabled={busy || off !== null}
      onClick={() => onChoose(person.id)}
      className={line}
    >
      <PersonPhoto memberId={person.id} size="header" />
      <span className="min-w-0 flex-1 wrap-anywhere">
        {/* With large text there's too little of a name left to cut it short. */}
        <span className="block truncate @max-[18rem]:whitespace-normal">
          {yours ? `${person.name} (You)` : person.name}
        </span>
        <span
          className={cn(
            "block truncate text-fg-muted @max-[18rem]:whitespace-normal",
            TYPE.small,
          )}
        >
          {off ?? note}
        </span>
      </span>
      {checked !== null && (
        <span
          aria-hidden
          className={cn(
            "flex size-5 shrink-0 items-center justify-center rounded-[3px] border",
            checked
              ? "border-accent-emphasis bg-accent-emphasis"
              : "border-border-field bg-canvas",
          )}
        >
          {checked && (
            <Check className="size-3.5 text-white" strokeWidth={2.5} />
          )}
        </span>
      )}
    </button>
  );
}
