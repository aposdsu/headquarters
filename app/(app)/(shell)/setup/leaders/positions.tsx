"use client";

import { useState } from "react";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { within15s } from "@/lib/utils";
import { Affected } from "../../groups/parts";
import { preview } from "../actions";

// The Treasurer and President selects, and the question asked before a save
// changes who sees every budget. The setup step and the Chapter settings
// group share them.

export type PositionGroup = {
  id: string;
  name: string;
  positions: { id: string; name: string }[];
};

/** The form's values; "" is nothing chosen. */
export type Positions = { treasurer: string; president: string };

export function PositionFields({
  groups,
  value,
  onChange,
  error,
  width,
}: {
  groups: PositionGroup[];
  value: Positions;
  onChange: (value: Positions) => void;
  /** The Treasurer's; the President's is never required. */
  error?: string;
  width?: string;
}) {
  const options = groups
    .filter((g) => g.positions.length > 0)
    .map((g) => (
      <optgroup key={g.id} label={g.name}>
        {g.positions.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </optgroup>
    ));
  return (
    <>
      <Field
        id="positionId"
        label="Treasurer"
        hint="Whoever holds it this term is who members pay, and sees every budget."
        error={error}
      >
        {(props) => (
          <select
            {...props}
            className={`${fieldClass(error)} ${width ?? ""}`}
            value={value.treasurer}
            onChange={(e) => onChange({ ...value, treasurer: e.target.value })}
          >
            <option value="">Choose a position</option>
            {options}
          </select>
        )}
      </Field>
      <Field
        id="presidentPositionId"
        label="President"
        optional
        hint="Whoever holds it this term sees every budget and can change who sees each one."
      >
        {(props) => (
          <select
            {...props}
            className={`${fieldClass(undefined)} ${width ?? ""}`}
            value={value.president}
            onChange={(e) => onChange({ ...value, president: e.target.value })}
          >
            <option value="">Not chosen</option>
            {options}
          </select>
        )}
      </Field>
    </>
  );
}

type Changes = { memberId: string; name: string };
type Asked = { title: string; lose: Changes[]; gain: Changes[] };

/**
 * `ask` runs `save` at once when nobody starts or stops seeing every budget,
 * and otherwise opens `dialog`, which saves once confirmed. `save` handles its
 * own failures, and answers with the error when they aren't allowed to anymore.
 */
export function useBudgetAccessConfirm(save: () => Promise<string | void>) {
  const [asked, setAsked] = useState<Asked>();
  const [busy, setBusy] = useState(false);
  const { refused } = useKeptPage();

  async function ask(next: Positions, saved: Positions) {
    const result = await within15s(
      preview({
        positionId: next.treasurer,
        presidentPositionId: next.president || null,
      }),
      { read: true },
    );
    if (!result.ok && result.error === "forbidden" && refused(result.error)) {
      return;
    }
    if (!result.ok) throw new Error(result.error);
    const { lose, gain } = result.data;
    if (lose.length === 0 && gain.length === 0) {
      const error = await save();
      if (error) refused(error);
      return;
    }
    const changed = [
      next.treasurer !== saved.treasurer && "Treasurer",
      next.president !== saved.president && "President",
    ].filter(Boolean);
    // Neither differs when someone else changed them after this page loaded.
    const what = changed.join(" and ") || "Treasurer and President";
    setAsked({ title: `Change the ${what}?`, lose, gain });
  }

  async function confirm() {
    if (busy) return;
    setBusy(true);
    const error = await save();
    setBusy(false);
    // Closed with it, so focus can go to the reason.
    setAsked(undefined);
    if (error) refused(error);
  }

  const row = (person: Changes, verb: "stops" | "starts") => ({
    key: `${verb}-${person.memberId}`,
    label: (
      <>
        <strong className="font-semibold">{person.name}</strong> {verb} seeing
        every budget
      </>
    ),
  });
  const keep = (e: Event) => busy && e.preventDefault();

  const dialog = (
    <Dialog
      open={asked !== undefined}
      onOpenChange={(open) => !open && !busy && setAsked(undefined)}
    >
      {asked && (
        <DialogContent
          title={asked.title}
          description="The Treasurer and the President see every budget, and the President can change who sees each one."
          onInteractOutside={keep}
          onEscapeKeyDown={keep}
          footer={
            <>
              <Button disabled={busy} onClick={() => setAsked(undefined)}>
                Cancel
              </Button>
              <Button
                variant="primary"
                busy={busy}
                onClick={() => void confirm()}
              >
                {busy ? "Saving…" : "Save changes"}
              </Button>
            </>
          }
        >
          <KeptNotice className="mb-3" />
          <Affected
            rows={[
              ...asked.lose.map((p) => row(p, "stops")),
              ...asked.gain.map((p) => row(p, "starts")),
            ]}
          />
        </DialogContent>
      )}
    </Dialog>
  );

  return { ask, dialog };
}
