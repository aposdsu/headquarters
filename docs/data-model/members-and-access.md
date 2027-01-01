# HQ's data model: Members and access

Part of [HQ's data model](../data-model.md).

## 1. Members and access

People, sign-in, terms, the chapter's structure and who may do what.

```mermaid
erDiagram
    members |o--o| user : "signs in as"
    user ||--o{ session : has
    user ||--o{ account : "signs in with"
    user ||--o| two_factor : has
    members ||--o{ member_account_types : "is, per term"
    account_types ||--o{ member_account_types : ""
    terms ||--o{ member_account_types : ""
    members ||--o{ member_account_type_changes : ""
    account_types |o--o{ account_types : "builds on"
    groups ||--o{ positions : holds
    positions ||--o{ position_holders : ""
    positions ||--o{ group_leaders : "leads"
    positions ||--o{ position_terms : "was"
    terms ||--o{ position_terms : ""
    groups ||--o{ position_terms : ""
    positions ||--o| position_undos : ""
    members ||--o{ position_undos : ""
    groups ||--o{ group_leaders : ""
    members ||--o{ position_holders : ""
    terms ||--o{ position_holders : ""
    positions ||--o{ ended_position_holdings : ""
    members ||--o{ ended_position_holdings : ""
    terms ||--o{ ended_position_holdings : ""
    members ||--o| pnm_class_corrections : ""
    terms |o--o{ pnm_class_corrections : ""
    roles ||--o{ role_permissions : ""
    roles ||--o{ grants : ""
    terms ||--o{ grants : ""
    grants }o--o| groups : "to"
    grants }o--o| positions : "to"
    grants }o--o| account_types : "to"
    grants }o--o| members : "to"
    positions ||--o{ position_overrides : ""
    members ||--o| admins : ""
    members ||--o| invitations : ""
    profile_fields ||--o{ profile_answers : ""
    members ||--o{ profile_answers : ""
    members ||--o{ member_notes : ""
    members ||--o| officer_table_views : ""
    members ||--o{ family_links : "big of"
    members ||--o{ family_links : "little of"
    families ||--o{ line_families : ""
    members ||--o| line_families : "starts line"
```

### Tables

**`members`**: a person on the chapter's records, signed in or not. Owner: `server/actions/members.ts`. Key columns: names (`first_name`, `last_name`, `middle_name`, `preferred_first_name`; read through `server/members/name.ts`), `pronouns`, `email` (unique, case-insensitive; null until an admin or exec member adds one, and a member with none can't sign in), `email_bounced_at`, `email_working_since` (when an officer last said a bounced address works; a notice about an email sent before then doesn't mark it again), `email_corrected_by_member_id` (who last corrected the address before there was an account, when they can't change permissions), `phone`, `birthday_month`/`birthday_day`, `imported_pnm_class`, `onboarding_step` (1 to 3, or null), `account_id` (unique), `progress_sort`. Relations: one optional account; nearly every other table points here. Delete: never deleted. `removed_at`/`removed_by_member_id` take them off the roster and out of sign-in (restorable); `deleted_at`/`deleted_by_member_id` erase their personal details, keep the name and also remove them. What else deleting clears is in `server/members/forget.ts`, and `tests/integration/account-deletion.test.ts` lists every column that points at a member with what happens to it: a new one fails there until it's listed. The members table keeps no APOonline ID, so a deleted account leaves no mark of one. `audit_log.actor_member_id` is `on delete restrict`, so a member who made changes can't be hard-deleted.

**`user`** (code: `accounts`): Better Auth's sign-in. Key columns: `email` (unique, case-insensitive), `email_verified`, `two_factor_enabled`, `is_system_admin` (no longer read or written, since system admins have their own accounts; dropped once no running version reads it), `record_visits`, `password_reset_forced_at`, `two_step_reset_at` and `email_changed_by_officer_at` (kept 24 hours apart), `last_signed_in_at`. Relations: `members.account_id` → it; sessions, sign-in methods and two-step cascade from it. Delete: hard-deleted with the member's account (`members.delete-account`).

