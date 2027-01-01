"use client";

import { useShell } from "@/app/(app)/_shell/nav";
import { TZDate } from "@date-fns/tz";
import { format } from "date-fns";
import { useRouter } from "next/navigation";
import {
  startTransition,
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { startsAfresh, useStartOver } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { ColorField } from "@/components/color-field";
import { MemberPicker } from "@/components/member-picker";
import { Button } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog";
import { Field, FieldError, fieldClass } from "@/components/ui/field";
import { Flash } from "@/components/ui/flash";
import { Select } from "@/components/ui/select";
import { TYPE } from "@/components/ui/type";
import type { AnnouncementAudience } from "@/lib/announcements";
import type { RequirementColor } from "@/lib/requirement-colors";
import { coversEveryone } from "@/lib/counted-words";
import { CHANGED_MEANWHILE } from "@/lib/event-changes";
import { includedWith, typeLine } from "@/lib/included-types";
import { useRefusedField } from "@/components/use-refused-field";
import { focusField } from "@/lib/focus-field";
import { saidKeptFirst } from "@/lib/kept-first";
import { cn, within15s, failedText } from "@/lib/utils";
import { plural } from "../../../groups/parts";
import {
  addCalendar,
  askAudienceChange,
  askDelete,
  changeCalendar,
  removeCalendar,
  subscribe,
} from "./actions";
import type { CalendarFormData } from "./form-data";
import { OPENING } from "./opening-words";

// A chapter calendar's form: its name, color and who can see it. Saving a
// change that takes it away from people asks first, and deleting it asks
// where its events go. A subscribed calendar is added and changed with the
// same form; it has no delete and nothing changes in Google.

type Kind = AnnouncementAudience["kind"];
type Errors = Partial<Record<"name" | "audience" | "moveTo", string>>;
type Person = { memberId: string; name: string };
type Change = {
  lose: Person[];
  signedUp: Person[];
  google: "private" | "public" | null;
  /** Once it's public: events only some people see in HQ, and ones that stay hidden. */
  onlySomeInHq: number;
  stayHidden: number;
  /** Stands for the events on it, so one added meanwhile is noticed. */
  events: string;
};
type Deleting = {
  eventCount: number;
  next: { id: string; title: string; startsAt: Date }[];
  everyEventHasRequirement: boolean;
};

/** The same people, in whatever order they were picked. */
function sameAudience(a: AnnouncementAudience, b: AnnouncementAudience) {
  const words = (audience: AnnouncementAudience) =>
    JSON.stringify(
      Object.entries(audience)
        .map(([key, v]) => [key, Array.isArray(v) ? [...v].sort() : v])
        .sort(([x], [y]) => String(x).localeCompare(String(y))),
    );
  return words(a) === words(b);
}

type Saved = {
  name: string;
  color: RequirementColor;
  audience: AnnouncementAudience;
};
const sameCalendar = (a: Saved, b: Saved | null) =>
  b !== null &&
  a.name === b.name &&
  a.color === b.color &&
  sameAudience(a.audience, b.audience);

/** Everything picked under "Something else…", of any kind. */
const everyoneIn = (a: Extract<AnnouncementAudience, { kind: "custom" }>) => [
  ...a.accountTypeIds,
  ...a.groupIds,
  ...a.positionIds,
  ...a.memberIds,
];

const LIST = "/settings/chapter/calendars";
const SHOWN = 10;

const WHO: { value: Kind; label: string }[] = [
  { value: "everyone", label: "Everyone in the chapter" },
  { value: "executive-board", label: "Executive board" },
  { value: "account-types", label: "Some account types" },
  { value: "custom", label: "Something else…" },
];

export const CalendarForm = startsAfresh(OpenCalendarForm);

function OpenCalendarForm({
  calendar,
  data,
  others,
  timeZone,
  editors,
  subscribed,
  footer,
}: {
  calendar: {
    id: string;
    name: string;
    color: RequirementColor;
    audience: AnnouncementAudience;
    /** It's for everyone, and Google is still opening it. */
    openingSoon?: boolean;
  } | null;
  data: CalendarFormData;
  /** The other chapter calendars its events can move to. */
  others: { id: string; name: string }[];
  timeZone: string;
  /** Who can edit it, under the buttons and above Delete calendar. */
  editors?: ReactNode;
  /** For a subscribed calendar: its name in Google, and what was found when adding it. */
  subscribed?: {
    googleName: string;
    add?: { googleId: string; public: boolean };
  };
  /** Last on the page, inside the room kept for the phone's bottom bar. */
  footer?: ReactNode;
}) {
  const { appName } = useShell();
  const router = useRouter();
  const startOver = useStartOver();
  const [id] = useState(() => calendar?.id ?? crypto.randomUUID());
  const [name, setName] = useState(
    calendar?.name ?? subscribed?.googleName ?? "",
  );
  const [color, setColor] = useState<RequirementColor>(
    calendar?.color ?? data.nextColor,
  );
  const start = calendar?.audience;
  const [kind, setKind] = useState<Kind>(start?.kind ?? "everyone");
  const [typeIds, setTypeIds] = useState<string[]>(
    start?.kind === "account-types"
      ? start.accountTypeIds
      : data.activesId
        ? [data.activesId]
        : [],
  );
  const [chosen, setChosen] = useState<string[]>(
    start?.kind === "custom" ? everyoneIn(start) : [],
  );
  // What the form last had saved. Only what differs from it is sent, so a page
  // that's out of date can't undo someone else's change to the rest.
  const [base, setBase] = useState(calendar);
  /** The calendar as the page last had it from HQ. */
  const [latest, setLatest] = useState(calendar);
  const [errors, setErrors] = useState<Errors>({});
  const focusRefused = useRefusedField();
  const [saving, setSaving] = useState(false);
  const [change, setChange] = useState<Change | null>(null);
  const [allLosing, setAllLosing] = useState(false);
  /** What the confirmation said wasn't true anymore, so it says it again. */
  const [askedAgain, setAskedAgain] = useState(false);
  const changedNotice = useRef<HTMLSpanElement>(null);
  // Each new answer moves focus to the message, once it's on the page.
  useEffect(() => {
    if (change && askedAgain) changedNotice.current?.focus();
  }, [change, askedAgain]);
  const [deleting, setDeleting] = useState<Deleting | null>(null);
  /** The delete dialog's details are loading. */
  const [asking, setAsking] = useState(false);
  const [moveTo, setMoveTo] = useState("");
  const [removing, setRemoving] = useState(false);

  const create = calendar === null;
  const title = name.trim() || calendar?.name || "this calendar";

  function audience(): AnnouncementAudience {
    if (kind === "account-types") return { kind, accountTypeIds: typeIds };
    if (kind === "custom") {
      const of = (k: string) =>
        chosen.filter(
          (c) =>
            (data.pickable.find((p) => p.id === c)?.kind ?? "member") === k,
        );
      return {
        kind,
        accountTypeIds: of("account-type"),
        groupIds: of("group"),
        positionIds: of("position"),
        memberIds: of("member"),
      };
    }
    return { kind };
  }

  // A save brings back the calendar as it now is. What nobody touched here
  // shows someone else's change; what's being typed stays.
  if (calendar && base && !sameCalendar(calendar, latest)) {
    setLatest(calendar);
    setBase(calendar);
    if (name.trim() === base.name) setName(calendar.name);
    if (color === base.color) setColor(calendar.color);
    if (sameAudience(audience(), base.audience)) {
      const now = calendar.audience;
      setKind(now.kind);
      if (now.kind === "account-types") setTypeIds(now.accountTypeIds);
      if (now.kind === "custom") setChosen(everyoneIn(now));
    }
  }

  const covers = (ids: string[]) => {
    const kinds = new Map(data.pickable.map((p) => [p.id, p.kind]));
    const people = new Set<string>();
    for (const c of ids) {
      if ((kinds.get(c) ?? "member") === "member") people.add(c);
      else for (const m of data.reach[c] ?? []) people.add(m);
    }
    return people.size;
  };

  // Ticking a type includes, and locks, every type that builds on it.
  const types = data.accountTypes;
  const pluralOf = new Map(types.map((t) => [t.id, t.plural]));
  const tickedWithBuilders = typeIds.some((t) =>
    types.some((o) => o.chain.includes(t)),
  );

  const leaving = useAskBeforeLeaving({
    typed: [name.trim(), color, kind, [...typeIds].sort(), [...chosen].sort()],
    // Against what was last saved, so someone else's change isn't one of ours.
    ...(base && {
      changed:
        name.trim() !== base.name ||
        color !== base.color ||
        !sameAudience(audience(), base.audience),
    }),
    showsSaved: !create,
    saving,
  });

  function check(): Errors {
    const found: Errors = {};
    const trimmed = name.trim();
    if (!trimmed) found.name = "Give the calendar a name.";
    else if (trimmed.length > 40) {
      found.name = "Keep the name to 40 characters or fewer.";
    }
    if (kind === "account-types" && !typeIds.length) {
      found.audience = "Choose at least one account type.";
    }
    if (kind === "custom" && !chosen.length) {
      found.audience = "Choose who can see it.";
    }
    return found;
  }

  async function save(asked: Change | null = null) {
    setSaving(true);
    try {
      const fields = { name: name.trim(), color, audience: audience() };
      const changes = {
        ...(fields.name !== base?.name && { name: fields.name }),
        ...(color !== base?.color && { color }),
        ...(!(base && sameAudience(fields.audience, base.audience)) && {
          audience: fields.audience,
        }),
      };
      const result = await within15s(
        base
          ? changeCalendar({
              calendarId: id,
              ...changes,
              ...(asked && {
                asked: {
                  ...asked,
                  lose: asked.lose.map((p) => p.memberId),
                  signedUp: asked.signedUp.map((p) => p.memberId),
                },
              }),
            })
          : subscribed?.add
            ? subscribe({
                id,
                ...fields,
                ...subscribed.add,
                googleName: subscribed.googleName,
              })
            : addCalendar({ id, ...fields }),
      );
      if (result.ok) {
        leaving.saved();
        if (create) {
          if (
            !saidKeptFirst(result, {
              label: "Edit",
              onClick: () =>
                router.push(`${LIST}/${subscribed ? "subscribed/" : ""}${id}`),
            })
          ) {
            toast.success(
              subscribed
                ? "Calendar added. Its events are on Events now."
                : "Calendar created. Organisers can put events on it now.",
            );
          }
          startTransition(() => {
            startOver();
            router.push(LIST);
          });
        } else {
          setBase((b) => b && { ...b, ...changes });
          toast.success("Saved.");
        }
      } else if (result.error === "invalid-input" && result.fieldErrors.asked) {
        return void (await ask(true));
      } else if (result.error === "invalid-input") {
        const f = result.fieldErrors;
        setErrors({ name: f.name?.[0], audience: f.audience?.[0] });
        if (f.name) focusRefused("calendar-name");
        else if (f.audience) focusRefused("calendar-who");
      } else {
        throw new Error(result.error);
      }
      setChange(null);
    } catch (error) {
      setChange(null);
      toast.error(failedText(error, "Couldn't save the calendar."));
    } finally {
      setSaving(false);
    }
  }

  /**
   * Asks about a change to who can see it, or saves it when there's nothing to
   * ask. `again` when HQ changed since they were asked.
   */
  async function ask(again = false) {
    setSaving(true);
    try {
      const said = await within15s(
        askAudienceChange({ calendarId: id, audience: audience() }),
        { read: true },
      );
      if (!said.ok) {
        if (said.error !== "invalid-input") throw new Error(said.error);
        setChange(null);
        setErrors({ audience: said.fieldErrors.audience?.[0] });
        focusRefused("calendar-who");
        return;
      }
      // Nobody loses it and Google stays as it is: nothing to ask.
      if (!said.data.lose.length && !said.data.google) {
        return void (await save(said.data));
      }
      setAllLosing(false);
      setAskedAgain(again);
      setChange(said.data);
    } catch (error) {
      setChange(null);
      toast.error(failedText(error, "Couldn't save the calendar."));
    } finally {
      setSaving(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    const found = check();
    setErrors(found);
    if (found.name) {
      focusField("calendar-name");
      return;
    }
    if (found.audience) return focusField("calendar-who");
    // Only a change to who can see it is asked about.
    if (!base || sameAudience(audience(), base.audience)) await save();
    else await ask();
  }

  async function openDelete() {
    // A second answer would open the dialog again after it was closed.
    if (asking) return;
    setAsking(true);
    try {
      const said = await within15s(askDelete({ id }), { read: true });
      if (!said.ok) throw new Error(said.error);
      setMoveTo(said.data.everyEventHasRequirement ? "main" : "");
      setErrors((e) => ({ ...e, moveTo: undefined }));
      setDeleting(said.data);
    } catch (error) {
      toast.error(
        failedText(
          error,
          "Couldn't check what deleting this calendar changes.",
        ),
      );
    }
    setAsking(false);
  }

  async function remove() {
    if (!deleting || removing) return;
    if (deleting.eventCount && !moveTo) {
      setErrors((e) => ({ ...e, moveTo: "Choose where its events go." }));
      return;
    }
    setRemoving(true);
    try {
      const target = moveTo && moveTo !== "main" ? moveTo : null;
      const result = await within15s(removeCalendar({ id, moveTo: target }));
      if (result.ok) {
        const where = others.find((o) => o.id === target)?.name;
        toast.success(
          !deleting.eventCount
            ? "Calendar deleted."
            : where
              ? `Calendar deleted. Its events moved to ${where}.`
              : "Calendar deleted. Its events moved to their requirements' calendars.",
        );
        router.push(LIST);
      } else if (result.error === "invalid-input") {
        setErrors((e) => ({ ...e, moveTo: result.fieldErrors.moveTo?.[0] }));
      } else {
        throw new Error(result.error);
      }
    } catch (error) {
      toast.error(failedText(error, "Couldn't delete the calendar."));
    } finally {
      setRemoving(false);
    }
  }

  const whoBelow =
    kind === "everyone"
      ? `Every member can see it and its events. ${coversEveryone(data.everyoneCount)}`
      : kind === "executive-board"
        ? `This term's executive board. Covers ${plural(data.boardCount, "member")}.`
        : kind === "account-types"
          ? "Choose which account types. Types that build on them are included."
          : "Any mix of groups, positions, account types and single members.";

  const day = (d: Date) => format(new TZDate(d, timeZone), "EEE, MMM d");
  const losing = change?.lose ?? [];
  const whoLoses = losing.length
    ? `${plural(losing.length, "member")} can't see it anymore, and its events leave their calendar.${
        change?.signedUp.length
          ? ` ${change.signedUp.length} of them ${change.signedUp.length === 1 ? "is" : "are"} signed up for upcoming events on it: they keep their spot and still see those events.`
          : ""
      }`
    : undefined;

  return (
    <form onSubmit={submit} noValidate className="pb-17.25 lg:pb-0">
      {leaving.question}
      {!subscribed && (
        <h3 className="mb-4 text-base leading-6 font-semibold">
          {calendar ? calendar.name : "New calendar"}
        </h3>
      )}
      <div className="flex flex-col gap-6">
        <Field
          id="calendar-name"
          label={subscribed ? `Name in ${appName}` : "Name"}
          below={
            subscribed &&
            `Only changes the name in ${appName}. In Google it stays ${subscribed.googleName}.`
          }
          error={errors.name}
        >
          {(props) => (
            <input
              {...props}
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setErrors((x) => ({ ...x, name: undefined }));
              }}
              placeholder="Exec board"
              autoComplete="off"
              className={fieldClass(errors.name)}
            />
          )}
        </Field>

        <ColorField
          value={color}
          onChange={setColor}
          hint="Its events and its dot on the calendar use this color."
        />

        <div>
          <Field
            id="calendar-who"
            label="Visibility"
            below={whoBelow}
            error={
              kind === "everyone" || kind === "executive-board"
                ? errors.audience
                : undefined
            }
          >
            {(props) => (
              <Select
                {...props}
                // For the choices below it, the error is under those.
                aria-describedby={
                  errors.audience
                    ? "calendar-who-error"
                    : props["aria-describedby"]
                }
                value={kind}
                onChange={(v) => {
                  setKind(v as Kind);
                  setErrors((x) => ({ ...x, audience: undefined }));
                }}
                options={WHO}
                className="md:w-80"
              />
            )}
          </Field>
          <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
            People with Manage calendars always see every calendar.
          </p>
          {kind === "everyone" && calendar?.openingSoon && (
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>{OPENING}</p>
          )}
          {kind !== "everyone" && (
            <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
              {subscribed || !data.inGoogle
                ? `Only these people see it in ${appName}.`
                : `Only these people see it in ${appName}, and it's private in Google.`}
            </p>
          )}
          {kind === "account-types" && (
            <div className="mt-3">
              <div className="flex flex-col gap-3 max-lg:gap-0">
                {types.map((t) => {
                  const locked = includedWith(types, typeIds, t).length > 0;
                  return (
                    <CheckboxRow
                      key={t.id}
                      checked={locked || typeIds.includes(t.id)}
                      disabled={locked}
                      onCheckedChange={(on) => {
                        setTypeIds((ids) =>
                          on ? [...ids, t.id] : ids.filter((i) => i !== t.id),
                        );
                        setErrors((x) => ({ ...x, audience: undefined }));
                      }}
                      detail={typeLine(types, typeIds, t)}
                    >
                      {pluralOf.get(t.id)}
                    </CheckboxRow>
                  );
                })}
              </div>
              {errors.audience ? (
                <FieldError id="calendar-who-error">
                  {errors.audience}
                </FieldError>
              ) : (
                typeIds.length > 0 && (
                  <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                    Covers {plural(covers(typeIds), "member")}
                    {tickedWithBuilders &&
                      ". To leave a type out, choose groups or members under Something else…"}
                  </p>
                )
              )}
            </div>
          )}
          {kind === "custom" && (
            <div className="mt-3">
              <MemberPicker
                members={data.pickable}
                chosen={chosen}
                onChange={(ids) => {
                  setChosen(ids);
                  setErrors((x) => ({ ...x, audience: undefined }));
                }}
                label="Visibility"
                title="Visibility"
                placeholder="Search account types, groups, positions and members"
                chosenDetail
              />
              {errors.audience ? (
                <FieldError id="calendar-who-error">
                  {errors.audience}
                </FieldError>
              ) : (
                chosen.length > 0 && (
                  <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                    Covers {plural(covers(chosen), "member")}
                  </p>
                )
              )}
            </div>
          )}
        </div>
      </div>

      <div className="mt-6 hidden gap-2 lg:flex">{buttons(false)}</div>
      <div
        data-bottom-bar
        className="fixed inset-x-0 bottom-[calc(3rem+env(safe-area-inset-bottom))] z-20 flex min-h-17.25 flex-wrap items-center gap-2 border-t border-border-default bg-canvas px-4 py-3 min-[30rem]:bottom-[calc(3.5rem+env(safe-area-inset-bottom))] md:bottom-0 md:left-24 md:px-6 lg:hidden"
      >
        {buttons(true)}
      </div>

      {editors}

      {!create && !subscribed && (
        <div className="mt-8">
          <Button
            variant="danger-outline"
            busy={asking}
            onClick={() => void openDelete()}
          >
            Delete calendar…
          </Button>
        </div>
      )}

      {footer}

      <Dialog
        open={change !== null}
        onOpenChange={() => !saving && setChange(null)}
      >
        <DialogContent
          title={`Change who can see ${title}?`}
          description={askedAgain ? undefined : whoLoses}
          footer={
            <>
              <DialogClose asChild>
                <Button disabled={saving}>Cancel</Button>
              </DialogClose>
              <Button
                variant="primary"
                busy={saving}
                onClick={() => void save(change)}
              >
                Save changes
              </Button>
            </>
          }
        >
          {askedAgain && (
            <>
              <Flash variant="danger" className="mb-4">
                <span
                  ref={changedNotice}
                  tabIndex={-1}
                  className="block font-semibold"
                >
                  {CHANGED_MEANWHILE}
                </span>
                <span className="block">
                  What&apos;s below is the latest. Save again if it still looks
                  right.
                </span>
              </Flash>
              {whoLoses && <p className="mb-3">{whoLoses}</p>}
            </>
          )}
          {losing.length > 0 && (
            <ul className="overflow-hidden rounded-md border border-border-default">
              {(allLosing ? losing : losing.slice(0, SHOWN)).map((p) => (
                <li
                  key={p.memberId}
                  className="border-border-muted px-4 py-2 not-first:border-t"
                >
                  {p.name}
                </li>
              ))}
              {!allLosing && losing.length > SHOWN && (
                <li className="border-t border-border-muted px-4 py-2">
                  <button
                    type="button"
                    className="text-link"
                    aria-label={`Show more members, ${SHOWN} of ${losing.length} shown`}
                    onClick={() => setAllLosing(true)}
                  >
                    Show more
                  </button>
                </li>
              )}
            </ul>
          )}
          {change?.google && (
            <p className="mt-3">
              {change.google === "private"
                ? "It becomes private in Google, so its public link and its events' public links stop working."
                : [
                    "People outside the chapter can then see its events on Google too, past ones included: each one's title, time, place and description.",
                    change.onlySomeInHq > 0 &&
                      `That includes ${plural(change.onlySomeInHq, "event")} only some people can see in ${appName}.`,
                    change.stayHidden > 0 &&
                      `${plural(change.stayHidden, "event")} that came from another calendar only some people can see ${change.stayHidden === 1 ? "stays" : "stay"} hidden from them.`,
                  ]
                    .filter(Boolean)
                    .join(" ")}
            </p>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={deleting !== null} onOpenChange={() => setDeleting(null)}>
        <DialogContent
          title={`Delete ${calendar?.name}?`}
          description={
            deleting?.eventCount
              ? `Its ${plural(deleting.eventCount, "event")} ${deleting.eventCount === 1 ? "moves" : "move"} to another calendar. Nothing is deleted, and nobody is notified.`
              : "It has no events."
          }
          footerWeight="equal"
          footer={
            <>
              <DialogClose asChild>
                <Button>Cancel</Button>
              </DialogClose>
              <Button variant="danger" busy={removing} onClick={remove}>
                {removing ? "Deleting…" : "Delete calendar"}
              </Button>
            </>
          }
        >
          {deleting && deleting.eventCount > 0 && (
            <div className="flex flex-col gap-3">
              {deleting.next.length > 0 && (
                <ul className="overflow-hidden rounded-md border border-border-default">
                  {deleting.next.map((e) => (
                    <li
                      key={e.id}
                      className="border-border-muted px-4 py-2 not-first:border-t"
                    >
                      {e.title} · {day(e.startsAt)}
                    </li>
                  ))}
                  {deleting.eventCount > deleting.next.length && (
                    <li className="border-t border-border-muted px-4 py-2 text-fg-muted">
                      and {deleting.eventCount - deleting.next.length} more
                    </li>
                  )}
                </ul>
              )}
              <Field
                id="calendar-move-to"
                label="Move its events to"
                error={errors.moveTo}
              >
                {(props) => (
                  <Select
                    {...props}
                    value={moveTo}
                    onChange={(v) => {
                      setMoveTo(v);
                      setErrors((x) => ({ ...x, moveTo: undefined }));
                    }}
                    options={[
                      ...(deleting.everyEventHasRequirement
                        ? [
                            {
                              value: "main",
                              label: "Their main requirement's calendar",
                            },
                          ]
                        : []),
                      ...others.map((o) => ({ value: o.id, label: o.name })),
                    ]}
                  />
                )}
              </Field>
              {calendar?.audience.kind !== "everyone" && (
                <p className={cn("text-fg-muted", TYPE.small)}>
                  The same people can see each event in {appName}, and people
                  outside the chapter still can&apos;t see any of them.
                </p>
              )}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </form>
  );

  function buttons(bar: boolean) {
    return (
      <>
        <Button
          type="submit"
          variant="primary"
          size={bar ? "bar" : "control"}
          busy={saving}
          className={bar ? "flex-1 md:flex-none" : undefined}
        >
          {create
            ? subscribed
              ? saving
                ? "Adding…"
                : "Add calendar"
              : saving
                ? "Creating…"
                : "Create calendar"
            : saving
              ? "Saving…"
              : "Save changes"}
        </Button>
        <Button
          variant={bar ? "invisible" : "default"}
          size={bar ? "bar" : "control"}
          onClick={() => leaving.go(LIST)}
          disabled={saving}
        >
          Cancel
        </Button>
      </>
    );
  }
}
