"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import {
  rawValue,
  shownValue,
  toRow,
  type Column,
  type TableMember,
} from "@/server/members/table-view";
import { CellEditor, inputClass } from "./cell-editor";

// Edit…: one field set for every selected member who doesn't already have it.

const count = (n: number) => (n === 1 ? "1 member" : `${n} members`);

export function BulkDialog({
  members,
  columns,
  onClose,
  onSave,
}: {
  members: TableMember[];
  columns: Column[];
  onClose: () => void;
  onSave: (rows: ReturnType<typeof toRow>[]) => Promise<void>;
}) {
  const [field, setField] = useState("");
  const [value, setValue] = useState("");
  const [saving, setSaving] = useState(false);
  const column = columns.find((c) => c.id === field);
  // One position is chosen here, and added to the ones each member holds.
  const control: Column | undefined =
    column?.type === "positions" ? { ...column, type: "choice" } : column;

  const has = (m: TableMember) =>
    column?.type === "positions"
      ? m.positionIds.includes(value)
      : rawValue(m, field) === value;
  const changing = column && value ? members.filter((m) => !has(m)) : [];
  const already = members.length - changing.length;
  const shown =
    !control || !value
      ? ""
      : column?.type === "positions"
        ? (column.options?.find((o) => o.value === value)?.label ?? "")
        : shownValue({ ...members[0]!, values: { [field]: value } }, control);

  async function save() {
    if (saving || !column) return;
    setSaving(true);
    await onSave(
      changing.map((m) =>
        toRow(
          m.id,
          {
            [field]:
              column.type === "positions"
                ? [...m.positionIds, value].sort().join(",")
                : value,
          },
          columns,
        ),
      ),
    );
    setSaving(false);
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent
        title={`Edit ${count(members.length)}`}
        changed={!!value}
        footer={
          <>
            <DialogClose asChild>
              <Button>Cancel</Button>
            </DialogClose>
            <Button
              variant="primary"
              busy={saving}
              disabled={!column || !value}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : `Edit ${count(members.length)}`}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-4">
          <Field id="bulk-field" label="Field">
            {(props) => (
              <select
                {...props}
                value={field}
                onChange={(e) => {
                  setField(e.target.value);
                  setValue("");
                }}
                className={inputClass()}
              >
                <option value="" disabled>
                  Choose a field
                </option>
                {columns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.label}
                  </option>
                ))}
              </select>
            )}
          </Field>
          {control && (
            <Field id="bulk-value" label={control.label}>
              {(props) => (
                <CellEditor
                  id={props.id}
                  column={control}
                  value={value}
                  saved={value}
                  onChange={setValue}
                />
              )}
            </Field>
          )}
          {column && value && (
            <p className={cn("text-fg-muted", TYPE.small)}>
              Sets {column.label} to {shown} for {count(changing.length)}.
              {already > 0 &&
                ` ${already} already ${already === 1 ? "has" : "have"} it.`}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
