"use client";

import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { inputClass } from "../cell-editor";

/** Asks for a name to save the current filter under. Open while `naming` is set. */
export function SaveFilterDialog({
  naming,
  setNaming,
  saving,
  onSave,
}: {
  naming: string | null;
  setNaming: (name: string | null) => void;
  saving: boolean;
  onSave: (name: string) => void;
}) {
  return (
    <Dialog open={naming !== null} onOpenChange={(o) => !o && setNaming(null)}>
      <DialogContent
        title="Save this filter"
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              disabled={!naming?.trim() || saving}
              onClick={() => onSave(naming!)}
            >
              Save filter
            </Button>
          </>
        }
      >
        <Field id="filter-name" label="Name">
          {(props) => (
            <input
              {...props}
              value={naming ?? ""}
              maxLength={80}
              onChange={(e) => setNaming(e.target.value)}
              className={inputClass()}
            />
          )}
        </Field>
      </DialogContent>
    </Dialog>
  );
}
