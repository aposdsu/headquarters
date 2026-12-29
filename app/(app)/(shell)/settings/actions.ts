"use server";

import { refresh, updateTag } from "next/cache";
import {
  lockLastAdminCheck,
  type Action,
  type ActionOptions,
  type ActionResult,
} from "@/server/actions/define";
import {
  changeChapterSettings,
  describeTimeZoneChange,
  setChapterLogo,
  setReplyAddress,
} from "@/server/actions/chapter-settings";
import { saveCheckInSettings } from "@/server/actions/check-in";
import { saveWaitlistSettings } from "@/server/actions/waitlist";
import { confirmUpload, requestUpload } from "@/server/actions/files";
import {
  createAccountType,
  deleteAccountType,
  editAccountType,
  moveAccountType,
  readBuildsOnChange,
} from "@/server/actions/account-types";
import { setGraduationOrder } from "@/server/actions/graduation";
import {
  addMenuLink,
  editMenuLink,
  moveMenuLink,
  moveMenuPage,
  removeMenuLink,
  setMenuPageShown,
} from "@/server/actions/menu";
import {
  changeTermDates,
  createTerm,
  deleteTerm,
  readDatesRefusal,
  updateTerm,
} from "@/server/actions/terms";
import { reviewStart } from "@/server/actions/term-start";
import {
  addProfileField,
  deleteProfileField,
  editProfileField,
  moveProfileField,
} from "@/server/actions/profile-fields";
import { setVenmoAccount } from "@/server/actions/store";
import { getChapterSettings } from "@/server/chapter-settings";
import { chapterToday } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { askAbout, type CheckedAddress } from "@/server/members/address-check";
import { getTerm, listTerms } from "@/server/terms";
import { isOn } from "@/server/features/check";
import { transactionThenDeliver } from "@/server/jobs/outbox";
import { loadAccess } from "@/server/permissions/check";
import { getRequestActor } from "@/server/request";

// The Settings screens' Server Actions: each calls its action for whoever is
// signed in (the actions hold every rule), then refreshes the page, so the
// menu and the app bar change at once.

async function run<T>(
  action: Action<T>,
  input: unknown,
  options?: ActionOptions,
) {
  const result = await action(getDb(), await getRequestActor(), input, options);
  if (result.ok) refresh();
  return result;
}

/** A step's refusal, thrown to undo the whole save and then returned. */
class Refused extends Error {
  readonly result: ActionResult<unknown>;
  constructor(result: ActionResult<unknown>) {
    super("Refused.");
    this.result = result;
  }
}

/** Runs one step of a save, throwing its refusal to undo the whole save. */
async function step<T>(result: Promise<ActionResult<T>>) {
  const r = await result;
  if (!r.ok) throw new Refused(r);
  return r;
}

/**
 * Saves General: the chapter's settings fields, the address for replies, then
 * the logo when it changed (`logoFileId` is a new upload, or null to remove the logo). One
 * transaction, so a refused logo leaves nothing saved, its upload included.
 */
