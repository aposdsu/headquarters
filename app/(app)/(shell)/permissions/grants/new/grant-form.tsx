"use client";

import { useRouter } from "next/navigation";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { useAddressCheck } from "@/components/address-check";
import { PickOne, type PickableKind } from "@/components/member-picker";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { cn, within15s, failedText } from "@/lib/utils";
import { useOnLeave } from "@/lib/use-on-leave";
import { plural } from "../../../groups/parts";
import { FormButtons } from "../../../members/form-buttons";
import { newGrant } from "../../actions";
import { NeedsJavaScript } from "../../parts";

// A role is never granted to a role.
type Holder = Exclude<PickableKind, "role">;

export type Choice = {
  kind: Holder;
  id: string;
  name: string;
  /** A position's name where its group isn't shown. */
  called?: string;
  initials: string;
  /** A member's "PNM class · status". */
  detail?: string;
  /** A position's group. */
  groupName?: string;
};

const HOLDER_FIELD: Record<Holder, string> = {
  group: "groupId",
  position: "positionId",
  "account-type": "accountTypeId",
  member: "memberId",
};

type Errors = { roleId?: string; holder?: string; termId?: string };

export const GrantForm = startsAfresh(OpenGrantForm);

function OpenGrantForm({
  roles,
  terms,
  defaults,
  choices,
  reach,
}: {
  /** Each role's permissions by name, as the roles page lists them. */
  roles: { id: string; name: string; allows: string[] }[];
  terms: { id: string; name: string }[];
  defaults: { roleId: string; termId: string };
  choices: Choice[];
  /** People each choice covers, by term id, then by "kind:id". */
  reach: Record<string, Record<string, number>>;
}) {
  const router = useRouter();
  const [roleId, setRoleId] = useState(defaults.roleId);
  const [holder, setHolder] = useState<string | null>(null);
  const [termId, setTermId] = useState(defaults.termId);
  const [errors, setErrors] = useState<Errors>({});
  const [saving, setSaving] = useState(false);
  const leaving = useAskBeforeLeaving({
    typed: [roleId, holder, termId],
    saving,
  });
  // Saved and gone back to, it's ready to be saved again.
  useOnLeave(() => setSaving(false));

  const counts = reach[termId] ?? {};
  const covers = (c: Choice) =>
    c.kind === "member" ? 1 : (counts[`${c.kind}:${c.id}`] ?? 0);
  const items = choices.map((c) => ({
    id: `${c.kind}:${c.id}`,
    kind: c.kind,
    name: c.name,
    called: c.called,
    initials: c.initials,
    detail:
      c.kind === "member"
        ? (c.detail ?? "")
        : c.kind === "position"
          ? `${c.groupName} · ${plural(covers(c), "holder")}`
          : plural(covers(c), "member"),
  }));
  const chosenRole = roles.find((r) => r.id === roleId);
  const chosen = choices.find((c) => `${c.kind}:${c.id}` === holder);

  const { withCheck, question } = useAddressCheck();
  const focusRefused = useRefusedField();

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found: Errors = {};
    if (!roleId) found.roleId = "Choose a role.";
    if (!chosen) found.holder = "Choose who gets it.";
    setErrors(found);
    if (found.roleId) return focusField("roleId");
    if (!chosen) return focusField("holder");
    setSaving(true);
    try {
      const result = await withCheck((checked) =>
        within15s(
          newGrant(
            { roleId, termId, [HOLDER_FIELD[chosen.kind]]: chosen.id },
            checked,
          ),
        ),
      );
      if (!result) return setSaving(false);
      if (result.ok) {
        const role = roles.find((r) => r.id === roleId)?.name;
        const term = terms.find((t) => t.id === termId)?.name;
        toast.success(
          `Granted ${role} to ${chosen.called ?? chosen.name} for ${term}.`,
        );
        leaving.saved();
        router.push(`/permissions?tab=grants&term=${termId}`);
        return;
      }
      if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        const found = {
          roleId: f.roleId?.[0],
          termId: f.termId?.[0],
          holder: f.holder?.[0] ?? f[""]?.[0],
        };
        setErrors(found);
        const first = (["roleId", "holder", "termId"] as const).find(
          (k) => found[k],
        );
        if (first) focusRefused(first);
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      toast.error(failedText(error, "Couldn't grant the role."));
    }
    setSaving(false);
  }

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      {question}
      <NeedsJavaScript>
        Granting a role needs JavaScript. Turn it on in your browser to grant
        it.
      </NeedsJavaScript>
      <div className="flex flex-col gap-4">
        <Field
          id="roleId"
          label="Role"
          error={errors.roleId}
          below={
            chosenRole?.allows.length ? (
              <RoleAllows role={chosenRole} />
            ) : undefined
          }
        >
          {(props) => (
            <select
              {...props}
              value={roleId}
              onChange={(e) => setRoleId(e.target.value)}
              className={fieldClass(errors.roleId)}
            >
              <option value="">Choose a role</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field
          id="holder"
          label="Give it to"
          error={errors.holder}
          below={chosen && `Covers ${plural(covers(chosen), "member")}`}
        >
          {(props) => (
            <PickOne
              id={props.id}
              describedBy={props["aria-describedby"]}
              items={items}
              value={holder}
              onChange={(next) => {
                setHolder(next);
                if (next) setErrors((e) => ({ ...e, holder: undefined }));
              }}
              label="Give it to"
              title="Give it to"
              placeholder="Search people, groups and positions"
              noMatch={(s) => `No one matches "${s}".`}
              error={errors.holder}
            />
          )}
        </Field>
        <Field
          id="termId"
          label="Term"
          hint="The grant ends with the term."
          error={errors.termId}
        >
          {(props) => (
            <select
              {...props}
              value={termId}
              onChange={(e) => setTermId(e.target.value)}
              className={fieldClass(errors.termId)}
            >
              {terms.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          )}
        </Field>
      </div>
      {roles.length === 0 && (
        <p className={cn("mt-4 text-fg-muted", TYPE.small)}>
          Make a role first, on the Roles tab.
        </p>
      )}
      {terms.length === 0 && (
        <p className={cn("mt-4 text-fg-muted", TYPE.small)}>
          Every grant lasts one term, so add a term first, in Settings, under
          Terms.
        </p>
      )}
      <FormButtons
        submit="Grant role"
        busy={saving}
        busyLabel="Granting…"
        onCancel={() => leaving.go("/permissions?tab=grants")}
      />
    </form>
  );
}

// Past this many, the line stops at the first five and links to the role.
const SHOWN = 5;

/** What a role allows: "Edit all calendars, Close events". */
function RoleAllows({ role }: { role: { id: string; allows: string[] } }) {
  if (role.allows.length === 0) return null;
  if (role.allows.length <= SHOWN + 1) return <>{role.allows.join(", ")}</>;
  return (
    <>
      {role.allows.slice(0, SHOWN).join(", ")},{" "}
      <Link
        href={`/permissions/roles/${role.id}`}
        className="text-link underline"
      >
        and {role.allows.length - SHOWN} more
      </Link>
    </>
  );
}
