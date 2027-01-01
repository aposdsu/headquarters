# headquarters

The app one chapter uses to run a semester: its members, what each member owes, what they've done, and who can do what. HQ uses APO SDSU's own words, and chapters don't rename them in settings (decided 2026-12-04). These are the words the code and docs use.

## People and structure

**Member**:
A person on the chapter's records, whether or not they have signed in yet.
_Avoid_: Brother, user (in product docs)

**Preferred first name**:
The first name a **Member** wants to be called. HQ shows it everywhere in place of their first name.
_Avoid_: Nickname, display name

**Account**:
A sign-in to HQ: an email with a password, and later Google. Made only by HQ's own code (invitations and the recovery command), never by signing up. A **Member** can have one; a member who hasn't signed in yet has none.
_Avoid_: User (in product docs), login

**Account type**:
HQ's record of a **Member**'s **Status**, defined by the chapter (Potential New Member, Active, Associate, Alumni) and recorded per **Term**. One account type can build on another. Use it where HQ is being set up: Chapter settings, required amounts and dues by account type, who can see or sign up, permissions and email pickers.
_Avoid_: membership level

**Status**:
A **Member**'s membership in APO: Potential New Member, Active, Associate or Alumni. Their **Account type** follows it. Use it wherever a screen talks about a member: profiles, the roster, Membership, members lists, money and progress tables, the audit log. Changing it is the permission "Change a member's status".
_Avoid_: stage, membership stage

**Group**:
A named part of the chapter that holds **Positions**, such as the Executive Board or the Service Committee. The people in a group for a **Term** are whoever holds one of its positions, plus whoever **leads** it, each counted once. Groups don't sit inside other groups.
_Avoid_: Committee or team (as the general word)

**Position**:
A job inside a **Group**, held by any number of **Members** for a **Term**. It stays the same position when its name or group changes: each past **Term** keeps the name and group it had then, and whether its holders were **Officers**.
_Avoid_: Office, chair (as a category)

**Disabled position**:
A **Position** the chapter no longer uses. Nobody can be assigned to it and it gives nothing, but its history stays, and it can be enabled again. Only a position nobody has held can be deleted.
_Avoid_: Archived, inactive, retired, deleted (for a position someone has held)

**Holder**:
A **Member** assigned to a **Position** for a **Term**. A position without one is "Not assigned".
_Avoid_: Officer (unless the position is on the executive board), occupant

**Leading a group**:
A **Group** can be led by one **Position** on the executive board, its "Led by". Whoever holds that position is part of the group without holding a position in it: they get everything the group gets, and count as the committee's chair for its budget. One position can lead several groups. Leading a group makes nobody an **Officer**; holding the executive board position does.
_Avoid_: Owner, parent group, head

**Position account**:
A chapter Google account that belongs to a **Position** rather than a person, such as `leadership@aposdsu.org`, shared by everyone holding that position in a **Term**. Its backup phone, backup email, two-step verification and password change at every **Transition**.
_Avoid_: Role account, officer email

**Transition**:
The hand-over of a **Position** from one **Term's** holders to the next. It's a **Task** for the outgoing and incoming holders, created when next term's holders are added. When it's complete, the outgoing holders lose the position's permissions and the incoming holders get them.
_Avoid_: Handover, handoff

**Officer**:
A **Member** holding a **Position** in the group the chapter has named as its executive board. Never decided by a position's title.

**Role**:
A named set of **Permissions** made by the chapter, such as "Event organiser".

**Grant**:
Giving a **Role** to a **Group**, **Position**, **Account type** or one **Member** for a **Term**. Grants "with approval" are later, with **Proposals**.

**Permission**:
One action a person can take, such as "create an event".

**Position override**:
One **Permission** added to or taken away from everyone holding one **Position**, on top of what its **Grants** give. Taking away wins over every grant, but never over the admin role. It has no **Term**: it lasts until someone removes it. Screens say "Override on Secretary"; on its own, **Override** means a member's lowered requirement.

**Proposal** (later, not at launch):
An action taken by someone whose **Grant** needs approval, waiting until its approver approves or rejects it. Moved to the Later list on 2026-12-04, with "with approval" grants. Proposals stay on the Later list; the Approvals page (2026-12-31) is for things members make, not permissions. At launch, someone who needs a permission asks the President outside HQ.

**Admin**:
A person with an HQ account (any account type, including alumni) who holds the admin role, which includes the permission to change permissions. Given by name, not through a **Position**, and not tied to a **Term**.

**Audit log**:
The record of every change made in HQ: who made it (or "a developer", for a command), what they did, to which record, and when. It keeps the record's name but never passwords, tokens or other personal details. Read by people with "See the audit log".

**System admin**:
Someone who sets up and runs the app, with an account of their own apart from the members' (the same email can be both, each with its own password), signing in at `/system/sign-in`, always with two-step sign-in. Outside the chapter's roles. There can be several: one adds another on the System admins page. HQ's warnings, such as an overdue backup or a usage alert, go to each. They also change **Feature switches**.

