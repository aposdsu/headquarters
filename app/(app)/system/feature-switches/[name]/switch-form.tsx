"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { MemberPicker } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { FieldError } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn, within15s } from "@/lib/utils";
import type { SwitchState } from "@/server/features/store";
import type { Choice } from "@/server/features/switches";
import { FormButtons } from "../../../(shell)/members/form-buttons";
import type { SwitchOnTerm } from "@/server/term-start";
import { save as saveSwitch } from "../actions";
import { TermsBox } from "./term-rows";
import {
  chosenTerms,
  questionWords,
  settledBefore,
  stopWords,
  type Ticks,
} from "./term-words";

const STATES = [
  {
    value: "off",
    label: "Off",
    detail: "Nobody sees it. Its pages answer not found.",
  },
  {
    value: "some",
    label: "Some people",
    detail:
      "Only the people you choose. Members who aren't chosen don't see it.",
  },
  { value: "everyone", label: "Everyone", detail: "Every member sees it." },
] as const;

const NOBODY = "Choose at least one person, group, position or account type.";

const key = (c: { kind: string; id: string }) => `${c.kind}:${c.id}`;

export const SwitchForm = startsAfresh(OpenSwitchForm);

function OpenSwitchForm({
  name,
  label,
  saved,
  savedChosen,
  choices,
  names,
  terms: shownTerms,
}: {
  name: string;
  label: string;
  saved: SwitchState;
  savedChosen: string[];
  choices: Choice[];
  /** Every member's id and name, A to Z. */
  names: [string, string][];
  /** For the switch that decides what HQ does with the terms there already. */
  terms?: SwitchOnTerm[];
}) {
  const router = useRouter();
  const [state, setState] = useState(saved);
  // What the server holds. Kept here too, because the new page can arrive
  // after the save's answer, and the next save must still ask first.
  const [stored, setStored] = useState(saved);
  const items = choices.map((c) => ({ ...c, id: key(c) }));
  // A choice since deleted is no longer offered, so it drops out here.
  const [chosen, setChosen] = useState(() =>
    savedChosen.filter((id) => items.some((i) => i.id === id)),
  );
  const [error, setError] = useState(false);
  const [confirm, setConfirm] = useState<SwitchState | null>(null);
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [state, state === "some" && [...chosen].sort()],
    showsSaved: true,
    saving: busy,
  });
  // The terms as they were when a save found they'd changed, with what it said.
  const [changed, setChanged] = useState<{
    terms: SwitchOnTerm[];
    /** Empty once they've closed the question and may ask again. */
    message: string;
  } | null>(null);
  const terms = changed?.terms ?? shownTerms;
  const changedNotice = useRef<HTMLDivElement>(null);
  // Each new answer moves focus to its message, once it's on the page.
  useEffect(() => {
    if (changed?.message) changedNotice.current?.focus();
  }, [changed]);
  const [ticks, setTicks] = useState<Ticks>({});

  const picked = choices.filter((c) => chosen.includes(key(c)));
  const reached = new Set(picked.flatMap((c) => c.reach));

  async function save() {
    if (busy) return;
    setBusy(true);
    const ids = (kind: Choice["kind"]) =>
      picked.filter((c) => c.kind === kind).map((c) => c.id);
    const result = await within15s(
      saveSwitch({
        name,
        state,
        groupIds: ids("group"),
        positionIds: ids("position"),
        accountTypeIds: ids("account-type"),
        memberIds: ids("member"),
        ...(terms &&
          state === "everyone" && { terms: chosenTerms(terms, ticks) }),
      }),
    ).catch(() => null);
    setBusy(false);
    if (result && !result.ok && result.terms) {
      setChanged({
        terms: result.terms,
        message:
          (result.error === "invalid-input" && result.fieldErrors.terms?.[0]) ||
          "",
      });
      setConfirm("everyone");
      return;
    }
    setConfirm(null);
    setChanged(null);
    if (!result?.ok) {
      toast.error(`Couldn't change ${label}. Try again.`);
      return;
    }
    setStored(state);
    leaving.saved();
    toast.success("Saved.");
    router.refresh();
  }

  // Terms stop starting by themselves when it's no longer on for everyone.
  const stops = terms !== undefined && stored === "everyone";
  const asked = terms && confirm === "everyone" ? questionWords(terms) : null;
  const question =
    confirm === "everyone"
      ? {
          title: `Turn on ${label} for everyone?`,
          description: asked
            ? undefined
            : "Every member sees it within a minute.",
          button: "Turn on for everyone",
        }
      : {
          title:
            confirm === "some"
              ? "Stop starting terms by itself?"
              : `Turn off ${label}?`,
          description:
            stops && terms
              ? stopWords(terms)
              : "People stop seeing its pages within a minute. Nothing in it is deleted.",
          button: confirm === "some" ? "Save changes" : "Turn off",
        };

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (state === "some" && picked.length === 0) return setError(true);
    if (state !== stored && (state !== "some" || stops)) setConfirm(state);
    else void save();
  }

  return (
    <form onSubmit={submit} noValidate>
      {leaving.question}
      <fieldset>
        <legend className={TYPE.label}>Who sees it</legend>
        {STATES.map((o) => (
          <div key={o.value}>
            <label className="flex min-h-11 cursor-pointer items-start gap-2 py-1 lg:min-h-8">
              <input
                type="radio"
                name="state"
                value={o.value}
                checked={state === o.value}
                onChange={() => {
                  setState(o.value);
                  setError(false);
                }}
                className="mt-1 size-4 shrink-0 accent-accent-emphasis"
              />
              <span>
                {o.label}
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {o.detail}
                </span>
              </span>
            </label>
            {o.value === "some" && state === "some" && (
              <div className="mb-2 ml-6">
                <MemberPicker
                  members={items}
                  chosen={chosen}
                  onChange={(next) => {
                    setChosen(next);
                    setError(false);
                  }}
                  label="Add who sees it"
                  placeholder="Add who sees it"
                  title="Choose who sees it"
                />
                {error && <FieldError id="nobody-error">{NOBODY}</FieldError>}
                {picked.length > 0 && <Reach reached={reached} names={names} />}
              </div>
            )}
          </div>
        ))}
      </fieldset>
      {terms && terms.length > 0 && stored !== "everyone" && (
        <div className="mt-6">
          <TermsBox
            title={
              settledBefore(terms)
                ? "What was chosen for your terms"
                : "What happens to your terms"
            }
            terms={terms}
          />
        </div>
      )}
      <FormButtons
        submit="Save changes"
        // Placeholder copy, not yet worded by the designer.
        busyLabel="Saving…"
        busy={busy && !confirm}
        onCancel={() => leaving.go("/system/feature-switches")}
      />
      <Dialog
        open={confirm !== null}
        onOpenChange={(open) => {
          if (busy || open) return;
          setConfirm(null);
          setChanged(changed && { ...changed, message: "" });
        }}
      >
        {confirm && (
          <DialogContent
            title={question.title}
            description={question.description}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={busy} autoFocus>
                    Cancel
                  </Button>
                </DialogClose>
                <Button
                  variant={confirm === "off" ? "danger" : "primary"}
                  busy={busy}
                  onClick={save}
                >
                  {question.button}
                </Button>
              </>
            }
          >
            {asked && terms && (
              <div className="flex flex-col gap-3">
                {changed?.message && (
                  <Flash
                    ref={changedNotice}
                    tabIndex={-1}
                    variant="danger"
                    className="focus-inside"
                  >
                    <span className="block font-semibold">
                      {changed.message}
                    </span>
                    <span className="block">
                      What&apos;s below is the latest. Check what&apos;s ticked
                      before you turn it on.
                    </span>
                  </Flash>
                )}
                <p>{asked.before}</p>
                {terms.length > 0 && (
                  <TermsBox
                    title={
                      settledBefore(terms)
                        ? "What was chosen for your terms"
                        : "Your terms"
                    }
                    terms={terms}
                    choose={{
                      ticks,
                      onTick: (id, ticked) =>
                        setTicks({ ...ticks, [id]: ticked }),
                    }}
                  />
                )}
                {asked.after && <p>{asked.after}</p>}
              </div>
            )}
          </DialogContent>
        )}
      </Dialog>
    </form>
  );
}

/** "8 people see it.", counting each person once, with who they are. */
function Reach({
  reached,
  names,
}: {
  reached: Set<string>;
  names: [string, string][];
}) {
  const [open, setOpen] = useState(false);
  const n = reached.size;
  return (
    <div className={cn("mt-2 text-fg-muted", TYPE.small)}>
      <span>{n === 1 ? "1 person sees it." : `${n} people see it.`}</span>{" "}
      {n > 0 && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="text-link"
        >
          See who
        </button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent
          title="Who sees it"
          footer={
            <DialogClose asChild>
              <Button>Close</Button>
            </DialogClose>
          }
        >
          <ul>
            {names
              .filter(([id]) => reached.has(id))
              .map(([id, name]) => (
                <li key={id} className="py-1">
                  {name}
                </li>
              ))}
          </ul>
        </DialogContent>
      </Dialog>
    </div>
  );
}
