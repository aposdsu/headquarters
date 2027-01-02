"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { startTransition, useState, type FormEvent } from "react";
import { toast } from "sonner";
import { startsAfresh, useStartOver } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { Page } from "@/app/(app)/_shell/page-frame";
import { MemberPicker, type PickableMember } from "@/components/member-picker";
import { Button, buttonClass } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass, FieldError } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { plural } from "@/lib/counted-words";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s } from "@/lib/utils";
import { addFamily, removeFamily, saveFamily } from "../../actions";
import { NeedsJavaScript } from "../../needs-javascript";

const LIST = "/members/family-tree/families";

const notSaved =
  "Couldn't save the change. Someone may have changed the tree since you opened it. Reload the page and try again.";
const notDeleted = "Couldn't delete the family. Try again.";

export const FamilyForm = startsAfresh(OpenFamilyForm);

function OpenFamilyForm({
  family,
  starters,
  lineIds,
}: {
  family: { id: string; name: string } | null;
  /** Each member who starts a line, and how many are in it. */
  starters: (PickableMember & { size: number })[];
  lineIds: string[];
}) {
  const router = useRouter();
  const startOver = useStartOver();
  const [name, setName] = useState(family?.name ?? "");
  const [lines, setLines] = useState(lineIds);
  // Sent with a new family, so sending the form twice makes one.
  const [newId] = useState(() => crypto.randomUUID());
  const [errors, setErrors] = useState<Record<string, string[]>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [name.trim(), [...lines].sort()],
    showsSaved: !!family,
    saving: busy,
  });
  const members = starters
    .filter((s) => lines.includes(s.id))
    .reduce((sum, s) => sum + s.size, 0);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErrors({});
    setBusy(true);
    try {
      const result = await within15s(
        family
          ? saveFamily({ familyId: family.id, name, lineIds: lines })
          : addFamily({ name, lineIds: lines, idempotencyKey: newId }),
      );
      if (result.ok) {
        if (
          !saidKeptFirst(result, {
            label: "Edit",
            onClick: () => router.push(`${LIST}/${newId}`),
          })
        ) {
          toast("Saved.");
        }
        leaving.saved();
        startTransition(() => {
          if (!family) startOver();
          router.push(LIST);
        });
      } else {
        setErrors(
          result.error === "invalid-input"
            ? result.fieldErrors
            : { "": [notSaved] },
        );
      }
    } catch {
      // Slow or offline: keep what was typed.
      setErrors({ "": [notSaved] });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      const result = await within15s(removeFamily({ familyId: family!.id }));
      if (result.ok) {
        // A full load: this page is the deleted family's, so none of it is kept.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign(LIST);
        return;
      }
    } catch {
      // Slow or offline: the same message as a refusal.
    }
    setBusy(false);
    setConfirming(false);
    setErrors({ "": [notDeleted] });
  }

  return (
    <Page title={family ? `${family.name} family` : "New family"} width="form">
      <NeedsJavaScript />
      <form onSubmit={submit} noValidate className="flex flex-col gap-4">
        {leaving.question}
        {errors[""] && <FieldError id="form-error">{errors[""][0]}</FieldError>}
        <Field id="name" label="Name" error={errors.name?.[0]}>
          {(field) => (
            <input
              {...field}
              value={name}
              maxLength={80}
              onChange={(e) => setName(e.target.value)}
              className={fieldClass(errors.name?.[0])}
            />
          )}
        </Field>
        <Field
          id="lines"
          label="Lines"
          hint="Search for the member each line starts with. A line moved here leaves its old family."
          error={errors.lineIds?.[0]}
        >
          {() => (
            <MemberPicker
              members={starters}
              chosen={lines}
              onChange={setLines}
              label="Lines"
              title="Lines"
              chosenDetail
            />
          )}
        </Field>
        <p className={cn("text-fg-muted", TYPE.small)}>
          {plural(members, "member")} in {plural(lines.length, "line")}
        </p>
        <div className="flex flex-col-reverse gap-2 md:flex-row md:justify-end">
          <Link href={LIST} className={buttonClass()}>
            Cancel
          </Link>
          <Button type="submit" variant="primary" busy={busy}>
            {busy ? "Saving…" : "Save"}
          </Button>
        </div>
        {family && (
          <div>
            <Button
              variant="danger-outline"
              onClick={() => setConfirming(true)}
            >
              Delete family…
            </Button>
          </div>
        )}
      </form>
      {family && (
        <Dialog open={confirming} onOpenChange={setConfirming}>
          <DialogContent
            title={`Delete the ${family.name} family?`}
            description={`Its ${plural(lineIds.length, "line")} ${lineIds.length === 1 ? "moves" : "move"} to No family. Nobody's bigs or littles change.`}
            footer={
              <>
                <Button onClick={() => setConfirming(false)}>Cancel</Button>
                <Button variant="danger" busy={busy} onClick={remove}>
                  Delete family
                </Button>
              </>
            }
          />
        </Dialog>
      )}
    </Page>
  );
}
