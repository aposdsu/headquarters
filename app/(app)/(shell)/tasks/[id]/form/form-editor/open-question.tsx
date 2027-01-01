"use client";

import {
  ArrowDown,
  ArrowUp,
  Copy,
  Ellipsis,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, fieldClass, fieldTap } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import {
  canBranch,
  hasOptions,
  KIND_LABELS,
  QUESTION_KINDS,
  type QuestionKind,
} from "@/server/task-form-model";
import { NEXT, type QuestionDraft, type SectionDraft } from "../draft";
import { GoToSelect } from "./go-to-select";
import { LOOP, Problems } from "./question-problems";
import { SwitchRow } from "./switch-row";
import { box, boxHeader } from "./form-box-styles";

/** The open question: its fields, and the buttons that move, copy and delete it. */
export function OpenQuestion({
  q,
  number,
  first,
  last,
  at,
  sections,
  problems,
  change,
  move,
  duplicate,
  remove,
  setFocus,
}: {
  q: QuestionDraft;
  number: number;
  first: boolean;
  last: boolean;
  /** The section it's in, counting from 0. */
  at: number;
  sections: SectionDraft[];
  problems: Problems;
  change: (edit: (q: QuestionDraft) => QuestionDraft) => void;
  move: (by: -1 | 1) => void;
  duplicate: () => void;
  remove: () => void;
  setFocus: (id: string) => void;
}) {
  const addOption = () => {
    const key = crypto.randomUUID();
    change((d) => ({
      ...d,
      options: [...d.options, { key, label: "", goTo: NEXT }],
    }));
    setFocus(`${key}-option`);
  };
  const changeOption = (key: string, edit: { label?: string; goTo?: string }) =>
    change((d) => ({
      ...d,
      options: d.options.map((x) => (x.key === key ? { ...x, ...edit } : x)),
    }));
  const mayBranch = sections.length > 1 && canBranch(q.kind);
  const optionsError = problems.options ?? (problems.loop && LOOP);
  return (
    <section
      aria-label={`Question ${number}`}
      className={cn(box, "border-border-default")}
    >
      <div className={boxHeader}>
        <h2 className={cn("mr-auto", TYPE.sectionTitle)}>Question {number}</h2>
        <Button
          id={`${q.key}-up`}
          variant="invisible"
          size="icon"
          aria-label="Move up"
          disabled={first}
          onClick={() => move(-1)}
        >
          <ArrowUp aria-hidden />
        </Button>
        <Button
          id={`${q.key}-down`}
          variant="invisible"
          size="icon"
          aria-label="Move down"
          disabled={last}
          onClick={() => move(1)}
        >
          <ArrowDown aria-hidden />
        </Button>
        {/* Not modal: a modal menu hides the rest of the page from screen readers. */}
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button variant="invisible" size="icon" aria-label="More">
              <Ellipsis aria-hidden />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onSelect={duplicate}>
              <Copy aria-hidden />
              Duplicate
            </DropdownMenuItem>
            <DropdownMenuItem
              className="text-danger-fg [&_svg]:text-danger-fg"
              onSelect={remove}
            >
              <Trash2 aria-hidden />
              Delete
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="flex flex-col gap-4 p-4">
        <Field id={`${q.key}-label`} label="Question" error={problems.label}>
          {(props) => (
            <input
              {...props}
              value={q.label}
              maxLength={500}
              onChange={(e) => change((d) => ({ ...d, label: e.target.value }))}
              className={fieldClass(problems.label)}
            />
          )}
        </Field>
        <Field id={`${q.key}-help`} label="Help text" optional>
          {(props) => (
            <input
              {...props}
              value={q.help}
              maxLength={500}
              onChange={(e) => change((d) => ({ ...d, help: e.target.value }))}
              className={fieldClass()}
            />
          )}
        </Field>
        <Field id={`${q.key}-type`} label="Type">
          {(props) => (
            <select
              {...props}
              value={q.kind}
              onChange={(e) =>
                change((d) => ({ ...d, kind: e.target.value as QuestionKind }))
              }
              className={cn(fieldClass(), "md:w-80")}
            >
              {QUESTION_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {KIND_LABELS[kind]}
                </option>
              ))}
            </select>
          )}
        </Field>
        {hasOptions(q.kind) && (
          <fieldset aria-describedby={optionsError && `${q.key}-options-error`}>
            <legend className="font-semibold">Options</legend>
            <ul className="mt-2 flex flex-col gap-2">
              {q.options.map((o, i) => (
                <li
                  key={o.key}
                  className="flex items-center gap-2 max-md:flex-wrap"
                >
                  <span
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 border border-border-field bg-canvas",
                      q.kind === "checkboxes" ? "rounded-sm" : "rounded-full",
                    )}
                  />
                  <label className={cn(fieldTap, "min-w-0 flex-1")}>
                    <input
                      id={`${o.key}-option`}
                      aria-label={`Option ${i + 1}`}
                      value={o.label}
                      maxLength={200}
                      onChange={(e) =>
                        changeOption(o.key, { label: e.target.value })
                      }
                      className={fieldClass()}
                    />
                  </label>
                  {mayBranch && q.branch && (
                    <GoToSelect
                      id={`${o.key}-goto`}
                      aria-label={`After ${o.label.trim() || `option ${i + 1}`}, go to`}
                      aria-invalid={
                        problems.loop?.field === `${o.key}-goto` || undefined
                      }
                      value={o.goTo}
                      at={at}
                      sections={sections}
                      nextLabel="Next section"
                      named={(n) => `Section ${n}`}
                      onChange={(goTo) => changeOption(o.key, { goTo })}
                      className={cn(
                        fieldClass(
                          problems.loop?.field === `${o.key}-goto`
                            ? LOOP
                            : undefined,
                        ),
                        // On phones it has the line under its option.
                        "max-md:order-last max-md:ml-6 max-md:w-[calc(100%-24px)] md:w-[46%] md:shrink-0",
                      )}
                    />
                  )}
                  <Button
                    variant="invisible"
                    size="icon"
                    aria-label={`Remove option ${o.label.trim() || i + 1}`}
                    onClick={() =>
                      change((d) => ({
                        ...d,
                        options: d.options.filter((x) => x.key !== o.key),
                      }))
                    }
                  >
                    <X aria-hidden />
                  </Button>
                </li>
              ))}
            </ul>
            <Button id={`${q.key}-add`} className="mt-2" onClick={addOption}>
              <Plus aria-hidden />
              Add option
            </Button>
            {optionsError && (
              <FieldError id={`${q.key}-options-error`}>
                {optionsError}
              </FieldError>
            )}
          </fieldset>
        )}
        {q.kind === "file" && (
          <p className={cn("text-fg-muted", TYPE.small)}>
            Members can upload one image or PDF up to 10 MB. Only they and the
            people who approve this task can see it.
          </p>
        )}
        <div className="flex flex-col gap-4 border-t border-border-default pt-2">
          <SwitchRow
            id={`${q.key}-required`}
            label="Required"
            checked={q.required}
            onChange={(on) => change((d) => ({ ...d, required: on }))}
          />
          {mayBranch && (
            <SwitchRow
              id={`${q.key}-branch`}
              label="Go to a section based on the answer"
              checked={q.branch}
              onChange={(on) => change((d) => ({ ...d, branch: on }))}
            />
          )}
        </div>
      </div>
    </section>
  );
}
