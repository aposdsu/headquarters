"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import { useRefusedSave, type Refusal } from "@/components/refused-save";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { focusField } from "@/lib/focus-field";
import { noAnswer, within15s } from "@/lib/utils";
import { useOnLeave } from "@/lib/use-on-leave";
import { boardRows, type BoardChange } from "../../groups/board-rows";
import { Affected } from "../../groups/parts";
import { FormButtons } from "../../members/form-buttons";
import { choose } from "../actions";
import {
  PositionFields,
  useBudgetAccessConfirm,
  type PositionGroup,
  type Positions,
} from "./positions";

type Errors = { groupId?: string; positionId?: string };

export const LeadersForm = startsAfresh(OpenLeadersForm);

function OpenLeadersForm({
  groups,
  finished,
  changes,
  ...saved
}: {
  groups: PositionGroup[];
  /** By group, what making it the executive board takes from groups' leaders. */
  changes: Record<string, BoardChange>;
  /** Setup is finished, so a change to who sees every budget is asked first. */
  finished: boolean;
  groupId: string;
  positionId: string;
  presidentPositionId: string;
}) {
  const router = useRouter();
  const [groupId, setGroupId] = useState(saved.groupId);
  const [chosen, setChosen] = useState<Positions>({
    treasurer: saved.positionId,
    president: saved.presidentPositionId,
  });
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [groupId, chosen],
    showsSaved: true,
    saving,
  });
  // Saved and gone back to, it's ready to be saved again.
  useOnLeave(() => setSaving(false));
  const { keep, showLatest } = useKeptPage();
  const { refuse, clear, why } = useRefusedSave();

  function failed(error?: unknown) {
    toast.error(
      error !== undefined && noAnswer(error)
        ? "Couldn't save your changes. Check your connection and try again."
        : "Couldn't save your changes. Try again.",
    );
    setSaving(false);
  }

  async function write() {
    try {
      const result = await within15s(
        choose({
          groupId,
          positionId: chosen.treasurer,
          presidentPositionId: chosen.president || null,
        }),
      );
      if (!result.ok) return result;
      toast.success("Saved.");
      leaving.saved();
      showLatest();
      router.push("/setup");
    } catch (error) {
      failed(error);
    }
  }

  function refused(refusal: Refusal) {
    if (!refuse(refusal)) failed();
    setSaving(false);
  }

  const access = useBudgetAccessConfirm(write, refused);
  const [asking, setAsking] = useState(false);
  const change = changes[groupId];

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found: Errors = {
      groupId: groupId ? undefined : "Choose a group.",
      positionId: chosen.treasurer ? undefined : "Choose a position.",
    };
    setErrors(found);
    const first = (["groupId", "positionId"] as const).find((k) => found[k]);
    if (first) {
      focusField(first);
      return;
    }
    if (change) {
      setAsking(true);
      return;
    }
    await proceed();
  }

  async function proceed() {
    setAsking(false);
    setSaving(true);
    clear();
    keep();
    if (!finished) {
      const refusal = await write();
      if (refusal) refused(refusal);
      return;
    }
    try {
      await access.ask(chosen, {
        treasurer: saved.positionId,
        president: saved.presidentPositionId,
      });
      setSaving(false);
    } catch (error) {
      failed(error);
    }
  }

  const chosenName = groups.find((g) => g.id === groupId)?.name ?? "";

  return (
    <form noValidate onSubmit={save} className="pb-24 lg:pb-0">
      {leaving.question}
      <KeptNotice busy={saving} />
      {why}
      <div className="flex flex-col gap-4">
        <Field
          id="groupId"
          label="Executive board"
          hint="Members holding a position in this group are officers."
          error={errors.groupId}
        >
          {(props) => (
            <select
              {...props}
              className={fieldClass(errors.groupId)}
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
            >
              <option value="">Choose a group</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <PositionFields
          groups={groups}
          value={chosen}
          onChange={setChosen}
          error={errors.positionId}
        />
      </div>
      <FormButtons
        submit="Save"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => leaving.go("/setup")}
      />
      {access.dialog}
      <Dialog open={asking} onOpenChange={setAsking}>
        {asking && change && (
          <DialogContent
            title={`Make ${chosenName} the executive board?`}
            // Closing here keeps what was chosen.
            changed={false}
            description="Officers are whoever holds an executive board position this term."
            footer={
              <>
                <Button onClick={() => setAsking(false)}>Cancel</Button>
                <Button variant="primary" onClick={() => void proceed()}>
                  Make it the executive board
                </Button>
              </>
            }
          >
            <Affected rows={boardRows(change, chosenName)} />
          </DialogContent>
        )}
      </Dialog>
    </form>
  );
}
