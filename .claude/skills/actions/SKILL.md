---
name: actions
description: "How to add an action in HQ: every change to data goes through one server function with a zod input schema, a permission, one transaction and one audit log entry. Use whenever a ticket adds or changes something a member can do."
---

# Adding an action

Every change in HQ is an action (`docs/adr/0011`). An action is the only place a rule lives: pages, Server Actions and route handlers call it and hold no rules of their own, so the phone app's API can call the same action later.

`defineAction` in `server/actions/define.ts` does the checks in this order, then runs your work:

1. Nobody signed in: returns `{ ok: false, error: "not-signed-in" }`.
   - If the action names a `feature` and its switch is off for this member, it returns `{ ok: false, error: "not-found" }`, as if the action didn't exist.
2. Input fails the schema: returns `{ ok: false, error: "invalid-input", fieldErrors }`, keyed by field name, for the form to show. Errors about the input as a whole (it isn't an object, or an object-level `refine` fails) are under the key `""`; show them above the form.
3. The member lacks the permission today (`server/permissions/check.ts`): returns `{ ok: false, error: "forbidden" }`.
4. Otherwise it opens one transaction, runs your work, writes one audit log entry, and returns `{ ok: true, data }`.
5. If your work throws `NotFound` (from `define.ts`), everything is undone and it returns `{ ok: false, error: "not-found" }`.

Refusals are returned and change nothing. If your work throws anything else, the change and the audit entry are both undone and the error is rethrown: that's a bug, and the member sees "Something went wrong".

## Steps

1. **Put it in `server/actions/<area>.ts`**, next to the other actions for that area. Name the export with a verb: `renameGroup`, `closeEvent`, `signUpForEvent`.
2. **Write the input schema with zod**, next to the action. Trim strings and give every string a maximum length. Use `z.uuid()` for ids. Don't accept anything the action doesn't use. The schema is the contract a later API reuses.
3. **Pick one permission** from `server/permissions/list.ts`. If none fits, the list changes first, and its label and heading come from `DESIGN.md` › HQ's list of permissions. Never decide from a position's or group's name. Only something every signed-in member may do (uploading a file, which a later action attaches under its own permission) uses `"any-member"`.
4. **Write `run`** using only `tx`, never `getDb()`, so everything is in the one transaction. Read times with `now()` from `server/clock.ts`. When something the input points at doesn't exist, `throw new NotFound("That group")`: it's an ordinary refusal (a stale form), not a bug. An action that creates something takes an idempotency key in its input (`docs/engineering-principles.md`), so a double-submitted form makes one record. Give it `once: (input) => input` too, with the key as `id` and without anything a plain retry can change, such as a token. Lists of ids are compared without their order, so when the order of one matters, give it to `once` in another shape, such as joined into one string; any other list keeps its order. The result then has `keptFirst` when a second try sent something else, and its form says so with `saidKeptFirst` (`lib/kept-first.ts`) in place of its usual toast. It relies on `audit` returning `null` for a repeat.
5. **Write `audit`**: a short `summary` in words ("Renamed a group"), the `recordType`, and the record's `recordId` and `recordName`. Never put input values, passwords, tokens, emails, phone numbers or other personal details in the summary. The record's name is the only detail kept. Return `null` only when the work changed nothing, such as a retried create that found its record already made.
6. **Put it behind its feature's switch** while the feature is being built: `feature: "calendar-reading"`, a name from the feature switches (for a new feature, add a file `server/features/entries/<name>.ts`, copying another one, with an `order` for where the Feature switches page lists it, and run `pnpm lists`). Its pages live under the paths listed in that file, so the proxy answers 404 while the switch is off; the proxy's matcher already takes every page (a test checks). The pages also call `requireFeature(feature)` from `server/features/page.ts` first and export `instant = false`, for a switch that's on for some people. Remove all of it once the switch is removed.
7. **Name it** `"<area>.<verb>"`, such as `"groups.rename"`. It's stored in the audit log.
8. **Call it** from a page or Server Action with the signed-in member:

   ```ts
   "use server";
   import { renameGroup } from "@/server/actions/groups";
   import { getDb } from "@/server/db";
   import { getRequestActor } from "@/server/request";

   export async function rename(input: unknown) {
     return renameGroup(getDb(), await getRequestActor(), input);
   }
   ```

   `getRequestActor()` and `getRequestAccess()` (`server/request.ts`) read who's signed in once per request, so a page and its feature switch check share one read while the page renders. An action is its own request, so it reads once for itself.

   In the browser, call it through `within15s` or `saved` (`lib/utils.ts`), and pass `{ background: true }` for a request the member didn't make, such as a poll, or `{ read: true }` for one that doesn't save the form, such as the check before "Are you sure?" or an image's upload. That's what opens "You're signed out" when the session has ended and keeps what was typed for after sign-in; the form does nothing itself. Put fields in a `<form>`, and give one that can hold a secret (a private link, a key) `data-never-kept`; passwords and sign-in codes are left out already. A new picker that isn't a plain text field, checkbox or radio group calls `useKeptControl` (`components/signed-out/`). Never call `refresh()` for a `not-signed-in` answer: it leaves the page, and the typing with it.

9. **Test it** with Vitest and PGlite (`createTestDb()` from `tests/support/db.ts`): a refusal for each check, the change and its one audit entry on success, and nothing saved when the work throws. Then run `pnpm who-may`, which adds it to the table of who may do what. An `"any-member"` action, or one whose work refuses some people who have the permission, first needs a line in `tests/who-may/areas/` saying who may do it, with someone it works for and someone it's refused for, the wrong group, event or person included. A test fails and names it until then.

## Example

```ts
export const renameGroup = defineAction({
  name: "groups.rename",
  input: z.object({
    groupId: z.uuid(),
    name: z.string().trim().min(1).max(80),
  }),
  permission: "manage-groups-and-positions",
  run: async ({ tx, input }) => {
    const [group] = await tx
      .update(groups)
      .set({ name: input.name })
      .where(eq(groups.id, input.groupId))
      .returning({ id: groups.id, name: groups.name });
    if (!group) throw new NotFound("That group");
    return group;
  },
  audit: (_input, group) => ({
    summary: "Renamed a group",
    recordType: "group",
    recordId: group.id,
    recordName: group.name,
  }),
});
```

## Never leave nobody who can change permissions

An action that could take "Change permissions" away from someone (removing an admin, a grant, a role or a position holder, an override, changing term dates, removing someone from the chapter, deleting their account, forcing a reset or turning off their sign-in) sets `lastAdminCheck: true`. Its work is then undone with the one last-admin refusal (invalid input under the key `""`) when nobody could change permissions afterwards. If the action locks someone out in a new way, teach `whoCanChangePermissions` in `server/permissions/last-admin.ts` not to count them.

## Only someone who can change permissions changes who else can

An action that writes positions and who holds them, statuses, roles, grants, overrides, the admin role, or whether a member is removed sets `permissionGiversCheck: true`. When the actor can't change permissions, `server/permissions/givers.ts` compares who can, and through what, before and after the work, and a difference undoes it with one refusal (invalid input under the key `""`) that names the cause: a position, a status or a person, and only to someone who may see that name. Its words depend on where they're read, so an action whose refusal shows in Assign positions, the import or a Membership table row sets that place (`RefusalPlace`) in place of `true`. Every screen shows those words (`components/refusal.tsx`), never a general "Try again". `tests/unit/action-writes.test.ts` reads every action's source and fails when one writes those tables without it. What someone may do is read again once it's the action's turn for this check and `lastAdminCheck`. Someone's own change to a term's dates, or to the time zone, goes through `changingTerm`, because the dates and what day it is decide when positions and roles count. An action whose writes there are HQ's own work sets `permissionGiversCheck: false`, with a comment beside it saying whose work it is: the test wants the reason. A new way to get "Change permissions" goes in `permissionGivings`, and its table in that test.

A screen that gives one of these sends its save through `useAddressCheck` (`components/address-check.tsx`), and its Server Action passes the addresses already checked as `askAbout(checked)`, so HQ can ask for an address to be checked first, and again if it changes.

## The system admin's actions

The system admin login is no member, so its changes use `defineSystemAction` (no actor, no permission; the audit log shows "System admin"). Its Server Action checks `systemAdminVisit(...)` is `"ready"` first, as `app/(app)/system/admins/actions.ts` does.

## Emails, calendar changes and jobs

They never happen inside `run` directly: queue them with `tx` through the outbox. See the `side-effects` skill.