**Feature switch**:
Hides one feature that's still being built until it's ready: off, on for some people (groups such as **Testers**, **Positions**, **Account types** or individual members), or on for everyone. Changed only by a **System admin** (and by developers with a command); no permission gives it to an **Admin**. Not for features a chapter turns on or off for good: those are chapter settings.
_Avoid_: feature flag, toggle

**Testers**:
An ordinary **Group** of officers who try features on the live site before everyone else and report bugs. A **Feature switch** that's on for some people starts with this group chosen.

**Big** and **Little**:
Another **Member** recorded as a member's big by an officer with "Edit the family tree". A member usually has one big but can have more, from the same **Family** or another. Each big is **official** (the member belongs to that big's **Line** and **Family**, drawn with a solid line) or **unofficial** (drawn with a dotted line, and it doesn't change the member's line). A member's littles are the members whose big they are. The words stay Big and Little.

**Line**:
A big, their littles, those littles' littles, and so on. A line follows official bigs only. It starts with a **Member** who has no official big on record and is named after them ("Ben Carter's line"). Each line is in one **Family**, or in no family until an officer puts it in one.
_Avoid_: Family (for a line), named line

**Family**:
A named group that holds several **Lines**, such as the Phoenix family. A member's family is the family of their line.
_Avoid_: Line (for a family)

**PNM class**:
The **Members** who joined the chapter in the same **Term**, such as the Spring 2027 PNM class. PNM stands for Potential New Member, the account type new members start with.
_Avoid_: pledge class, new member class (the old names for the same thing), Pledge (for the account type)

## Time

**Term**:
A named period with a start and end date, such as Spring 2027. Exactly one is current.

## Requirements and credit

**Requirement**:
A rule a **Member** has to meet in each **Term** it's set for, such as 15 service hours. One requirement lasts across terms, so its credit adds up over all of them (docs/adr/0017). It may have named parts.

**Target**:
How much of a **Requirement** a member owes, set by their **Account type** or by an **Override**. Screens call it the "required amount" or the "requirement for this term", never "target".

**Override**:
A **Target** an officer lowers for one **Member** on one **Requirement** for a **Term**, recording who set it and why. Only officers see the reason. Screens call the member "adjusted", and other members see an "Adjusted" marker without the reason.

**Credit**:
Progress towards a **Requirement**, created when an **Event** closes or when an officer adds it by hand.
_Avoid_: Points, hours (as the general word)

**Task**:
Admin work a **Member** has to get done by a due date, such as paying **Dues**, filling out a form or submitting a transcript. Set for **Account types**, **Groups**, **Positions** or single members for a **Term**, like a **Requirement**, but it's done or not done and never earns **Credit**. Completed by ticking it off, automatically when HQ sees it happen, or by a form submission (such as an uploaded transcript) that the responsible exec member approves. Called a to-do until 2026-12-03.
_Avoid_: To-do, assignment, checklist item

## Events

**Event**:
A dated chapter activity with one **Main requirement** and any number of extra requirements. An event on a **Calendar** that isn't a requirement's needs no requirement (2026-12-09).

**Main requirement**:
The **Requirement** that decides an **Event**'s type, its calendar (unless the organiser puts it on a calendar that isn't a requirement's), and who manages it.
_Avoid_: Event type (as a separate list), primary

**Calendar**:
A set of chapter **Event**s published as a Google calendar owned by HQ's calendar account: a **Main requirement**'s calendar, or another kind, such as a meetings calendar or an Exec calendar. A calendar that isn't a requirement's has its own "Who can see it": everyone in the chapter, or any mix of **Groups**, **Account types**, **Positions** and single **Members**. Members choose which calendars to show; nobody follows or unfollows one. Calendars can be shared outside the chapter.
_Avoid_: follow; subscribe for anything a member does (members show or hide calendars)

