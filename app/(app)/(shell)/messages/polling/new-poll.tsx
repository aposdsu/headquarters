"use client";

import { Plus } from "lucide-react";
import { useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { LIMITS } from "@/lib/messages/shapes";
import { cn } from "@/lib/utils";
import { useMessages } from "../context";
import type { Tools } from "../part";
import { canAddOption, pollFrom, type Missing } from "./model";

const FORM = "new-poll";
const optionId = (i: number) => `${FORM}-option-${i}`;

/** "New poll", with the question already typed after "/poll". */
export const openNewPoll = (
  showSheet: Tools["showSheet"],
  chatId: string,
  question = "",
) =>
  showSheet({
    title: "New poll",
    body: <NewPoll chatId={chatId} start={question} />,
    footer: <Buttons />,
  });

function NewPoll({ chatId, start }: { chatId: string; start: string }) {
  const { model, nav } = useMessages();
  const [question, setQuestion] = useState(start.slice(0, LIMITS.pollQuestion));
  const [options, setOptions] = useState(["", ""]);
  const [many, setMany] = useState(false);
  const [missing, setMissing] = useState<Missing | null>(null);
  const same = missing instanceof Object ? missing.same : null;

  function send(e: FormEvent) {
    e.preventDefault();
    const written = pollFrom({ question, options, many });
    if (!("missing" in written)) {
      model.send(chatId, written.text, { poll: written.poll });
      nav.closeSheet();
      return;
    }
    const { missing: what } = written;
    setMissing(what);
    const wrong =
      what === "question"
        ? `${FORM}-question`
        : optionId(
            what === "options"
              ? options.findIndex((option) => !option.trim())
              : what.same,
          );
    document.getElementById(wrong)?.focus();
  }

  const errorOf = (i: number) =>
    missing === "options" && i === 1
      ? "Add at least two options."
      : same === i
        ? "Two options are the same."
        : undefined;

  return (
    <form id={FORM} onSubmit={send} className="grid gap-4">
      <Field
        id={`${FORM}-question`}
        label="Question"
        error={missing === "question" && "Write a question."}
      >
        {(props) => (
          <input
            {...props}
            maxLength={LIMITS.pollQuestion}
            autoComplete="off"
            value={question}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (missing === "question") setMissing(null);
            }}
            className={fieldClass(missing === "question" ? "wrong" : undefined)}
          />
        )}
      </Field>
      {options.map((option, i) => (
        <Field
          key={i}
          id={optionId(i)}
          label={`Option ${i + 1}`}
          error={errorOf(i)}
        >
          {(props) => (
            <input
              {...props}
              maxLength={LIMITS.pollOption}
              autoComplete="off"
              value={option}
              onChange={(e) => {
                setOptions(options.with(i, e.target.value));
                if (missing !== "question") setMissing(null);
              }}
              className={fieldClass(errorOf(i))}
            />
          )}
        </Field>
      ))}
      {canAddOption(options) && (
        <Button
          className="justify-self-start"
          onClick={() => {
            // Drawn first, so there's something to put the focus in.
            flushSync(() => setOptions([...options, ""]));
            document.getElementById(optionId(options.length))?.focus();
          }}
        >
          <Plus aria-hidden />
          Add an option
        </Button>
      )}
      <CheckboxRow checked={many} onCheckedChange={setMany}>
        People can choose more than one
      </CheckboxRow>
      <p className={cn("text-fg-muted", TYPE.small)}>
        Everyone in the chat can see who voted for what.
      </p>
    </form>
  );
}

function Buttons() {
  const { nav } = useMessages();
  return (
    <>
      <Button variant="invisible" onClick={() => nav.closeSheet()}>
        Cancel
      </Button>
      <Button variant="primary" type="submit" form={FORM}>
        Send poll
      </Button>
    </>
  );
}