**`two_factor`** (code: `twoFactors`): Better Auth's two-step secret and backup codes, encrypted by Better Auth. Key: `user_id`, `set_up_at`, lockout counters. Delete: cascades with the account; resetting two-step sign-in deletes it.

**`session`** (code: `sessions`): Better Auth's signed-in sessions. Key: `token` (unique), `expires_at`, `user_id`. Delete: signing out; a forced password reset and a two-step reset delete them all.

**`account`** (code: `signInMethods`): how an account signs in: `provider_id` "credential" holds the password hash; Google holds its tokens. Delete: disconnecting Google sign-in or Google Calendar deletes the Google row.

**`verification`** (code: `verifications`): Better Auth's one-time values (reset links, email change). Expires by `expires_at`.

**`rate_limit`** (code: `rateLimits`): counts of tries for every limit on them, shared by every server (`server/rate-limit.ts`). `last_request` is when the first try counted was. The daily sweep deletes the ones whose time is over.

**`system_admins`** (code: `systemAdmins`): a system admin's sign-in, in the system admins' own Better Auth (`server/system-auth.ts`, at `/api/system-auth`, cookies prefixed `hq-system`), apart from members'. Owner: `server/system-admins.ts`, `server/system-admin-email.ts` for their own email, and `server/recovery.ts` for the recovery command. Key columns: `email` (unique, case-insensitive; a member may have the same one), `first_name` and `last_name` (the name they show by, given at setup or asked once after signing in; null until then, when they show by email; `saveSystemAdminName`), `two_factor_enabled` (no system page opens until it's on), `added_by_system_admin_id` (self, `on delete set null`; null when the recovery command made them), `setup_link_hash` (unique, SHA-256 of the link's token, never the token) and `setup_link_expires_at` (7 days; both null once used), `pending_email`, `pending_email_hash` (unique, SHA-256 of the link's token) and `pending_email_expires_at` (24 hours): an own-email change waiting for the link sent to the new address, all null otherwise; `last_signed_in_at`. Delete: hard, by `system-admins.remove`, refused when no other system admin with two-step sign-in set up would be left (under the advisory lock `last-system-admin`); its sessions, password and two-step cascade. The audit log keeps who did what by their name then (`audit_log.actor_name`), so nothing points at it.

