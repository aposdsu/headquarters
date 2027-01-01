"use client";

import { Check, CircleAlert, Plus, Send } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
} from "react";
import { flushSync } from "react-dom";
import { TYPE } from "@/components/ui/type";
import { may } from "@/lib/messages/may";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { closedSays, problemWith } from "./closed";
import { useMessages, useModel, useParts, useTools } from "./context";
import type { SendExtras } from "./model";
import { inOrder, type Box, type Completing } from "./part";
import { TextButton } from "./states";
import {
  chatName,
  isYourself,
  firstName,
  moved,
  people,
  type Place,
} from "./words";

// The box to write in, or why nobody can write from here.

const HOLD_MS = 450;

/** Whether there's something to send without any words. */
const holdsMore = ({ files, event, poll }: SendExtras) =>
  Boolean(files?.length || event || poll);

const touch = () => window.matchMedia("(pointer: coarse)").matches;

export function MessageBox({ chat, open }: { chat: ChatView; open: boolean }) {
  const { model, timeZone } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const connection = useModel((state) => state.connection);
  // Drawn again when it changes, for the parts that read it.
  useModel((state) => state.you);
  const instead =
    connection.is === "paused"
      ? null
      : parts
          .map((part) => part.insteadOfBox?.({ chat, ...tools }))
          .find((one) => one);
  const words = instead?.words ?? closedSays(chat, connection, timeZone);
  if (words) {
    return (
      <p
        data-bottom-bar="in-page"
        className={cn(
          "shrink-0 border-t border-border-default px-4 pt-3.5 pb-[calc(0.875rem+env(safe-area-inset-bottom))] text-center text-fg-muted",
          TYPE.body,
        )}
      >
        {words}
        {instead?.action && (
          <>
            {" "}
            <TextButton onClick={instead.action.choose}>
              {instead.action.label}
            </TextButton>
          </>
        )}
      </p>
    );
  }
  return <Writing chat={chat} open={open} />;
}