export async function saveGeneral(input: unknown) {
  const { logoFileId, contactEmail, ...fields } = (input ?? {}) as Record<
    string,
    unknown
  >;
  const db = getDb();
  const actor = await getRequestActor();
  // changeChapterSettings isn't behind chapter-setup (setup and other
  // features use it), so this screen's save checks the switch itself.
  if (
    actor &&
    !(await isOn(db, "chapter-setup", await loadAccess(db, actor.memberId)))
  ) {
    return { ok: false, error: "not-found" } as const;
  }
  let saved: ActionResult<unknown>;
  try {
    saved = await transactionThenDeliver(db, async (tx) => {
      const changed = await step(changeChapterSettings(tx, actor, fields));
      if (contactEmail !== undefined) {
        await step(setReplyAddress(tx, actor, { contactEmail }));
      }
      // Confirmed only now, so an upload that's never saved is swept a day later.
      if (typeof logoFileId === "string") {
        const upload = await confirmUpload(tx, actor, { fileId: logoFileId });
        // It never reached storage, or was swept since. Anything else that's
        // gone is this page, so the logo has to say it's the logo.
        if (!upload.ok && upload.error === "not-found") {
          throw new Refused({
            ok: false,
            error: "invalid-input",
            fieldErrors: {
              fileId: ["The logo didn't upload correctly. Upload it again."],
            },
          });
        }
        await step(Promise.resolve(upload));
      }
      if (logoFileId !== undefined) {
        await step(setChapterLogo(tx, actor, { fileId: logoFileId }));
      }
      return changed;
    });
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
  // Expire the cached manifest and icons (APP_LOOK_TAG in server/app-icons.tsx).
  updateTag("app-look");
  refresh();
  return saved;
}

/** What a new time zone would do, before General asks about it. */
export const readTimeZoneChange = async (input: unknown) =>
  describeTimeZoneChange(getDb(), await getRequestActor(), input);

export const startLogoUpload = async (input: unknown) =>
  requestUpload(getDb(), await getRequestActor(), input);

export const setPageShown = async (input: unknown) =>
  run(setMenuPageShown, input);
export const movePage = async (input: unknown) => run(moveMenuPage, input);
export const addLink = async (input: unknown) => run(addMenuLink, input);
export const editLink = async (input: unknown) => run(editMenuLink, input);
export const moveLink = async (input: unknown) => run(moveMenuLink, input);
export const removeLink = async (input: unknown) => run(removeMenuLink, input);

/**
 * A refused term save that the form asks about, with the terms and the day as
 * they are now: the page can have been open since before midnight.
 */
type TermSave<T> = ActionResult<T> & {
  now?: { terms: Awaited<ReturnType<typeof listTerms>>; today: string };
};

/**
 * Saves the term form. A new term is created; an existing one has its name
 * and current mark saved (change chapter settings) and its dates (change
 * term dates), each only when it changed, so someone with one permission
 * can save what they may. One transaction: a refusal saves nothing.
 */
export async function saveTerm(input: unknown) {
  const fields = (input ?? {}) as Record<string, unknown>;
  const { termId, ...rest } = fields;
  const actor = await getRequestActor();
  const db = getDb();
  // Someone else can have made a term current since the page opened, or saving
  // starts this one now.
  const withNow = async <T>(result: ActionResult<T>): Promise<TermSave<T>> => {
    if (result.ok || result.error !== "invalid-input") return result;
    const { replaces, starts } = result.fieldErrors;
    if (!replaces && !starts) return result;
    const { timeZone } = await getChapterSettings(db);
    const today = chapterToday(timeZone);
    return { ...result, now: { terms: await listTerms(db), today } };
  };
  if (termId === undefined) {
    return withNow(await createTerm(db, actor, rest));
  }
  if (typeof termId !== "string") {
    return { ok: false, error: "not-found" } as const;
  }
  let saved: ActionResult<unknown>;
  try {
    saved = await transactionThenDeliver(db, async (tx) => {
      const step = async <T>(result: Promise<ActionResult<T>>) => {
        const r = await result;
        if (!r.ok) throw new Refused(r);
        return r;
      };
      // Before the term's row, which saving the name locks: the change of
      // dates takes them in this order, and two saves at once would otherwise
      // each hold what the other waits for.
      await lockLastAdminCheck(tx);
      // Read now it's held, so what they didn't change is what's saved.
      const before = await getTerm(tx, termId);
      if (!before) throw new Refused({ ok: false, error: "not-found" });
      const { name = before.name } = rest;
      const {
        startsOn = before.startsOn,
        endsOn = before.endsOn,
        requirementsStartOn = before.requirementsStartOn,
      } = rest;
      let last: ActionResult<unknown> = { ok: true, data: null };
      if (
        name !== before.name ||
        (rest.isCurrent !== undefined && rest.isCurrent !== before.isCurrent)
      ) {
        last = await step(
          updateTerm(tx, actor, {
            termId,
            name,
            isCurrent: rest.isCurrent,
            replaces: rest.replaces,
            starts: rest.starts,
          }),
        );
      }
      if (
        startsOn !== before.startsOn ||
        endsOn !== before.endsOn ||
        requirementsStartOn !== before.requirementsStartOn
      ) {
        last = await step(
          changeTermDates(tx, actor, {
            termId,
            startsOn,
            endsOn,
            requirementsStartOn,
            confirmed: rest.confirmed,
            starts: rest.starts,
          }),
        );
      }
      return last;
    });
  } catch (error) {
    if (error instanceof Refused) return withNow(error.result);
    throw error;
  }
  return saved;
}

/** Why the dates would be refused, before the form asks anything about them. */
export async function readTermRefusal(input: {
  termId: string;
  /** Left out when they didn't change it. */
  startsOn?: string;
  endsOn?: string;
}) {
  const [db, actor] = [getDb(), await getRequestActor()];
  const now = await getTerm(db, input.termId);
  if (!now) return { ok: false, error: "not-found" } as const;
  const { startsOn = now.startsOn, endsOn = now.endsOn } = input;
  return readDatesRefusal(db, actor, { ...input, startsOn, endsOn });
}

export async function removeTerm(input: unknown) {
  return deleteTerm(getDb(), await getRequestActor(), input);
}

/** Saves which of last term's things carry over to a term. */
export const saveReview = async (input: unknown) => run(reviewStart, input);

export const addAccountType = async (input: unknown) =>
  run(createAccountType, input);
/** Comes back with the addresses to check, if any, until they're `checked`. */
export const changeAccountType = async (
  input: unknown,
  checked: CheckedAddress[] = [],
) => run(editAccountType, input, askAbout(checked));
/** What the form's confirmation lists. Nothing is saved, so nothing refreshes. */
export const previewBuildsOn = async (input: unknown) =>
  readBuildsOnChange(getDb(), await getRequestActor(), input);
export const moveType = async (input: unknown) => run(moveAccountType, input);
export const saveGraduationOrder = async (input: unknown) =>
  run(setGraduationOrder, input);
export const removeAccountType = async (input: unknown) =>
  run(deleteAccountType, input);

export const addField = async (input: unknown) => run(addProfileField, input);
export const editField = async (input: unknown) => run(editProfileField, input);
export const moveField = async (input: unknown) => run(moveProfileField, input);
export const removeField = async (input: unknown) =>
  run(deleteProfileField, input);

/** Saves the chapter's check-in settings. */
export async function saveCheckIn(input: unknown) {
  return saveCheckInSettings(getDb(), await getRequestActor(), input);
}

/**
 * Saves Chapter settings › Events: the waiting list's settings when the page
 * sends them (only while its switch is on), then the chapter's rules for
 * editing, cancelling and closing events: who gets the Close task and whether
 * closing needs a second approval. One transaction, so a refused hold saves
 * nothing. changeChapterSettings isn't behind the events switch, so this
 * screen's save checks it itself, and passes on only this screen's settings.
 */
export async function saveEvents(input: unknown) {
  const {
    waitlist,
    chairsCanEditEvents,
    cancelAfterStart,
    closeNeedsApproval,
    chairCredit,
    closeTaskTo,
  } = (input ?? {}) as Record<string, unknown>;
  // Only what the page changed, so what someone else changed since stays.
  const rules = Object.fromEntries(
    Object.entries({
      chairsCanEditEvents,
      cancelAfterStart,
      closeNeedsApproval,
      chairCredit,
      closeTaskTo,
    }).filter(([, value]) => value !== undefined),
  );
  const db = getDb();
  const actor = await getRequestActor();
  if (
    actor &&
    !(await isOn(db, "events", await loadAccess(db, actor.memberId)))
  ) {
    return { ok: false, error: "not-found" } as const;
  }
  let saved: ActionResult<unknown>;
  try {
    saved = await transactionThenDeliver(db, async (tx) => {
      if (waitlist !== undefined) {
        await step(saveWaitlistSettings(tx, actor, waitlist));
      }
      if (Object.keys(rules).length === 0) {
        return { ok: true, data: null } as const;
      }
      return step(changeChapterSettings(tx, actor, rules));
    });
  } catch (error) {
    if (error instanceof Refused) return error.result;
    throw error;
  }
  refresh();
  return saved;
}

export const saveVenmo = async (input: unknown) => run(setVenmoAccount, input);