**`system_admin_sessions`**, **`system_admin_sign_in_methods`**, **`system_admin_two_factors`**, **`system_admin_verifications`**: the same as members' `session`, `account` (only the "credential" row), `two_factor` and `verification`, for system admins. Each cascades from `system_admins`. A reset (`system-admins.reset`, or the recovery command) deletes the password, the two-step row and every session. `system_admin_two_factors.failed_verification_count` and `locked_until` are the sign-in's lock on wrong codes (10 in a row, then 15 minutes), which Confirm your identity and New backup codes count toward too. `system_admin_verifications` also holds, by `identifier`: `confirmed-it-is-you-<session id>` (value: the system admin's id; Confirm your identity, for 15 minutes, for that session only) and `system-two-step-again-<system admin id>` (the new authenticator key, sealed, and its wrong tries, for 10 minutes, while two-step sign-in is set up again).

**`terms`**: a named period with start and end dates. Owner: `server/actions/terms.ts`. Key: `name` (unique), `starts_on`, `ends_on` (inclusive), `is_current` (at most one), `requirements_start_on` (the day members start being measured, inside the term; null until someone with Change term dates chooses it, and until then nobody is behind). `requirementsStarted` in `lib/requirements-start.ts` is the one place that reads it as a rule. Terms never overlap (exclusion constraint `terms_no_overlap`, hand-written in `drizzle/0002_permissions.sql`), so at most one includes any day. Delete: hard delete, refused while anything per-term uses it (foreign keys without cascade).

**`account_types`**: the chapter's account types (Potential New Member, Active, Associate, Alumni). Owner: `server/actions/account-types.ts`. Key: `name` (unique among live), `plural_name`, `sort_order`, `builds_on_id` (self), `graduation_place`, `graduates_to` (neither is used; to be dropped). Former members are whoever has the live type called Alumni (`server/former-status.ts`), and PNMs the type called Potential New Member (`server/family-sight.ts`). Delete: soft (`deleted_at`); deleting removes its grants and feature-switch audience rows.

**`member_account_types`**: a member's account type in a term. Primary key (`member_id`, `term_id`). This is the member's **Status** for that term. Delete: cascades with the member; replaced by `members.set-status`.

**`member_account_type_changes`**: the day a member's account type last changed part way through a term; no row means since the term's start. Primary key (`member_id`, `term_id`).

**`groups`**: a named part of the chapter holding positions. Owner: `server/actions/groups.ts`. Key: `name` (unique among live), `is_executive_board` (at most one), `is_testers` (at most one, made by migration with a fixed id `TESTERS_GROUP_ID`). Delete: soft; its positions that anyone has held are disabled and the rest deleted, and its grants and feature-switch audience rows go.

**`positions`**: a job inside a group. Key: `group_id`, `name` (unique in its group among live), `account_email` (its **Position account**), `disabled_at` (never without `deleted_at`, so a disabled position is left out wherever a deleted one is). Delete: soft, and only for one nobody has held; the rest are disabled. What it was given goes either way (`server/position-removal.ts`).

**`position_terms`**: what a position was in a term that's over: `name`, `group_id` (whom the group reached then), `group_name` and `officers`. Primary key (`position_id`, `term_id`). Written by `keepPastTerms` before any of them changes and corrected by `groups.correct-position-term`; read through `positionsThen` (`server/position-terms.ts`) and, for reach, `groupsOf("term")` (`docs/adr/0026-what-a-position-was-is-kept-by-term.md`). Delete: with its term or position.

**`position_undos`**: the last disable or move of a position, for whoever made it to undo within a minute. Primary key `position_id`; `by_member_id`, `until`, `removed` (what it took away, as JSON). Only `server/actions/position-changes.ts` reads it. Delete: when it's used, or the position changes again.

**`group_leaders`**: who leads each group, dated. Primary key (`group_id`, `from_day`); `position_id` is a position on the executive board, or null for nobody. Its holders are part of the group. A term reads the latest row on or before its last day, and "now" reads the latest row (`docs/adr/0025-who-leads-a-group-is-dated.md`). Who is in a group is answered only by `server/group-members.ts`; written through `setLeader` (`server/actions/group-leaders.ts`), which logs each change. Delete: never.

**`position_holders`**: who holds a position in a term. Primary key (`position_id`, `member_id`, `term_id`). `held_from` is the day they were given it, null when that was before HQ kept it. A row means they hold it: nothing that has ended is ever in this table. With `record_only` they were put on the record of a term that was over (or the position was disabled after it): it shows in history, and permissions, audiences, budgets and the next term's start leave it out. Written through `giveHoldings` (`server/position-holdings.ts`). Delete: hard (`groups.remove-holder`, `groups.assign-positions`, `members.set-positions`, `members.remove`).

**`ended_position_holdings`**: who was taken off a position while its term ran. Key: `position_id`, `member_id`, `term_id`, `held_from`, `ended_on`. History only: `server/position-holdings.ts` writes it always (unless they were added by mistake) and reads it for the profile's timeline and the position's page while the chapter setting `showEndedPositions` is on (it starts on), and always when `position_disabled` is set, since the position ended and they weren't taken off it. Nothing that decides permissions, chats, audiences or officers reads it; a test checks. Someone put back the same day has their row taken out and keeps their first day.

**`pnm_class_corrections`**: a member's PNM class as an officer corrected it. Key: `member_id` (primary), `term_id` (null for no class). It wins over `members.imported_pnm_class`, which wins over the first term with an account type (`server/members/pnm-class.ts`). Delete: hard, when it's undone or the account is deleted.

**`roles`**: a named set of permissions. Key: `name` (unique). Delete: hard, cascading to its permissions and grants.

**`role_permissions`**: a role's permissions, each a name from `server/permissions/list.ts`. Primary key (`role_id`, `permission`).

**`grants`**: a role given to one group, position, account type or member for a term. Key: `role_id`, `term_id`, exactly one holder (`grants_one_holder`), unique per role, term and holder; `needs_approval`/`approver_member_id` stored for later proposals and ignored by the check. Delete: hard.

**`position_transitions`**: a position's hand-over from one term's holders to the next, done through its task (`tasks.how` 'transition'). Key: (`position_id`, `to_term_id`) unique, `from_term_id`, `task_id` (unique, cascade), `someone_left` (someone who held it when it began was taken off since, so the account steps stay), `completed_at`, `completed_by_member_id`. Owner: `server/transitions.ts` and `server/actions/transitions.ts`. Delete: with its task, when an unfinished one has nobody coming in any more. It stays when nobody holds the position now. One whose last outgoing holder goes after the incoming side ticked it off finishes instead.

**`position_transition_steps`**: a step of a hand-over someone did. Primary key (`transition_id`, `step`), `step` one of the four position account steps ('backup-phone', 'backup-email', 'two-step', 'password'), the one step when nobody leaves ('get-password') or a side's tick-off ('outgoing', 'incoming'), `done_by_member_id`, `done_at`. Delete: hard (unticking an account step), cascading with the hand-over.

**`position_overrides`**: one permission added to or taken away from a position's holders, with no term. Key: (`position_id`, `permission`) unique, `effect` 'add' | 'take-away', `set_by_member_id`, `set_at`. Delete: hard.

**`admins`**: the admin role, by name, no term. Primary key `member_id`; `added_by_member_id`, `added_by_system_admin` (the system admin who added them, by their name then, as words like `audit_log.actor_name`; null when a member did and on rows from before), `added_at`. Delete: hard, refused if nobody could change permissions afterwards (`lastAdminCheck`).

**`invitations`**: one invitation per invited member, made with the member record. Key: `member_id` (unique), `token_hash` (SHA-256, never the token), `sent_at`, `expires_at`, `accepted_at`, `invited_by_member_id`, `not_sent_reason` (why its email couldn't go, when `expires_at` was set back to `sent_at`; null when HQ doesn't know). An import, and Update members adding an email, make it held: `not_sent_reason` is `held` and `expires_at` is `sent_at`, with nothing in the outbox and no job, until someone who can invite sends it (`sendAllHeldInvitations` sends every held one that has a good email). Sending again replaces the link. Owner: `server/actions/invitations.ts`. `admin_by_system_admin`: set when a system admin invited them to be an admin (that system admin's name, or empty), and accepting then adds their `admins` row; until then they count as someone who can change permissions (`server/members/sign-in-guard.ts`).

**`profile_fields`**: the fields a profile shows, in order. Built-in fields have a `key` and can't be renamed, moved or deleted. Key: `name`, `kind` (short-text, paragraph, date, choice), `options`, `visibility` (everyone, some, officers, private), `audience` (jsonb, see [Audiences](shared-pieces.md#a-audiences-who-something-is-for)), `who_decides` (chapter, member), `who_edits` (member-and-officers, only-officers, nobody), `ask_during_onboarding`, `sort_order`. Delete: hard, cascading answers.

**`profile_answers`**: a member's answer and their own visibility choice. Primary key (`member_id`, `field_id`). Built-in name, pronouns, phone, email and birthday keep their values on `members`; their rows here hold only the choice.

**`member_notes`**: dated notes on a member's timeline for officers who manage the roster. Id is the form's key. Never edited: deleted and written again.

**`officer_table_views`**: each officer's columns, column widths (`widths`, pixels by column id, null until they resize one) and rows per page on the officer table. Primary key `member_id`. Their saved filters used to be a jsonb list here; #141 moved them to `saved_filters` and dropped the column. A filter on a column that's gone matches nobody.

The profile field `last-signed-in-apoonline` is stored by the import and left out of `listProfileFields`, so nothing shows it; only the import asks for it.

**`families`**: a named group of lines. Key: `name` (unique, case-insensitive). Delete: hard, cascading `line_families`.

**`family_links`**: who is whose big. Primary key (`big_id`, `little_id`), `official`, `seq` (identity: the order links were made, so a member's line is their first official big's). A member can't be their own big.

**`line_families`**: which family a line is in, keyed by the member who starts the line. No row: no family.

### Actions

- **members** (`members.ts`, feature `roster` unless noted): `members.add` (addMember) · manage-the-roster; `members.updateProfile` (updateProfile) · manage-the-roster, or `orOwnRecord`; `members.saveProfileAnswers` (saveProfileAnswers) · manage-the-roster, or `orOwnRecord`; `members.setPhoto`, `members.removePhoto` · manage-the-roster, or `orOwnRecord`; `members.change-email` (changeMemberEmail) · in run; `members.force-password-reset` · force-a-password-reset (feature `force-password-reset`); `members.remove`, `members.restore` · remove-members (feature `remove-members`); `members.delete-account` · delete-an-account.
- **officer table** (`officer-table.ts`): `members.set-status` (setMemberStatus) · change-a-members-status; `members.set-positions` · manage-groups-and-positions; `members.save-officer-table-view` · any-member.
- **onboarding** (`onboarding.ts`): `members.accept-invitation`, `members.onboard-about`, `members.onboard-contact`, `members.onboard-details` · any-member (self).
- **invitations** (`invitations.ts`, `import-people.ts`, feature `invitations`): `invitations.invite`, `invitations.resend`, `invitations.change-email`, `invitations.import` · invite-and-import-members; reads `previewPeopleImport`, `readInvitationsFrom` (any member: when waiting invitations go out).
- **email change** (`email-change.ts`): `account.request-email-change` · any-member; `account.resend-email-change`, `account.cancel-email-change` · force-a-password-reset; `account.confirm-email-change` (from the emailed link).
- **profile fields** (`profile-fields.ts`, feature `roster`): `profile-fields.add`, `.edit`, `.move`, `.delete` · change-chapter-settings.
- **PNM class** (`pnm-class.ts`, feature `roster`): `members.correct-pnm-class` · manage-the-roster.
- **timeline** (`timeline.ts`, feature `member-timeline`): `members.add-note`, `members.delete-note` · manage-the-roster.
- **terms** (`terms.ts`, feature `chapter-setup`): `terms.create`, `terms.update`, `terms.delete` · change-chapter-settings; `terms.change-dates` · change-term-dates.
- **account types** (`account-types.ts`, feature `chapter-setup`): `account-types.create`, `.edit`, `.move`, `.delete`, and the read `readBuildsOnChange` (what changing "Builds on" would change for the type's members, worked out in `server/builds-on-change.ts`) · change-chapter-settings.
- **groups and positions** (`groups.ts`, feature `groups-and-positions`): `groups.create`, `groups.update`, `groups.rename`, `groups.delete`, `groups.create-position`, `groups.rename-position`, `groups.set-position-account`, `groups.remove-position-account`, `groups.delete-position`, `groups.assign-positions`, `groups.add-holders`, `groups.remove-holder`, `groups.remove-ended-holding`, and in `position-changes.ts` `groups.disable-position`, `groups.enable-position`, `groups.move-position`, `groups.undo-position-change`, `groups.correct-position-term` · manage-groups-and-positions; reads `positionHistory`, `disabledPositions` (`server/position-history.ts`), `disableImpact`, `moveImpact`, `deleteGroupImpact` (`server/position-impact.ts`), which Groups and positions asks through `readDisableImpact`, `readMoveImpact` and `readDeleteGroupImpact` (`position-impacts.ts`); `groups.add-override`, `groups.remove-override` · change-permissions (feature `roles-and-grants`).
- **roles and grants** (`roles.ts`, feature `roles-and-grants`): `roles.create`, `roles.update`, `roles.delete` · change-permissions; `grants.create`, `grants.remove` · assign-roles, and `grants.create` refuses a grant that would reach the actor (`server/permissions/self-grant.ts`).
- **admins** (`admins.ts`): `admins.add`, `admins.remove` · assign-roles (`admins.add` refuses the actor's own id, and tells every other admin through `tellAdminMade`); the same names as system actions for the system admin, and the system action `admins.invite` (inviteAdminAsSystemAdmin), which makes the member (with no status) and their invitation for someone who isn't a member yet; accepting it makes them an admin.
- **system admins** (`server/system-admins.ts`, called by a signed-in system admin, with no feature switch): `system-admins.add` (addSystemAdmin, gives a setup link), `system-admins.reset` (resetSystemAdmin, a new setup link), `system-admins.new-setup-link` (renewSetupLink, for one not set up yet), `system-admins.remove` (removeSystemAdmin); all four need Confirm your identity in the last 15 minutes (`not-confirmed`; `confirmItsYou` and `confirmedUntil` in `server/system-admin-account.ts`), and the last three refuse the acting system admin's own login (`forbidden`) email the person affected and, by `tellOtherSystemAdmins`, every other system admin (`system-admin-sign-in-email`; the recovery command's reset does too, with no one named). `system-admins.ask-email-change` and `system-admins.change-email` (`requestOwnEmailChange`, which needs Confirm your identity, and `openNewEmail`, from the link `/system/new-email/<token>`): the link goes to the new address (`system-admin-link-email`) and a notice to the old one. Forgot password is the system admins' Better Auth's own, at `/system/forgot-password`: a link (`system-admin-link-email`, 1 hour) to `/system/reset-password` that sets the password only, signs them out everywhere and sends Password changed; nothing is sent to one who isn't set up. Their own sign-in, from Your account at `/system/account` (`server/system-admin-account.ts`): `system-admins.change-password` (changeOwnSystemPassword, ending every other session), `system-admins.set-up-two-step-again` (startTwoStepAgain then finishTwoStepAgain), `system-admins.new-backup-codes` (makeNewBackupCodes), each emailing them; `ownSignIn` reads the Signing in box. Wrong passwords there count toward the sign-in page's limits. On Admins, `forceAdminPasswordResetAsSystemAdmin` (`server/actions/members.ts`) is a member's Force password reset, naming the system admin; `setUpFromLink` for the setup page (their name and password), `saveSystemAdminName` (their own name, from "What's your name?" and Your account, writing `system-admins.set-name`); reads `listSystemAdmins` and `systemAdminAddresses` (who HQ's warnings for the system admin go to). The recovery command writes `system-admin.create` and `system-admin.reset` as a developer.
- **setup** (`setup.ts`, feature `chapter-setup`): `setup.choose-leaders` (with an optional President), `setup.choose-positions` (the Treasurer and President group in Chapter settings), `setup.finish`, and the read `previewPositions` · change-permissions.
- **family tree** (`family-tree.ts`, feature `family-tree`): `family-tree.set-bigs`, `family-tree.set-littles` · edit-the-family-tree; `families.create`, `families.update`, `families.delete`, `chapter-settings.set-what-pnms-see` (two `chapter_settings` keys, `pnmsSeeFamilies` and `pnmsSeeLines`; no row means hidden) · manage-families. Who may see families, and lines with bigs and littles, is `familySight` (`server/family-sight.ts`), which every read of them asks.
- **sign-in and privacy**: `google-sign-in.disconnect` · any-member (feature `google-sign-in`), and the audit entry `google-sign-in.connect`, written when Better Auth saves the connection (`server/google/connected.ts`); `privacy.record-visits` · any-member; `accounts.two-step-settings` (system action); `members.reset-two-step` (`two-step.ts`, feature `force-password-reset`) · force-a-password-reset, never their own, nor that of someone who can change permissions; the same name as a system action for those.
