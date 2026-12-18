"use client";

import {
  ArrowDown,
  ArrowUp,
  ChevronRight,
  Copy,
  Ellipsis,
  Plus,
  Trash2,
  X,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { StatusLabel } from "@/components/ui/status-label";
import { Switch } from "@/components/ui/switch";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import {
  hasOptions,
  KIND_LABELS,
  MAX_QUESTIONS,
  QUESTION_KINDS,
  type FormQuestion,
  type QuestionKind,
} from "@/server/task-form-model";
import { FormButtons } from "../../../members/form-buttons";
import { saveTaskForm } from "../../actions";

// The form editor: a task's questions as boxes, one open at a time. Nothing is
// saved until "Save form".

type Draft = {
  /** Names the box on this screen; saved questions use their own id. */
  key: string;
  /** Set for a question that is already saved, so its answers stay with it. */
  id?: string;
  kind: QuestionKind;
  label: string;
  help: string;
  required: boolean;
  options: { key: string; label: string }[];
};

type Problems = { label?: string; options?: string };

// Placeholder copy, not yet worded by the designer.
const FAILED = "Couldn't save the form. Try again.";
// Placeholder copy, not yet worded by the designer.
const UNTITLED = "Untitled question";

const fresh = (): Draft => ({
  key: crypto.randomUUID(),
  kind: "short",
  label: "",
  help: "",
  required: false,
  options: [],
});

/** A saved question as the editor holds it, with keys that read the same on the server and in the browser. */
const draftOf = (q: FormQuestion): Draft => ({
  key: q.id,
  id: q.id,
  kind: q.kind,
  label: q.label,
  help: q.help,
  required: q.required,
  options: q.options.map((o, i) => ({ key: `${q.id}:${i}`, label: o.label })),
});

export function FormEditor({
  taskId,
  questions,
  answered,
}: {
  taskId: string;
  questions: FormQuestion[];
  /** How many members have sent answers. */
  answered: number;
}) {
  const router = useRouter();
  const [drafts, setDrafts] = useState(() => questions.map(draftOf));
  const [open, setOpen] = useState<string | null>(null);
  const [problems, setProblems] = useState<Record<string, Problems>>({});
  const [saving, setSaving] = useState(false);
  // The element to focus once the screen has redrawn.
  const focusAfter = useRef<string | null>(null);
  const setFocus = (id: string) => {
    focusAfter.current = id;
  };

  useEffect(() => {
    if (!focusAfter.current) return;
    document.getElementById(focusAfter.current)?.focus();
    focusAfter.current = null;
  });

  const change = (key: string, edit: (q: Draft) => Draft) => {
    setDrafts((all) => all.map((q) => (q.key === key ? edit(q) : q)));
    setProblems((p) => ({ ...p, [key]: {} }));
  };

  function add() {
    if (drafts.length >= MAX_QUESTIONS) return;
    const q = fresh();
    setDrafts((all) => [...all, q]);
    setOpen(q.key);
    setFocus(`${q.key}-label`);
  }

  function move(key: string, by: -1 | 1) {
    setDrafts((all) => {
      const i = all.findIndex((q) => q.key === key);
      const j = i + by;
      if (i < 0 || j < 0 || j >= all.length) return all;
      const next = all.slice();
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
    setFocus(`${key}-${by < 0 ? "up" : "down"}`);
  }

  function duplicate(key: string) {
    const i = drafts.findIndex((q) => q.key === key);
    if (i < 0 || drafts.length >= MAX_QUESTIONS) return;
    const copy: Draft = {
      ...drafts[i],
      key: crypto.randomUUID(),
      id: undefined,
      options: drafts[i].options.map((o) => ({
        key: crypto.randomUUID(),
        label: o.label,
      })),
    };
    setDrafts([...drafts.slice(0, i + 1), copy, ...drafts.slice(i + 1)]);
    setOpen(copy.key);
  }

  function remove(key: string) {
    const i = drafts.findIndex((q) => q.key === key);
    const rest = drafts.filter((q) => q.key !== key);
    setDrafts(rest);
    setOpen(rest[i]?.key ?? rest[i - 1]?.key ?? null);
  }

  /** The refusals the saved form would get, so most never leave the page. */
  function check(): Record<string, Problems> {
    const found: Record<string, Problems> = {};
    drafts.forEach((q, i) => {
      const own: Problems = {};
      if (!q.label.trim()) own.label = `Give question ${i + 1} a title.`;
      if (hasOptions(q.kind) && !q.options.some((o) => o.label.trim())) {
        own.options = `Add at least one option to question ${i + 1}.`;
      }
      if (own.label || own.options) found[q.key] = own;
    });
    return found;
  }

  /** Shows the problems, opens the first question with one and moves focus to it. */
  function show(found: Record<string, Problems>): boolean {
    setProblems(found);
    const first = drafts.find((q) => found[q.key]);
    if (!first) return false;
    setOpen(first.key);
    setFocus(
      found[first.key].label ? `${first.key}-label` : `${first.key}-add`,
    );
    return true;
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving || show(check())) return;
    setSaving(true);
    try {
      const result = await within15s(
        saveTaskForm({
          taskId,
          questions: drafts.map((q) => ({
            id: q.id,
            kind: q.kind,
            label: q.label,
            help: q.help,
            required: q.required,
            options: hasOptions(q.kind)
              ? q.options.map((o) => ({ label: o.label }))
              : [],
          })),
        }),
      );
      if (result.ok) {
        toast.success("Saved.");
        router.push(`/tasks/${taskId}`);
        return;
      }
      if (result.error === "invalid-input") {
        const found: Record<string, Problems> = {};
        for (const [field, messages] of Object.entries(result.fieldErrors)) {
          const [, index, part] = field.split(".");
          const q = drafts[Number(index)];
          if (!q || (part !== "label" && part !== "options")) continue;
          found[q.key] = { ...found[q.key], [part]: messages[0] };
        }
        if (show(found)) {
          setSaving(false);
          return;
        }
      }
      throw new Error(result.error);
    } catch {
      toast.error(FAILED);
    }
    setSaving(false);
  }

  return (
    <form onSubmit={save} noValidate className="pb-[69px] lg:pb-0">
      <div className="flex flex-col gap-4">
        {answered > 0 && (
          <Flash variant="attention">
            {answered === 1 ? "1 member has" : `${answered} members have`} sent
            answers. Changing a question changes it for them too, and removing
            one removes their answers to it.
          </Flash>
        )}
        {drafts.map((q, i) =>
          q.key === open ? (
            <OpenQuestion
              key={q.key}
              q={q}
              number={i + 1}
              first={i === 0}
              last={i === drafts.length - 1}
              problems={problems[q.key] ?? {}}
              change={(edit) => change(q.key, edit)}
              move={(by) => move(q.key, by)}
              duplicate={() => duplicate(q.key)}
              remove={() => remove(q.key)}
              setFocus={setFocus}
            />
          ) : (
            <ClosedQuestion
              key={q.key}
              q={q}
              number={i + 1}
              error={Boolean(
                problems[q.key]?.label || problems[q.key]?.options,
              )}
              onOpen={() => setOpen(q.key)}
            />
          ),
        )}
        <div>
          <Button onClick={add} disabled={drafts.length >= MAX_QUESTIONS}>
            <Plus aria-hidden />
            Add question
          </Button>
        </div>
      </div>
      <FormButtons
        submit="Save form"
        busy={saving}
        busyLabel="Saving…"
        quiet
        onCancel={() => router.push(`/tasks/${taskId}`)}
      />
    </form>
  );
}

const box = "overflow-hidden rounded-md border bg-canvas";

/** A closed question: one row to open it. */
function ClosedQuestion({
  q,
  number,
  error,
  onOpen,
}: {
  q: Draft;
  number: number;
  error: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        box,
        "flex min-h-14 w-full items-center gap-2 px-4 py-3 text-left hover:bg-control-hover",
        error ? "border-danger-fg" : "border-border-default",
      )}
    >
      <span className="min-w-0 flex-1">
        <span className={cn("block truncate", TYPE.itemTitle)}>
          {number}. {q.label.trim() || UNTITLED}
        </span>
        <span className={cn("block text-fg-muted", TYPE.small)}>
          {KIND_LABELS[q.kind]}
        </span>
      </span>
      {q.required && <StatusLabel>Required</StatusLabel>}
      <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
    </button>
  );
}

