"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { within15s } from "@/lib/utils";
import { removeField } from "../../actions";
import type { FieldRow } from "./rows";

// "Delete the Major field?": the field and every member's answer to it go.

export function DeleteFieldDialog({
  field,
  onClose,
  onDeleted,
}: {
  field: FieldRow | null;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [saving, setSaving] = useState(false);

  async function remove() {
    if (!field) return;
    setSaving(true);
    try {
      const result = await within15s(removeField({ id: field.id }));
      if (!result.ok) throw new Error(result.error);
      toast.success("Field deleted.");
      onDeleted();
      onClose();
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't delete the field. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const n = field?.answerCount ?? 0;
  return (
    <Dialog open={field !== null} onOpenChange={(open) => !open && onClose()}>
      {field && (
        <DialogContent
          title={`Delete the ${field.name} field?`}
          description={
            n > 0
              ? `It comes off every profile, and the answers ${n} member${n === 1 ? "" : "s"} gave are deleted.`
              : // Placeholder copy, not yet worded by the designer.
                "It comes off every profile. Nobody has answered it yet."
          }
          onInteractOutside={(e) => saving && e.preventDefault()}
          onEscapeKeyDown={(e) => saving && e.preventDefault()}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="danger"
                busy={saving}
                onClick={() => void remove()}
              >
                {saving ? "Deleting…" : "Delete field"}
              </Button>
            </>
          }
        />
      )}
    </Dialog>
  );
}
