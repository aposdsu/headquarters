"use client";

import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave, type Refusal } from "@/components/refused-save";
import { focusField } from "@/lib/focus-field";
import { failedText, within15s } from "@/lib/utils";
import { FormButtons } from "../../../members/form-buttons";
import { savePositions } from "../../../setup/actions";
import {
  PositionFields,
  useBudgetAccessConfirm,
  type PositionGroup,
  type Positions,
} from "../../../setup/leaders/positions";

export const PositionsForm = startsAfresh(OpenPositionsForm);

function OpenPositionsForm({
  groups,
  saved,
}: {
  groups: PositionGroup[];
  saved: Positions;
}) {
  const [chosen, setChosen] = useState(saved);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: chosen,
    showsSaved: true,
    saving,
  });
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why, reload } = useRefusedSave();

  function failed(error?: unknown) {
    toast.error(failedText(error, "Couldn't save your changes."));
  }

  async function write() {
    try {
      const result = await within15s(
        savePositions({
          positionId: chosen.treasurer,
          presidentPositionId: chosen.president || null,
        }),
      );
      if (!result.ok) return result;
      toast.success("Saved.");
      leaving.saved();
      showLatest();
    } catch (error) {
      failed(error);
    }
  }

  function refused(refusal: Refusal) {
    if (!refuse(refusal)) failed();
  }

  const access = useBudgetAccessConfirm(write, refused);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    setError(chosen.treasurer ? undefined : "Choose a position.");
    if (!chosen.treasurer) {
      focusField("positionId");
      return;
    }
    setSaving(true);
    clear();
    keep();
    try {
      await access.ask(chosen, saved);
    } catch (error) {
      failed(error);
    }
    setSaving(false);
  }

  return (
    <form noValidate onSubmit={submit}>
      {leaving.question}
      <KeptNotice busy={saving} toasts reload={reload} />
      {why}
      <div className="flex flex-col gap-4">
        <PositionFields
          groups={groups}
          value={chosen}
          onChange={setChosen}
          error={error}
          width="md:w-80"
        />
        <p className="text-sm text-fg-muted">
          These choices decide who sees every budget and who What I owe tells
          members to pay. A position keeps any permissions it was given. Change
          those in{" "}
          <Link href="/permissions" className="text-link underline">
            Permissions
          </Link>
          .
        </p>
      </div>
      <FormButtons
        submit="Save changes"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => {
          setChosen(saved);
          setError(undefined);
          clear();
          showLatest();
        }}
      />
      {access.dialog}
    </form>
  );
}