/** The open question: its fields, and the buttons that move, copy and delete it. */
function OpenQuestion({
  q,
  number,
  first,
  last,
  problems,
  change,
  move,
  duplicate,
  remove,
  setFocus,
}: {
  q: Draft;
  number: number;
  first: boolean;
  last: boolean;
  problems: Problems;
  change: (edit: (q: Draft) => Draft) => void;
  move: (by: -1 | 1) => void;
  duplicate: () => void;
  remove: () => void;
  setFocus: (id: string) => void;
}) {
  const addOption = () => {
    const key = crypto.randomUUID();
    change((d) => ({ ...d, options: [...d.options, { key, label: "" }] }));
    setFocus(`${key}-option`);
  };
  return (
    <section
      aria-label={`Question ${number}`}
      className={cn(box, "border-border-default")}
    >
      <div className="flex min-h-12 items-center gap-1 border-b border-border-default bg-canvas-subtle py-1 pr-2 pl-4">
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
              className={cn(fieldClass(), "md:w-[320px]")}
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
          <fieldset
            aria-describedby={problems.options && `${q.key}-options-error`}
          >
            <legend className="font-semibold">Options</legend>
            <ul className="mt-2 flex flex-col gap-2">
              {q.options.map((o, i) => (
                <li key={o.key} className="flex items-center gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      "size-4 shrink-0 border border-border-field bg-canvas",
                      q.kind === "checkboxes" ? "rounded-sm" : "rounded-full",
                    )}
                  />
                  <input
                    id={`${o.key}-option`}
                    aria-label={`Option ${i + 1}`}
                    value={o.label}
                    maxLength={200}
                    onChange={(e) =>
                      change((d) => ({
                        ...d,
                        options: d.options.map((x) =>
                          x.key === o.key ? { ...x, label: e.target.value } : x,
                        ),
                      }))
                    }
                    className={fieldClass()}
                  />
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
            {problems.options && (
              <FieldError id={`${q.key}-options-error`}>
                {problems.options}
              </FieldError>
            )}
          </fieldset>
        )}
        <div className="flex items-center justify-between gap-2 border-t border-border-default pt-2">
          <label htmlFor={`${q.key}-required`} className="font-semibold">
            Required
          </label>
          <Switch
            id={`${q.key}-required`}
            checked={q.required}
            onCheckedChange={(on) => change((d) => ({ ...d, required: on }))}
          />
        </div>
      </div>
    </section>
  );
}