function Writing({ chat, open }: { chat: ChatView; open: boolean }) {
  const { model, nav, timeZone, mayTakeFocus } = useMessages();
  const parts = useParts();
  const tools = useTools();
  const { chatId } = chat;
  const draft = useModel((state) => state.drafts[chatId] ?? "");
  const taken = parts
    .map((part) => part.takesBox?.({ chat, ...tools }))
    .find((one) => one);
  const text = taken ? taken.text : draft;
  const refused = useModel((state) => state.refused[chatId]);
  const field = useRef<HTMLTextAreaElement>(null);
  const problemId = useId();
  const problem =
    problemWith(text, taken ? undefined : refused, timeZone) ??
    (taken?.problem ? { words: taken.problem, stops: false } : null);

  /**
   * The words whose list stays closed: those a choice put there, and those
   * Escape closed it for.
   */
  const [closed, setClosed] = useState<readonly Place[]>(() =>
    parts.flatMap((part) => part.completed?.({ chat, ...tools }) ?? []),
  );
  const setText = (next: string) => {
    setClosed((some) => moved(some, text, next));
    if (taken) taken.setText(next);
    else model.setDraft(chatId, next);
  };
  const box: Box = {
    text,
    setText,
    insert(words) {
      const el = field.current;
      const [from, to] = [
        el?.selectionStart ?? text.length,
        el?.selectionEnd ?? text.length,
      ];
      // Drawn first, because the field moves its cursor to the end then.
      flushSync(() => setText(text.slice(0, from) + words + text.slice(to)));
      el?.setSelectionRange(from + words.length, from + words.length);
    },
    cursor: () => field.current?.selectionEnd ?? text.length,
    send: (words, extras) => model.send(chatId, words, extras),
    sendNow,
    focus: () => field.current?.focus(),
  };

  const [chosen, setChosen] = useState(0);
  const commands = inOrder(parts.map((part) => part.commands)).filter(
    (command) => may(chat.you, chat, command.needs ?? "write"),
  );
  const beginning = taken ? null : /^\/(\w*)$/.exec(text);
  const listed = beginning
    ? commands.filter((command) =>
        command.name.startsWith(beginning[1]!.toLowerCase()),
      )
    : [];
  /** Where the cursor is, while the field has it and no words are selected. */
  const [caret, setCaret] = useState<number | null>(null);
  const found =
    caret === null
      ? null
      : parts
          .map((part) => part.completes?.({ chat, text, caret, ...tools }))
          .find((one) => one);
  const isClosed = closed.some(
    ({ from, words }) => from === found?.from && text.startsWith(words, from),
  );
  const completing = isClosed ? null : found;
  const listId = useId();
  const count = completing?.choices.length ?? listed.length;
  const picked = Math.min(chosen, count - 1);
  const active = completing ? `${listId}-${picked}` : undefined;
  useEffect(() => {
    if (active)
      document.getElementById(active)?.scrollIntoView({ block: "nearest" });
  }, [active]);
  const plus =
    !taken && may(chat.you, chat, "add")
      ? inOrder(parts.map((part) => part.plus))
      : [];

  // As tall as what's typed, up to five lines.
  useLayoutEffect(() => {
    const el = field.current!;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight}px`;
  }, [text]);

  const isTaken = Boolean(taken);
  useEffect(() => {
    if (isTaken) field.current?.focus();
  }, [isTaken]);

  useEffect(() => {
    // On a phone or tablet the keyboard would cover the chat.
    if (open && !touch() && mayTakeFocus())
      field.current?.focus({ preventScroll: true });
  }, [open, mayTakeFocus]);

  function run(command: (typeof commands)[number], rest = "") {
    setText("");
    command.run({ chat, box, rest, ...tools });
    field.current?.focus();
  }

  /** Puts what was chosen in place of what was typed of it. */
  function complete(
    { from }: Completing,
    { words, chosen: then }: Completing["choices"][number],
  ) {
    const after = text.slice(caret ?? text.length);
    const spaced = after.startsWith(" ") ? after : ` ${after}`;
    const at = from + words.length + 1;
    then?.();
    // Drawn first, because the field moves its cursor to the end then.
    flushSync(() => {
      setText(text.slice(0, from) + words + spaced);
      // Or it would open again for a longer name that begins with this one.
      setClosed((some) => [...some, { from, words }]);
      setCaret(at);
      setChosen(0);
    });
    field.current?.focus();
    field.current?.setSelectionRange(at, at);
  }

  const sendsWith = (words: string) =>
    parts.reduce<SendExtras>(
      (all, part) => ({
        ...all,
        ...part.sendsWith?.({ chat, text: words, ...tools }),
      }),
      {},
    );

  const isHeld =
    !taken && parts.some((part) => part.holdsSend?.({ chat, ...tools }));

  function send() {
    const words = text.trim();
    if (taken) {
      if (ready) taken.save();
      return;
    }
    const typed = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(words);
    const command =
      typed && commands.find((one) => one.name === typed[1]!.toLowerCase());
    if (problem?.stops || isHeld) return;
    if (command) run(command, typed[2] ?? "");
    else sendNow(words);
  }

  function sendNow(words: string, more?: SendExtras) {
    const extras = { ...sendsWith(words), ...more };
    if (isHeld || (!words && !holdsMore(extras))) return;
    model.send(chatId, words, extras);
    setText("");
    for (const part of parts) part.afterSend?.({ chat, ...tools });
    field.current?.focus();
  }

  // Pressed this long, Send offers more than sending.
  const holding = useRef<ReturnType<typeof setTimeout>>(undefined);
  const held = useRef(false);
  const letGo = () => clearTimeout(holding.current);
  useEffect(() => letGo, []);
  function hold(e: PointerEvent) {
    held.current = false;
    letGo();
    if (e.button !== 0 || taken || !ready) return;
    holding.current = setTimeout(() => {
      held.current = true;
      for (const part of parts) part.onHoldSend?.({ chat, box, ...tools });
    }, HOLD_MS);
  }

  function key(e: KeyboardEvent) {
    // Enter also chooses a word in a keyboard that suggests them.
    if (e.nativeEvent.isComposing) return;
    if (count > 0) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) {
        e.preventDefault();
        setChosen((picked + step + count) % count);
        return;
      }
      if (completing && e.key === "Tab" && e.shiftKey) {
        // Gone first, or it would take the focus on its way back.
        flushSync(() => setCaret(null));
        return;
      }
      if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey)) {
        e.preventDefault();
        if (completing) complete(completing, completing.choices[picked]!);
        else run(listed[picked]!);
        return;
      }
      if (completing && e.key === "Escape") {
        e.preventDefault();
        const { from } = completing;
        // Only its first character, so it stays closed while they type on.
        setClosed((some) => [...some, { from, words: text[from]! }]);
        return;
      }
    }
    if (taken && e.key === "Escape") {
      e.preventDefault();
      taken.cancel();
      return;
    }
    if (e.key === "ArrowUp" && !taken && text === "" && !touch()) {
      if (parts.some((part) => part.onUpArrow?.({ chat, box, ...tools })))
        e.preventDefault();
      return;
    }
    if (e.key === "Enter" && !e.shiftKey && !touch()) {
      e.preventDefault();
      send();
    }
  }

  const ready =
    !problem?.stops &&
    !isHeld &&
    (taken ? taken.ready : text.trim() !== "" || holdsMore(sendsWith(text)));
  const name = chatName(chat);
  return (
    <div
      // Toasts stay clear of it.
      data-bottom-bar="in-page"
      className="shrink-0 bg-canvas pb-[env(safe-area-inset-bottom)]"
    >
      {taken ? (
        <div
          className={cn("flex items-center gap-2.5 pt-2 pr-2 pl-4", TYPE.body)}
        >
          <taken.icon aria-hidden className="size-4.5 shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 font-semibold">{taken.says}</span>
          <TextButton onClick={taken.cancel}>Cancel</TextButton>
        </div>
      ) : (
        parts.map(
          ({ AboveBox }, i) =>
            AboveBox && <AboveBox key={i} chat={chat} box={box} />,
        )
      )}
      {problem && (
        <p
          id={problemId}
          role="alert"
          className={cn(
            "flex items-start gap-1.5 px-4 pt-1.5 text-danger-fg",
            TYPE.body,
          )}
        >
          <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem.words}
        </p>
      )}
      {listed.length > 0 && (
        <ul
          aria-label="Commands"
          className="max-h-[16rem] touch-pan-y touch-pinch-zoom overflow-y-auto border-t border-border-default px-2 pt-1.5"
        >
          {listed.map((command, i) => (
            <li key={command.name}>
              <button
                type="button"
                onClick={() => run(command)}
                className={cn(
                  "flex min-h-12 w-full items-center gap-3 rounded-lg px-2.5 text-left focus-inside hover:bg-control-hover",
                  i === picked && "lg:bg-control-hover",
                )}
              >
                <command.icon aria-hidden className="size-5 shrink-0" />
                <span className="grid min-w-0">
                  <span className="font-semibold">/{command.name}</span>
                  <span className={cn("text-fg-muted", TYPE.small)}>
                    {command.says}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <span aria-live="polite" className="sr-only">
        {completing?.says}
      </span>
      {completing && (
        <ul
          id={listId}
          role="listbox"
          aria-label={completing.label}
          // It scrolls, so it can be reached; the field keeps the focus.
          tabIndex={0}
          onMouseDown={(e) => e.preventDefault()}
          className="max-h-[16rem] touch-pan-y touch-pinch-zoom overflow-y-auto border-t border-border-default px-2 pt-1.5 focus-inside"
        >
          {completing.choices.map((choice, i) => (
            <li
              key={choice.key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === picked}
              onClick={() => complete(completing, choice)}
              className={cn(
                "flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-lg px-2.5 text-left hover:bg-control-hover",
                i === picked && "bg-control-hover",
              )}
            >
              {choice.shows}
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
        className="flex items-end gap-1 p-2"
      >
        {plus.length > 0 && (
          <button
            type="button"
            aria-label="Add photos, a file, an event or a poll"
            aria-haspopup="dialog"
            onClick={() => nav.openSheet("plus")}
            className="flex size-11 shrink-0 items-center justify-center rounded-full hover:bg-control-hover"
          >
            <Plus aria-hidden className="size-5.5" />
          </button>
        )}
        <span className="flex min-h-11 min-w-0 flex-1 items-end rounded-[1.375rem] bg-control-hover focus-within:outline-2 focus-within:outline-(--focus-ring)">
          <textarea
            ref={field}
            // Kept with the chat it's for, not with the page's forms.
            data-never-kept=""
            rows={1}
            aria-label={`Message ${name}`}
            aria-describedby={problem ? problemId : undefined}
            aria-invalid={problem?.stops || undefined}
            aria-autocomplete={completing ? "list" : undefined}
            aria-haspopup={completing ? "listbox" : undefined}
            aria-controls={completing ? listId : undefined}
            aria-activedescendant={active}
            placeholder={
              isYourself(chat)
                ? "Message yourself"
                : chat.kind === "direct"
                  ? `Message ${firstName(name)}`
                  : `Message ${people(chat.size)}`
            }
            value={text}
            onChange={(e) => {
              const { value, selectionStart } = e.target;
              setText(value);
              setCaret(selectionStart);
              setChosen(0);
            }}
            onSelect={(e) => {
              const { selectionStart, selectionEnd } = e.currentTarget;
              setCaret(selectionStart === selectionEnd ? selectionStart : null);
            }}
            onBlur={() => setCaret(null)}
            onKeyDown={key}
            // Five lines, then it scrolls.
            className="max-h-[calc(5lh+1.375rem)] min-h-11 min-w-0 flex-1 touch-pan-y touch-pinch-zoom resize-none bg-transparent py-[0.6875rem] pr-1.5 pl-4 text-base leading-5.5 outline-none! placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder:text-fg-muted"
          />
          {parts.map(
            ({ InBox }, i) => InBox && <InBox key={i} chat={chat} box={box} />,
          )}
        </span>
        <button
          type="submit"
          aria-label={taken?.saves ?? "Send"}
          disabled={!ready}
          onPointerDown={hold}
          onPointerUp={letGo}
          onPointerLeave={letGo}
          onPointerCancel={letGo}
          // A finger held on a button would bring up the phone's own menu.
          onContextMenu={(e) => held.current && e.preventDefault()}
          onClick={(e) => {
            // The end of a press that already did something.
            if (held.current) e.preventDefault();
            held.current = false;
          }}
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-default",
            ready
              ? "bg-accent-emphasis text-white"
              : "text-fg-muted opacity-60",
          )}
        >
          {taken ? (
            <Check aria-hidden className="size-5" />
          ) : (
            <Send aria-hidden className="size-5" />
          )}
        </button>
      </form>
    </div>
  );
}
