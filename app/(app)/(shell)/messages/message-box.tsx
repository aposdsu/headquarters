"use client";

import { Check, CircleAlert, LoaderCircle, Plus, Send } from "lucide-react";
import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { TYPE } from "@/components/ui/type";
import { may } from "@/lib/messages/may";
import type { ChatView } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { closedSays, problemWith } from "./closed";
import { useMessages, useModel } from "./context";
import type { SendExtras } from "./model";
import { inOrder, type Box, type Taken } from "./part";
import { TextButton } from "./states";
import { chatName, firstName, people } from "./words";

// The box to write in, or why nobody can write from here.

const touch = () => window.matchMedia("(pointer: coarse)").matches;

export function MessageBox({ chat, open }: { chat: ChatView; open: boolean }) {
  const { model, parts, timeZone } = useMessages();
  const connection = useModel((state) => state.connection);
  // Drawn again when it changes, for the parts that read it.
  useModel((state) => state.you);
  const instead =
    connection.is === "paused"
      ? null
      : parts
          .map((part) => part.insteadOfBox?.({ chat, model }))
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
  const { model, parts, nav, timeZone } = useMessages();
  const { chatId } = chat;
  const draft = useModel((state) => state.drafts[chatId] ?? "");
  // The parts don't change while the page is up, so the hooks keep their order.
  const taken = parts
    .map((part) => part.useTaken?.({ chat, model }))
    .reduce<Taken | null>((first, one) => first ?? one ?? null, null);
  const text = taken?.text ?? draft;
  const whyRefused = useModel((state) => state.refused[chatId]);
  const refused = taken ? undefined : whyRefused;
  const field = useRef<HTMLTextAreaElement>(null);
  const problemId = useId();
  const problem = problemWith(text, refused, timeZone);

  const setText = (next: string) =>
    taken ? taken.setText(next) : model.setDraft(chatId, next);
  const box: Box = {
    text,
    setText,
    insert(words) {
      const el = field.current;
      const [from, to] = [
        el?.selectionStart ?? text.length,
        el?.selectionEnd ?? text.length,
      ];
      setText(text.slice(0, from) + words + text.slice(to));
      requestAnimationFrame(() => {
        el?.setSelectionRange(from + words.length, from + words.length);
      });
    },
    send: (words, extras) => model.send(chatId, words, extras),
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
  const picked = Math.min(chosen, listed.length - 1);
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

  useEffect(() => {
    // On a phone or tablet the keyboard would cover the chat.
    if (open && !touch()) field.current?.focus({ preventScroll: true });
  }, [open]);

  function run(command: (typeof commands)[number], rest = "") {
    setText("");
    command.run({ chat, box, rest, model });
    field.current?.focus();
  }

  const sendsWith = () =>
    parts.reduce<SendExtras>(
      (all, part) => ({ ...all, ...part.sendsWith?.({ chat, model }) }),
      {},
    );

  function send() {
    const words = text.trim();
    if (taken) {
      if (words && !problem?.stops) taken.save();
      return;
    }
    const typed = /^\/(\w+)(?:\s+([\s\S]*))?$/.exec(words);
    const command =
      typed && commands.find((one) => one.name === typed[1]!.toLowerCase());
    if (command) return run(command, typed[2] ?? "");
    const extras = sendsWith();
    const holds = Object.keys(extras).some(
      (key) => key === "files" || key === "event" || key === "poll",
    );
    if ((!words && !holds) || problem?.stops) return;
    model.send(chatId, words, extras);
    setText("");
    field.current?.focus();
  }

  function key(e: KeyboardEvent) {
    // Enter also chooses a word in a keyboard that suggests them.
    if (e.nativeEvent.isComposing) return;
    if (listed.length > 0) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[e.key];
      if (step) {
        e.preventDefault();
        setChosen((picked + step + listed.length) % listed.length);
        return;
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault();
        run(listed[picked]!);
        return;
      }
    }
    if (e.key === "Enter" && !e.shiftKey && !touch()) {
      e.preventDefault();
      send();
    }
    if (e.key === "Escape" && taken) taken.cancel();
    if (e.key === "ArrowUp" && !text && !taken && !touch()) {
      e.preventDefault();
      for (const part of parts) part.onUpArrow?.({ chat, model });
    }
  }

  const ready =
    !problem?.stops &&
    (text.trim() !== "" || (!taken && Object.keys(sendsWith()).length > 0));
  const name = chatName(chat);
  return (
    <div
      // Toasts stay clear of it.
      data-bottom-bar="in-page"
      className="shrink-0 bg-canvas pb-[env(safe-area-inset-bottom)]"
    >
      {taken ? (
        <div className={cn("flex items-center gap-2.5 px-4 pt-2", TYPE.body)}>
          <taken.icon aria-hidden className="size-4.5 shrink-0 text-fg-muted" />
          <span className="min-w-0 flex-1 font-semibold">{taken.says}</span>
          <TextButton
            onClick={() => {
              taken.cancel();
              field.current?.focus();
            }}
          >
            Cancel
          </TextButton>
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
          className="max-h-[16rem] overflow-y-auto border-t border-border-default px-2 pt-1.5"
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
            rows={1}
            aria-label={`Message ${name}`}
            aria-describedby={problem ? problemId : undefined}
            aria-invalid={problem?.stops || undefined}
            placeholder={
              chat.kind === "direct"
                ? `Message ${firstName(name)}`
                : `Message ${people(chat.size)}`
            }
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setChosen(0);
            }}
            onKeyDown={key}
            // Five lines, then it scrolls.
            className="max-h-[calc(5lh+1.375rem)] min-h-11 min-w-0 flex-1 resize-none bg-transparent py-[0.6875rem] pr-1.5 pl-4 text-base leading-5.5 outline-none! placeholder:overflow-hidden placeholder:text-ellipsis placeholder:whitespace-nowrap placeholder:text-fg-muted"
          />
          {parts.map(
            ({ InBox }, i) => InBox && <InBox key={i} chat={chat} box={box} />,
          )}
        </span>
        <button
          type="submit"
          aria-label={taken?.saves ?? "Send"}
          aria-busy={taken?.saving || undefined}
          disabled={!ready}
          className={cn(
            "flex size-11 shrink-0 items-center justify-center rounded-full disabled:cursor-default",
            ready
              ? "bg-accent-emphasis text-white"
              : "text-fg-muted opacity-60",
          )}
        >
          {taken?.saving ? (
            <LoaderCircle
              aria-hidden
              className="size-5 animate-spin motion-reduce:animate-none"
            />
          ) : taken ? (
            <Check aria-hidden className="size-5" />
          ) : (
            <Send aria-hidden className="size-5" />
          )}
        </button>
      </form>
    </div>
  );
}
