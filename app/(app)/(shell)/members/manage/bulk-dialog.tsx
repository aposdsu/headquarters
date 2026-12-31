"use client";

import { useState } from "react";
import { MemberAvatar } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { Counter } from "@/components/ui/label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import {
  rawValue,
  pickedValue,
  shownAs,
  shownValue,
  toRow,
  type Column,
  type TableMember,
} from "@/server/members/table-view";
import { CellEditor, inputClass } from "./cell-editor";

// Edit…: one field set for every selected member who doesn't already have it.

const count = (n: number) => (n === 1 ? "1 member" : `${n} members`);

/** A box lists this many people until "Show more" shows the rest. */
const SHOWN = 10;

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
  const picked = column && value ? column : undefined;
  const changing = picked ? members.filter((m) => !has(m)) : [];
  const staying = picked ? members.filter(has) : [];
  const next = (m: TableMember) =>
    column?.type === "positions"
      ? [...m.positionIds, value].sort().join(",")
      : value;

  async function save() {
    if (saving || !column) return;
    setSaving(true);
    await onSave(
      changing.map((m) =>
        toRow(m.id, { [field]: next(m) }, columns, m.positionIds),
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
              disabled={changing.length === 0}
              onClick={() => void save()}
            >
              {saving ? "Saving…" : `Edit ${count(changing.length)}`}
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
          {picked && changing.length > 0 && (
            <PeopleBox
              key={`${field}/${value}`}
              id="bulk-affected"
              heading="Affected members"
              counter={changing.length}
              rows={changing}
              lineOf={(m) =>
                `${shownValue(m, picked) || "Empty"}, then ${shownAs(m, picked, next(m))}`
              }
            />
          )}
          {picked && staying.length > 0 && (
            <PeopleBox
              key={`${field}/${value}`}
              id="bulk-staying"
              heading={
                staying.length === 1
                  ? "1 person doesn't change"
                  : `${staying.length} people don't change`
              }
              rows={staying}
              lineOf={() => `Already ${pickedValue(picked, value)}`}
            />
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** A group of people under what happens to them, the first few until asked. */
function PeopleBox({
  id,
  heading,
  counter,
  rows,
  lineOf,
}: {
  id: string;
  heading: string;
  counter?: number;
  rows: TableMember[];
  lineOf: (m: TableMember) => string;
}) {
  const [all, setAll] = useState(false);
  const visible = all ? rows : rows.slice(0, SHOWN);
  return (
    <div
      role="group"
      aria-labelledby={id}
      className="overflow-hidden rounded-md border border-border-default"
    >
      <h3
        id={id}
        className={cn(
          "flex items-center gap-2 border-b border-border-default bg-canvas-subtle px-4 py-3",
          TYPE.sectionTitle,
        )}
      >
        {heading}
        {counter !== undefined && <Counter>{counter}</Counter>}
      </h3>
      <ul>
        {visible.map((m) => (
          <li
            key={m.id}
            className="flex min-h-14 items-center gap-3 border-border-muted px-4 py-2 not-first:border-t"
          >
            <MemberAvatar
              initials={m.initials}
              photoUrl={m.photoUrl}
              size={32}
            />
            <span className="min-w-0 flex-1">
              <span className={cn("block truncate", TYPE.itemTitle)}>
                {m.name}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {lineOf(m)}
              </span>
            </span>
          </li>
        ))}
      </ul>
      {rows.length > visible.length && (
        <button
          type="button"
          onClick={() => setAll(true)}
          className="min-h-11 w-full border-t border-border-muted px-4 py-2 text-left text-link"
        >
          Show more
        </button>
      )}
    </div>
  );
}
