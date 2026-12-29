"use client";

import { useShell } from "@/app/(app)/_shell/nav";
import Link from "next/link";
import { Mail, Pencil, Plus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { useAddressCheck } from "@/components/address-check";
import {
  MemberSearch,
  PickerFooter,
  type PickableMember,
} from "@/components/member-picker";
import { MemberAvatar } from "@/components/ui/avatar";
import { RefusalFlash, refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, fieldClass } from "@/components/ui/field";
import { TYPE } from "@/components/ui/type";
import { namesLine } from "@/lib/names-line";
import { cn, failedText, within15s } from "@/lib/utils";
import {
  addPositionHolders,
  removeAccount,
  removeEndedPositionHolding,
  removePosition,
  removePositionHolder,
  renameOnePosition,
  saveAccount,
} from "../../../actions";
import { CopyButton } from "../../../../members/profile-parts";
import { Affected, Box, MutedRow, plural, sideButton } from "../../../parts";

// A position's page: a term's holders (remove one, add several), the
// position's own Google account, Rename and Delete position.

type Holder = { id: string; name: string; initials: string; also?: string };
/** Someone taken off it while the term ran: "Oct 2 to Nov 14, 2026". */
type Ended = Holder & { dates: string; until: string };

export function Holders({
  positionId,
  positionName,
  term,
  aside,
  holders,
  ended = [],
  members,
  note,
  nobody,
  keepsDates = false,
  removed,
  editable = true,
}: {
  positionId: string;
  positionName: string;
  term: { id: string; name: string };
  /** "Jan 20 to May 22" or "From Aug 24". */
  aside: string;
  holders: Holder[];
  ended?: Ended[];
  /** Who can be added: everyone with an HQ account. */
  members: PickableMember[];
  /** One muted line above the rows, such as when next term's holders start. */
  note?: string;
  /** In place of "No one holds this position", such as who has it next. */
  nobody?: string;
  /** The term is running, so HQ keeps when someone taken off it held it. */
  keepsDates?: boolean;
  /** What someone taken off it loses, for the confirmation. */
  removed: string;
  /** False for someone who can see the position but not change it. */
  editable?: boolean;
}) {
  const [removing, setRemoving] = useState<Holder | null>(null);
  const [mistake, setMistake] = useState(false);
  const [forgetting, setForgetting] = useState<Ended | null>(null);
  const [adding, setAdding] = useState(false);
  const [saving, setSaving] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  // Why HQ refused the change the open dialog asked for.
  const [refused, setRefused] = useState<string | null>(null);
  const held = new Set(holders.map((h) => h.id));
  const addable = members.filter((m) => !held.has(m.id));

  const { withCheck, question } = useAddressCheck();

  async function remove(h: Holder) {
    setSaving(true);
    setRefused(null);
    const couldnt = `Couldn't remove ${h.name}.`;
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(
        removePositionHolder({
          positionId,
          termId: term.id,
          memberId: h.id,
          addedByMistake: mistake,
        }),
      );
      if (result.ok) {
        toast.success(`Removed ${h.name} from ${positionName}.`);
        setRemoving(null);
      } else if (refusalOf(result)) setRefused(refusalOf(result));
      else toast.error(failed);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  async function forget(h: Ended) {
    setSaving(true);
    setRefused(null);
    const failed = "Couldn't remove it. Try again.";
    try {
      const result = await within15s(
        removeEndedPositionHolding({
          positionId,
          termId: term.id,
          memberId: h.id,
          until: h.until,
        }),
      );
      if (result.ok) {
        toast.success(`Removed the record of ${h.name}.`);
        setForgetting(null);
      } else if (refusalOf(result)) setRefused(refusalOf(result));
      else toast.error(failed);
    } catch {
      toast.error(failed);
    } finally {
      setSaving(false);
    }
  }

  async function add() {
    setSaving(true);
    setRefused(null);
    const added = chosen.flatMap(
      (id) => members.find((m) => m.id === id)?.name ?? [],
    );
    const couldnt =
      added.length === 1 && chosen.length === 1
        ? `Couldn't add ${added[0]}.`
        : "Couldn't add the people.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await withCheck((checked) =>
        within15s(
          addPositionHolders(
            { positionId, termId: term.id, memberIds: chosen },
            checked,
          ),
        ),
      );
      if (!result) return;
      if (result.ok) {
        toast.success(
          result.data.transition
            ? `Added ${new Intl.ListFormat("en").format(added)}. The hand-over task is on both terms' holders' task lists.`
            : chosen.length === 1 && added.length === 1
              ? `Added ${added[0]} to ${positionName}.`
              : `Added ${chosen.length} people to ${positionName}.`,
        );
        setAdding(false);
        setChosen([]);
      } else if (refusalOf(result)) setRefused(refusalOf(result));
      else toast.error(failed);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      {question}
      <Box title={`${term.name} holders`} count={holders.length} aside={aside}>
        {note && (
          <li className={cn("px-4 py-3 text-fg-muted", TYPE.small)}>{note}</li>
        )}
        {holders.length === 0 && (
          <MutedRow>
            {nobody ?? `No one holds this position in ${term.name}.`}
          </MutedRow>
        )}
        {holders.map((h) => (
          <li
            key={h.id}
            className="flex min-h-14 flex-wrap items-center gap-3 border-t border-border-muted px-4 py-2 first:border-0"
          >
            <MemberAvatar initials={h.initials} size={32} />
            <span className="min-w-20 flex-1">
              <span className={cn(TYPE.itemTitle, "block truncate")}>
                {h.name}
              </span>
              {h.also && (
                <span className={cn("block text-fg-muted", TYPE.small)}>
                  {h.also}
                </span>
              )}
            </span>
            {editable && (
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove ${h.name}`}
                onClick={() => {
                  setRefused(null);
                  setMistake(false);
                  setRemoving(h);
                }}
                className="-mr-2"
              >
                <X aria-hidden className="text-fg-muted" />
              </Button>
            )}
          </li>
        ))}
        {ended.map((h, i) => (
          // The same person can have been on it twice.
          <li
            key={`${h.id} ${i}`}
            className="flex min-h-14 flex-wrap items-center gap-3 border-t border-border-muted px-4 py-2"
          >
            <MemberAvatar initials={h.initials} size={32} />
            <span className="min-w-20 flex-1 text-fg-muted">
              <span className={cn(TYPE.itemTitle, "block truncate")}>
                {h.name}
              </span>
              <span className={cn("block", TYPE.small)}>
                {held.has(h.id) ? "Held it" : "No longer holds it"} · {h.dates}
              </span>
            </span>
            {editable && (
              <Button
                variant="invisible"
                size="icon"
                aria-label={`Remove the record of ${h.name}`}
                onClick={() => {
                  setRefused(null);
                  setForgetting(h);
                }}
                className="-mr-2"
              >
                <X aria-hidden className="text-fg-muted" />
              </Button>
            )}
          </li>
        ))}
        {editable && (
          <li className="border-t border-border-muted">
            <button
              type="button"
              onClick={() => {
                setRefused(null);
                setAdding(true);
              }}
              className="flex min-h-11 w-full items-center gap-2 px-4 text-link focus-inside hover:bg-control-hover"
            >
              <Plus aria-hidden className="size-4" />
              Add holders
            </button>
          </li>
        )}
      </Box>

      <Dialog
        open={removing !== null}
        onOpenChange={(open) => !open && !saving && setRemoving(null)}
      >
        {removing && (
          <DialogContent
            title={`Remove ${removing.name} from ${positionName}?`}
            description={removed}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={saving}
                  onClick={() => void remove(removing)}
                >
                  {saving ? "Removing…" : "Remove"}
                </Button>
              </>
            }
          >
            {keepsDates && (
              <CheckboxRow
                checked={mistake}
                onCheckedChange={setMistake}
                disabled={saving}
                detail="The app keeps no record that they held it."
              >
                They were added by mistake
              </CheckboxRow>
            )}
            {refused && <RefusalFlash className="mt-3">{refused}</RefusalFlash>}
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={forgetting !== null}
        onOpenChange={(open) => !open && !saving && setForgetting(null)}
      >
        {forgetting && (
          <DialogContent
            title={`Remove the record of ${forgetting.name}?`}
            description={`The app will no longer show that they held ${positionName} (${forgetting.dates}). Do this if they were added by mistake.`}
            footer={
              <>
                <DialogClose asChild>
                  <Button disabled={saving}>Cancel</Button>
                </DialogClose>
                <Button
                  variant="danger"
                  busy={saving}
                  onClick={() => void forget(forgetting)}
                >
                  {saving ? "Removing…" : "Remove"}
                </Button>
              </>
            }
          >
            {refused && <RefusalFlash>{refused}</RefusalFlash>}
          </DialogContent>
        )}
      </Dialog>

      <Dialog
        open={adding}
        onOpenChange={(open) => {
          if (saving) return;
          setAdding(open);
          if (!open) setChosen([]);
        }}
      >
        <DialogContent
          title={`Add holders for ${term.name}`}
          changed={chosen.length > 0}
          className="h-[90dvh] md:h-[min(560px,90dvh)]"
          footer={
            <PickerFooter count={chosen.length}>
              <DialogClose asChild>
                <Button disabled={saving} className="max-md:hidden">
                  Cancel
                </Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                disabled={chosen.length === 0}
                onClick={() => void add()}
              >
                Add {plural(chosen.length, "holder")}
              </Button>
            </PickerFooter>
          }
        >
          <MemberSearch
            members={addable}
            chosen={chosen}
            onToggle={(id) =>
              setChosen((c) =>
                c.includes(id) ? c.filter((x) => x !== id) : [...c, id],
              )
            }
            label={`Add holders for ${term.name}`}
            noMatchHint="Someone new joins through Membership first."
            autoFocus
          />
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function RenamePosition({
  position,
}: {
  position: { id: string; name: string };
}) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(position.name);
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError("Give the position a name.");
      return;
    }
    setSaving(true);
    const couldnt = "Couldn't rename the position.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(
        renameOnePosition({ positionId: position.id, name }),
      );
      if (result.ok) {
        toast.success("Renamed.");
        setOpen(false);
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.name?.[0] ?? failed);
      } else toast.error(failed);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Button
        className={sideButton}
        onClick={() => {
          setName(position.name);
          setError(undefined);
          setOpen(true);
        }}
      >
        <Pencil aria-hidden />
        Rename
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title="Rename position"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                type="submit"
                form="rename-form"
                variant="primary"
                busy={saving}
              >
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          }
        >
          <form id="rename-form" noValidate onSubmit={submit}>
            <Field
              id="rename-name"
              label="Name"
              error={error}
              below="Its holders, grants and history stay with it."
            >
              {(props) => (
                <input
                  {...props}
                  value={name}
                  maxLength={80}
                  autoFocus
                  onFocus={(e) => e.currentTarget.select()}
                  onChange={(e) => setName(e.target.value)}
                  className={fieldClass(error)}
                />
              )}
            </Field>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}

export function DeletePosition({
  position,
  groupId,
  holders,
  grants,
  overrides,
  leads,
}: {
  position: { id: string; name: string };
  groupId: string;
  /** Who holds it this term or later, by name. */
  holders: string[];
  /** The roles granted to it, by name. */
  grants: string[];
  /** How many overrides it has. */
  overrides: number;
  /** The groups it leads, by name, which will have no leader. */
  leads: string[];
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);

  function toggle(next: boolean) {
    setRefused(null);
    setOpen(next);
  }

  async function remove() {
    setSaving(true);
    setRefused(null);
    const couldnt = "Couldn't delete the position.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(
        removePosition({ positionId: position.id }),
      );
      if (result.ok) {
        toast.success("Position deleted.");
        setOpen(false);
        router.push(`/groups/${groupId}`);
      } else if (refusalOf(result)) setRefused(refusalOf(result));
      else toast.error(failed);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  const listed = (n: number, one: string, names: string[]) =>
    n ? `${plural(n, one)}: ${names.join(", ")}` : plural(n, one);

  return (
    <>
      <Button variant="danger-outline" onClick={() => toggle(true)}>
        Delete position…
      </Button>
      <Dialog open={open} onOpenChange={(next) => !saving && toggle(next)}>
        <DialogContent
          title={`Delete ${position.name}?`}
          description={`Its holders lose what ${position.name} gives them now, and its grants and overrides go. Past terms' records keep the position.`}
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
                {saving ? "Deleting…" : "Delete position"}
              </Button>
            </>
          }
        >
          <Affected
            rows={[
              { label: listed(holders.length, "holder", holders) },
              { label: listed(grants.length, "grant", grants) },
              { label: plural(overrides, "override") },
              ...(leads.length === 1
                ? [
                    {
                      label: `${leads[0]} will have no leader`,
                      note: "Its holders stop being part of it, unless they hold a position there.",
                    },
                  ]
                : leads.length
                  ? [
                      {
                        label: `${leads.length} groups will have no leader`,
                        note: `${namesLine(leads)}. Its holders stop being part of them, unless they hold a position there.`,
                      },
                    ]
                  : []),
            ]}
          />
          <RefusalFlash className="mt-3">{refused}</RefusalFlash>
        </DialogContent>
      </Dialog>
    </>
  );
}

const MONO = "font-mono text-[0.8125rem] leading-5 lg:text-xs lg:leading-4.5";

/** The position's own chapter Google account: set, changed and removed by admins, read only for holders. */
export function PositionAccount({
  positionId,
  positionName,
  email,
  domain,
  canSetDomain,
  editable,
}: {
  positionId: string;
  positionName: string;
  email: string | null;
  /** The chapter's Google Workspace domain, if it's set. */
  domain: string | null;
  /** Whether this person can open the setting for it. */
  canSetDomain: boolean;
  editable: boolean;
}) {
  const { appName } = useShell();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [value, setValue] = useState(email ?? "");
  const [error, setError] = useState<string>();
  const [saving, setSaving] = useState(false);

  function start() {
    setValue(email ?? "");
    setError(undefined);
    setOpen(true);
  }

  // No account can be saved until the chapter's domain is set.
  const needsDomain = (
    <p className={cn("text-fg-muted", TYPE.small)}>
      {canSetDomain ? (
        <>
          Add the chapter&apos;s Google Workspace domain first, in Settings,
          under General.{" "}
          <Link
            href="/settings/chapter/general#workspace-domain"
            className="text-link underline"
          >
            Go to Settings
          </Link>
        </>
      ) : (
        "The chapter's Google Workspace domain isn't set yet. An admin sets it in Settings."
      )}
    </p>
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!value.trim()) {
      setError("Enter the account's email address.");
      return;
    }
    setSaving(true);
    const couldnt = "Couldn't save the account.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(saveAccount({ positionId, email: value }));
      if (result.ok) {
        toast.success("Saved.");
        setOpen(false);
      } else if (result.error === "invalid-input") {
        setError(result.fieldErrors.email?.[0] ?? failed);
      } else toast.error(failed);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    setSaving(true);
    const couldnt = "Couldn't remove the account.";
    const failed = `${couldnt} Try again.`;
    try {
      const result = await within15s(removeAccount({ positionId }));
      if (result.ok) {
        toast.success("Position account removed.");
        setConfirming(false);
      } else toast.error(failed);
    } catch (error) {
      toast.error(failedText(error, couldnt));
    } finally {
      setSaving(false);
    }
  }

  return (
    <>
      <Box title="Position account">
        {email ? (
          <li className="flex flex-wrap items-start gap-x-3 gap-y-2 px-4 py-3">
            {/* Beside the address, not the middle of the wrapped line under it. */}
            <Mail
              aria-hidden
              className="mt-0.5 size-4 shrink-0 text-fg-muted"
            />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2">
                <span className={cn(MONO, "min-w-0 break-all")}>{email}</span>
                <CopyButton value={email} what="address" />
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                Shared by everyone holding {positionName}. Its password and
                recovery details change at each hand-over.
              </span>
            </span>
            {/* Under the line on phones and tablets, so the address never wraps beside it. */}
            {editable && (
              <div className="max-lg:basis-full max-lg:pl-7 lg:ml-auto lg:self-center">
                <Button onClick={start}>Change</Button>
              </div>
            )}
          </li>
        ) : (
          <>
            <MutedRow>No chapter Google account for this position.</MutedRow>
            {editable && (
              <li className="px-4 pb-3">
                {domain ? (
                  <Button onClick={start}>Set an account</Button>
                ) : (
                  needsDomain
                )}
              </li>
            )}
          </>
        )}
      </Box>

      <Dialog open={open} onOpenChange={(next) => !saving && setOpen(next)}>
        <DialogContent
          title="Position account"
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              {email && (
                <Button
                  variant="invisible"
                  className="text-danger-fg md:order-first md:mr-auto"
                  disabled={saving}
                  // The confirmation takes the form's place.
                  onClick={() => {
                    setOpen(false);
                    setConfirming(true);
                  }}
                >
                  Remove account
                </Button>
              )}
              {domain && (
                <Button
                  type="submit"
                  form="account-form"
                  variant="primary"
                  busy={saving}
                >
                  {saving ? "Saving…" : "Save"}
                </Button>
              )}
            </>
          }
        >
          {domain ? (
            <form id="account-form" noValidate onSubmit={submit}>
              <Field
                id="account-email"
                label="Chapter Google account"
                hint={`An address in the chapter's Google Workspace (@${domain}).`}
                error={error}
              >
                {(props) => (
                  <input
                    {...props}
                    type="email"
                    inputMode="email"
                    autoComplete="off"
                    spellCheck={false}
                    value={value}
                    maxLength={254}
                    autoFocus
                    onChange={(e) => setValue(e.target.value)}
                    className={fieldClass(error)}
                  />
                )}
              </Field>
            </form>
          ) : (
            needsDomain
          )}
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirming}
        onOpenChange={(next) => !saving && setConfirming(next)}
      >
        <DialogContent
          title="Remove the position account?"
          description={`The ${positionName} stops using ${email} in ${appName}. The Google account itself isn't touched, and you can add it again.`}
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
                {saving ? "Removing…" : "Remove account"}
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}
