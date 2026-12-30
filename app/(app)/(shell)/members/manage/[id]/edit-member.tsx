"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { useAddressCheck } from "@/components/address-check";
import { Page } from "@/app/(app)/_shell/page-frame";
import { Button } from "@/components/ui/button";
import { Field } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { within15s, failedText } from "@/lib/utils";
import {
  changedCells,
  chosenFrom,
  chosenFromAfter,
  problemWith,
  rawValue,
  toRow,
  type ChosenFrom,
  type Column,
  type TableMember,
} from "@/server/members/table-view";
import { LINK } from "../../change-sign-in-email";
import { sentOrWaits } from "../../invitations-go-out";
import { useMarkEmailWorking } from "../../mark-email-working";
import { saveCheckedRows } from "../save-rows";
import { CellEditor } from "../cell-editor";

export const EditMember = startsAfresh(OpenEditMember);

function OpenEditMember({
  member,
  columns,
}: {
  member: TableMember;
  columns: Column[];
}) {
  const router = useRouter();
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [madeFrom, setMadeFrom] = useState<ChosenFrom>({});
  const [failure, setFailure] = useState<{
    field: string;
    message: string;
  } | null>(null);
  const [saving, setSaving] = useState(false);
  const { markEmailWorking } = useMarkEmailWorking();
  // A bouncing address is what brought them here, so it comes first, and stays
  // there once it's marked as working.
  const [emailFirst] = useState(member.bounced);
  const ordered = emailFirst
    ? [...columns].sort(
        (a, b) => Number(b.id === "email") - Number(a.id === "email"),
      )
    : columns;
  const changed = changedCells({ [member.id]: draft }, [member], columns)[
    member.id
  ];
  const leaving = useAskBeforeLeaving({
    changed: !!changed,
    showsSaved: true,
    saving,
  });
  const back = () => leaving.go("/members/manage");

  const { ask, question } = useAddressCheck();

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    if (!changed) return back();
    // A birthday with only one half chosen is never sent.
    const half = columns.find(
      (c) => c.type === "birthday" && changed[c.id] !== undefined,
    );
    const problem = half && problemWith(half, changed[half.id]!);
    if (problem) {
      return setFailure({ field: half.id, message: problem });
    }
    setSaving(true);
    try {
      const result = await saveCheckedRows(
        [toRow(member.id, changed, columns, madeFrom[member.id], member)],
        ask,
      );
      if (!result || "error" in result) throw new Error("refused");
      const [failed] = result.failed;
      if (failed) {
        setMadeFrom((from) => chosenFromAfter(from, result.failed));
        return setFailure(failed);
      }
      for (const address of result.invited) {
        toast.success(
          sentOrWaits(
            { name: member.name, heldUntil: result.held?.[address] },
            result.email,
            `Invitation sent to ${address}.`,
          ),
        );
      }
      for (const address of result.linked) {
        toast.success(`Link sent to ${address}.`);
      }
      if (Object.keys(changed).length > result.linked.length) {
        toast.success("Saved.");
      }
      // Going Back shows this form as it was left, so the next change starts
      // from what's saved now.
      // A new address that goes by a link isn't saved until they follow it.
      leaving.saved(undefined, {
        waiting: result.linked.length ? ["edit-email"] : [],
      });
      setDraft({});
      setMadeFrom({});
      setFailure(null);
      router.push("/members/manage");
    } catch (error) {
      toast.error(failedText(error, "Couldn't save the changes."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <Page title={`Edit ${member.name}`} width="form">
      <form onSubmit={(e) => void save(e)} noValidate className="pb-24">
        {question}
        {leaving.question}
        {failure && (
          <Flash variant="danger" className="mb-4">
            {failure.message}
          </Flash>
        )}
        <div className="flex flex-col gap-4">
          {ordered.map((c) => {
            const saved = rawValue(member, c.id);
            const wrong =
              failure && (failure.field === c.id || failure.field === c.fieldId)
                ? failure.message
                : undefined;
            return (
              <Field
                key={c.id}
                id={`edit-${c.id}`}
                label={c.label}
                hint={
                  c.id === "email" &&
                  member.bounced && (
                    <>
                      Emails to this address bounce. Check it with{" "}
                      {member.firstName}.
                      {member.bouncedOn && (
                        <>
                          {" "}
                          <button
                            type="button"
                            onClick={() => void markEmailWorking(member.id)}
                            className={LINK}
                          >
                            Mark email as working
                          </button>
                        </>
                      )}
                    </>
                  )
                }
                error={wrong}
              >
                {(props) => (
                  <CellEditor
                    id={props.id}
                    column={c}
                    value={draft[c.id] ?? saved}
                    saved={saved}
                    error={wrong}
                    onChange={(value) => {
                      setMadeFrom((from) => chosenFrom(from, member, c.id));
                      setDraft((d) => ({ ...d, [c.id]: value }));
                    }}
                  />
                )}
              </Field>
            );
          })}
        </div>
        <div
          data-bottom-bar
          className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:justify-end md:px-6 lg:static lg:mt-6 lg:justify-start lg:border-0 lg:p-0"
        >
          <Button
            type="submit"
            variant="primary"
            size="bar"
            busy={saving}
            className="max-md:flex-1"
          >
            {saving ? "Saving…" : "Save changes"}
          </Button>
          <Button size="bar" variant="invisible" onClick={back}>
            Cancel
          </Button>
        </div>
      </form>
    </Page>
  );
}