**Subscribed calendar**:
A Google **Calendar** from outside HQ, such as another chapter's, that people with "Manage calendars" add to HQ. It has its own name in HQ, which never changes its name in Google, and its events are read-only: no sign-ups, check-in or **Credit**. Added 2026-12-09.
_Avoid_: external calendar, imported calendar, shared calendar (sharing is HQ's own calendars going out)

**Guest**:
A person outside the chapter on an **Event**'s **Sign-up list**, added by someone who can edit the event, by email (Google sends the invitation) or by name only. A guest has no HQ account, takes a spot unless they answer No, and never earns **Credit**.
_Avoid_: Visitor, external member

**Sign-up list**:
Everyone on an **Event**'s one list, members and **Guests**, each signed up and then marked present or absent.

**Check-in**:
A member proving they're at an **Event**, by QR scan near the event or by photo.

**Attendance**:
A member's report that they attended, waiting for the closer to approve.

**Closing**:
The step where an **Event**'s approved **Attendance** becomes **Credit**, exactly once. When the chapter requires a second approval, the credit comes when someone other than the closer approves the close, and until then the event is "Closed, waiting for approval".

**Organiser**:
The person who runs an **Event**: whoever created it, or whoever approved it for a **Suggested event**. Always someone who can create events (2026-12-31).

**Event chair**:
A person the **Organiser** names to help run an **Event**. Any member can chair one.

**Suggested event**:
An **Event** a member who can't edit a **Calendar** puts forward on it, while the chapter has suggesting turned on and the calendar's "Who can suggest" includes them (2026-12-31; it replaced the "Suggest events" permission). It isn't on any **Calendar** and nobody can sign up for it until one of the calendar's editors approves it in Approvals; until then the member sees "Waiting for approval". Once approved, the approver is its **Organiser** and the member who suggested it is an **Event chair**. Added 2026-12-09.
_Avoid_: Proposal (that's the later "with approval" grants), event request

## Files

**Shared file**:
A file on the chapter's shared file list, which every **Member** can see. It's uploaded through HQ into HQ's shared files folder in the chapter's Google Drive, picked from the chapter's Drive with a **Position account**, or attached as a link HQ has checked anyone can open (a Drive file outside the chapter's Drive gets a warning that it stops opening if its owner deletes it). HQ keeps only its link and details, never the file. Shared files can sit in folders, which are HQ's own way of organising the list, not Drive folders.
_Avoid_: Document (as the general word), upload

**Star**:
A mark on a **Shared file** or a folder of them. A member's own star is seen only by them. **Star for everyone** is an option, when starring, for someone with "Manage shared files": that star shows for every **Member**. Added 2026-12-09.
_Avoid_: Favorite, pin

## Messages

**Chat**:
Private messages between two or more **Members**. Only the people in it can read it. There are four kinds: one to one, a **Group chat**, an **Event chat** and a **Chapter chat**.
_Avoid_: Conversation, thread, DM

**Group chat**:
A **Chat** that a **Member** starts with two or more others, up to the whole chapter unless the system admin sets a lower limit. On screen it's "the group". It has nothing to do with a **Group**, which holds **Positions**.
_Avoid_: Channel, room

**Event chat**:
A **Chat** made with an event. Its organiser and chairs are in it from the start, and **Members** who signed up can join it.

**Chapter chat**:
A **Chat** the chapter sets up for a mix of its **Groups**, **Positions** and **Account types**, such as the executive board or the whole chapter. HQ adds and takes out people as those change. Making one doesn't make a **Group**. People with "Manage chapter chats" make them and choose who can do what, which never lets them read one they aren't in.
_Avoid_: Channel, server

**Group admin**:
Someone who runs one **Group chat**, **Event chat** or **Chapter chat**: they can remove people from a group they run and choose its other group admins. It's only for that chat and only while they're in it, and isn't an HQ **Admin**. In an event chat the organiser and chairs are, and the screen says "Organiser".
_Avoid_: Owner, moderator

**Block**:
A **Member** stopping another from messaging them or adding them to a **Group chat**. The one blocked isn't told.

**Mention**:
Naming someone in a chat with @, which notifies them at once.
_Avoid_: Tag

**Pinned message**:
The one message a **Chat** keeps at its top. Everyone in it sees it.

**Pinned chat**:
A **Chat** a **Member** keeps at the top of their own list, up to 5. Nobody else can tell. On screen it's "Pin to the top", never only "Pin", which is for a **Pinned message**.

**Archived chat**:
A **Chat** a **Member** cleared from their list. A new message brings it back, unless it's muted. Nobody else can tell.
_Avoid_: Hidden

**Delete chat**:
Clearing a **Chat** for yourself only. Everyone else keeps theirs, and a new message starts it again with only what's new.

**Removed message**:
A message taken down by someone other than its sender: from a **Message report**, or in a **Chapter chat** by whoever it lets. Everyone sees "Message removed". One its own sender takes down is a deleted message.

**Poll**:
A message that asks a question with 2 to 10 options. Everyone in the **Chat** can see who voted for what.
_Avoid_: Survey, form (a form belongs to HQ's forms)

**Event card**:
What an HQ event's address shows as in a message: the event as it is now, for those who may see it.

**Link card**:
What any other web address shows as in a message: the page's picture, title and address.
_Avoid_: Link preview, for messages (the action on screen is still "Remove preview")

**Message report**:
A message someone in the **Chat** reported, with up to 10 messages before it and their photos and files, or a group's name, photo or description. Only the executive board and admins open one.
_Avoid_: Flag, complaint

**Turn off sending**:
The executive board or an admin stopping a **Member** from writing messages. They can still read them.
_Avoid_: Ban, mute (muting is a member silencing a chat for themself)

## Money

**Dues**:
What each **Account type** owes the chapter for a **Term**.

**Charge**:
What a **Member** owes the chapter for one reason: a **Term**'s **Dues**, one one-off fee, or a late fee. Each payment the Treasurer records is for one charge, never several (client decision, 2026-12-17).

**Dues change**:
The Treasurer lowering one **Member**'s **Dues** for a **Term**, with a note only money officers see. The member asks outside HQ first. There's no approval step. Replaced dues waivers on 2026-12-04.
_Avoid_: Waiver

**Budget**:
An amount set aside for one **Group** or one **Position** for a **Term**, with spending recorded in the **Ledger**. Each budget has its own "Who can see this" setting; the Treasurer and the President always see every budget.

**Ledger**:
The chapter's record of money in and out.
