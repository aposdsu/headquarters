"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Field, fieldClass } from "@/components/ui/field";
import { within15s } from "@/lib/utils";
import { FormButtons } from "../../members/form-buttons";
import { choose } from "../actions";

type Group = {
  id: string;
  name: string;
  positions: { id: string; name: string }[];
};

type Errors = { groupId?: string; positionId?: string };

export function LeadersForm({
  groups,
  ...saved
}: {
  groups: Group[];
  groupId: string;
  positionId: string;
}) {
  const router = useRouter();
  const [groupId, setGroupId] = useState(saved.groupId);
  const [positionId, setPositionId] = useState(saved.positionId);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found: Errors = {
      groupId: groupId ? undefined : "Choose a group.",
      positionId: positionId ? undefined : "Choose a position.",
    };
    setErrors(found);
    const first = (["groupId", "positionId"] as const).find((k) => found[k]);
    if (first) {
      document.getElementById(first)?.focus();
      return;
    }
    setSaving(true);
    try {
      const result = await within15s(choose({ groupId, positionId }));
      if (!result.ok) throw new Error(result.error);
      toast.success("Saved.");
      router.push("/setup");
    } catch {
      // Placeholder copy, not yet worded by the designer.
      toast.error("Couldn't save your changes. Try again.");
      setSaving(false);
    }
  }

  return (
    <form noValidate onSubmit={save} className="pb-24 lg:pb-0">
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
        <Field
          id="positionId"
          label="Treasurer"
          hint="This position manages dues and fees."
          error={errors.positionId}
        >
          {(props) => (
            <select
              {...props}
              className={fieldClass(errors.positionId)}
              value={positionId}
              onChange={(e) => setPositionId(e.target.value)}
            >
              <option value="">Choose a position</option>
              {groups
                .filter((g) => g.positions.length > 0)
                .map((g) => (
                  <optgroup key={g.id} label={g.name}>
                    {g.positions.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </optgroup>
                ))}
            </select>
          )}
        </Field>
      </div>
      <FormButtons
        submit="Save"
        busy={saving}
        busyLabel="Saving…"
        onCancel={() => router.push("/setup")}
      />
    </form>
  );
}
