/* Flows: officer work. Requirements, credit and leaderboards; setting and managing tasks; reports;
   fixing the roster in the officer table, the graduation order and graduating; removing, deleting and restoring members,
   resetting a password and changing someone's sign-in email. Every step is a screen state the
   design file already draws. Every name, number and date is placeholder data. */
(function () {
  var st = window.FLOWS.st, M = window.FLOWS.M, T = window.U.toast;
  function W(o) { var x = { size: 'desktop' }; for (var k in o || {}) x[k] = o[k]; return x; }
  var D = W();

  window.FLOWS.add([
    /* ---------- Requirements ---------- */
    { page: 'Officer work', id: 'off-req-new', title: 'Creating a requirement', who: ['Officer with “set requirements”'], ref: 'Requirements, credit and tasks › The requirements list; The requirement form',
      intro: 'A requirement is what members owe each term. The form asks how it’s counted, the amount each account type owes, and whether credit can be added by hand.',
      lanes: [
        { label: 'Hours and minutes (the usual way)', steps: [
          st('requirements', {}, 'Manage requirements', 'Every requirement this term, with who’s behind.', 'Taps <b>New requirement</b>', 'New requirement', D),
          st('req-form', { name: 'Fundraising hours' }, 'New requirement: Fundraising hours', 'Name, color (the one nothing else uses), an amount per account type, parts and a cap.', 'Taps <b>Create requirement</b>', 'Create requirement', W({ id: 'rf', full: true })),
          st('req', { name: 'Fundraising hours', toast: T('Saved.') }, 'The requirement', '“Saved.” It opens on Progress, least done first. No credit yet.', null, null, D)] },
        { label: 'Counted as a number', from: 'rf', act: 'Chooses <b>A count</b>', steps: [st('req-form', { name: 'Fundraising hours', kind: 'count' }, 'A count', 'One whole number per account type.', null, null, D)] },
        { label: 'A percentage of events', from: 'rf', act: 'Chooses <b>A percentage of events</b>', steps: [st('req-form', { name: 'Fundraising hours', kind: 'pct' }, 'A percentage', 'Only events that give its credit count. No cap field.', null, null, D)] },
        { label: 'Counter only, hand entry blocked', from: 'rf', act: 'Chooses <b>Counter only</b>', steps: [st('req-form', { name: 'Fundraising hours', kind: 'none', blocked: true }, 'Counter only', 'Nothing is required, so nobody is behind on it.', null, null, D)] },
        { label: 'Something’s wrong', from: 'rf', act: 'Clears the name, types 75 minutes for Active, taps <b>Create requirement</b>', steps: [st('req-form', { name: 'Fundraising hours', errors: true }, 'Two problems', 'Each field says what to fix: a name, and minutes from 0 to 59.', null, null, W({ full: true }))] },
        { label: 'No requirements yet', steps: [st('requirements', { empty: true }, 'Empty', 'The page explains what a requirement is.', null, 'New requirement', D)] },
        { label: 'Permission for some requirements only', steps: [st('requirements', { limited: true }, 'Only theirs', 'No New requirement.', null, null, D)] },
        { label: 'A past term', steps: [st('requirements', { past: true }, 'Read only', 'No New requirement, Edit or Add credit.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-req-edit', title: 'Changing or deleting a requirement', who: ['Officer with “set requirements”'], ref: 'Requirements, credit and tasks › The requirement form (Saving, Delete)',
      intro: 'A change to required amounts that changes what members owe always asks first. Deleting is blocked while an upcoming event has it as its main requirement.',
      lanes: [
        { label: 'New required amounts', steps: [
          st('requirements', {}, 'Manage requirements', null, 'Opens <b>Service</b>', 'Service', W({ hitN: 2 })),
          st('req', {}, 'Service', null, 'Taps <b>Edit</b>', 'Edit', D),
          st('req-form-edit', {}, 'Edit Service', 'Active goes from 15h to 18h.', 'Taps <b>Save changes</b>', 'Save changes', W({ id: 'fe', full: true })),
          st('req-form-edit', { overlay: 'targets', changed: true }, 'Save new required amounts?', 'Says how many members it changes.', 'Taps <b>Show the 34 members</b>', 'Show the 34 members', D),
          st('req-form-edit', { overlay: 'targets', changed: true, who: true }, 'Showing who', 'The names, in the same box.', 'Taps <b>Save new amounts</b>', 'Save new amounts', D),
          st('req', { tab: 'targets', toast: T('Saved.') }, 'Required amounts', '“Saved.” The new amounts show by account type.', null, null, D)] },
        { label: 'Deleting it', from: 'fe', act: 'Taps <b>Delete requirement…</b>', steps: [
          st('req-form-edit', { overlay: 'delete' }, 'Delete Service?', 'Lists the credit and events it affects.', 'Taps <b>Delete requirement</b>', null, D),
          st('requirements', { without: 'Service', toast: T('Deleted Service.') }, 'Back to the list', '“Deleted Service.” It’s gone from the list.', null, null, D)] },
        { label: 'An upcoming event has it as its main requirement', from: 'fe', act: 'Taps <b>Delete requirement…</b>', steps: [
          st('req-form-edit', { overlay: 'deleteblocked' }, 'Delete blocked', 'Those events need another main requirement first. Delete stays off.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-req-pct', title: 'How percentage requirements show', who: ['Admin', 'Member'], ref: 'Requirements, credit and tasks › Percentage targets and the “so far” view',
      intro: 'A chapter setting decides whether members see a percentage requirement over the whole term or as attended so far. The bar fills the same way in both.',
      lanes: [
        { label: 'Over the whole term (the default)', steps: [
          st('req-settings', {}, 'Chapter settings › Requirements', 'Two choices, each with an example.', 'Taps <b>Save changes</b>', 'Save changes', W({ id: 'ps' })),
          st('req-pct', {}, 'What members see', '“Needs 6 of the 8 left”, in red when behind.', null, null, M)] },
        { label: '“So far” chosen', from: 'ps', act: 'Chooses <b>So far</b>, saves', steps: [st('req-pct', { view: 'sofar' }, 'So far', '“3 of 4 so far (75%)”.', null, null, M)] },
        { label: 'The officer’s table', steps: [st('req', { kind: 'pct' }, 'Chapter meetings', 'Progress “3 of 12”, Required “75% (9)”.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-req-adjust', title: 'Adjusting one member’s requirement', who: ['Officer with “set requirements”', 'Member'], ref: 'Requirements, credit and tasks › Required amounts tab; Adjusting one member; One member on one requirement',
      intro: 'An officer lowers or raises what one member owes this term, with a reason. Only officers with permission for the requirement see the reason. Everyone else sees “Adjusted”.',
      lanes: [
        { label: 'From the Required amounts tab', steps: [
          st('req', { adjusted: ['zm'] }, 'Service', 'Jordan Lee owes Active’s 15h and is behind.', 'Taps <b>Required amounts</b>', 'Required amounts', D),
          st('req', { tab: 'targets', adjusted: ['zm'] }, 'Required amounts', 'By account type, then everyone adjusted. Jordan isn’t yet.', 'Taps <b>Adjust a member</b>', 'Adjust a member', D),
          st('req', { tab: 'targets', adjusted: ['zm'], overlay: 'addoverride', filled: true }, 'Adjust a member', 'Jordan Lee, 8h this term, and the reason.', 'Taps <b>Save adjustment</b>', 'Save adjustment', D),
          st('req', { tab: 'targets', toast: T('Saved. Jordan Lee owes 8h.') }, 'Listed as adjusted', '“Saved. Jordan Lee owes 8h.”', null, null, W({ id: 'tg' }))] },
        { label: 'Changing or removing one', from: 'tg', act: 'Taps <b>Jordan Lee</b>', steps: [
          st('req', { tab: 'targets', overlay: 'override' }, 'Adjust Jordan Lee’s requirement', 'Remove adjustment puts back the account type’s amount.', null, null, D)] },
        { label: 'From the member’s page', steps: [
          st('req-member', { noOverride: true }, 'Jordan Lee on Service', 'Not adjusted, behind.', 'Taps <b>Adjust for this member</b>', 'Adjust for this member', D),
          st('req-member', { noOverride: true, overlay: 'override' }, 'Adjust Jordan Lee’s requirement', 'The same dialog, with the member already chosen.', 'Taps <b>Save adjustment</b>', 'Save adjustment', D),
          st('req-member', { toast: T('Saved. Jordan Lee owes 8h.') }, 'Adjusted to 8h', 'This page shows the reason.', null, null, D)] },
        { label: 'What the member and everyone else see', steps: [
          st('req-adjusted', {}, 'Adjusted', 'The amount and “Adjusted”, never the reason.', 'Taps the info icon', 'About Adjusted', { role: 'member', scroll: 420 }),
          st('req-adjusted', { tip: true }, 'About Adjusted', '“Changed for this term by the requirement’s owner.”', null, null, { role: 'member', scroll: 420 })] }
      ] },
    { page: 'Officer work', id: 'off-credit', title: 'The Credit tab and deleting credit', who: ['Officer with permission for the requirement'], ref: 'Requirements, credit and tasks › Credit tab; Adding credit; Deleting credit',
      intro: 'Every credit for a requirement this term, newest first. Credit added by hand can be deleted here. Credit from an event goes only by reopening the event.',
      lanes: [
        { label: 'Deleting credit added by hand', steps: [
          st('req', {}, 'Service', null, 'Taps <b>Credit</b>', 'Credit 214', D),
          st('req', { tab: 'credit' }, 'Credit', 'Where each credit came from. Hand credit has a … menu.', 'Opens a row’s <b>…</b>, taps <b>Delete credit…</b>', 'More for this credit', W({ id: 'ct' })),
          st('req', { tab: 'credit', overlay: 'delete' }, 'Delete this credit?', 'Says how far their progress drops. The audit log keeps a record.', 'Taps <b>Delete credit</b>', 'Delete credit', D),
          st('req', { tab: 'credit', deletedFirst: true, toast: T('Deleted.') }, 'Deleted', '“Deleted.”', null, null, D)] },
        { label: 'Credit from an event', from: 'ct', act: 'Taps the event', steps: [
          st('event', { id: 'p1', my: 'closed', overlay: 'reopen' }, 'Reopen Blood drive volunteers?', 'Event credit has no … on the Credit tab. Reopening removes it.', null, null, D)] },
        { label: 'Hand entry is off', steps: [st('req', { tab: 'credit', kind: 'pct' }, 'Credit only from events', 'A flash says hand entry is off in its settings.', null, null, D)] },
        { label: 'Adding credit over the cap', steps: [
          st('req', { overlay: 'addcap' }, 'Only 1h of this counts', 'The officer can still save it.', 'Taps <b>Add credit</b>', 'Add credit', W({ hitLast: true })),
          st('req', { tab: 'credit', addedCap: true, toast: T('Added 3h for Ethan Nguyen. Only 1h counts, because of the 5h cap.') }, 'Added, over the cap', '215 credits. Ethan’s row is first and says how much counts.', null, null, D)] },
        { label: 'Adding credit for yourself', steps: [
          st('req', { overlay: 'add', picker: true }, 'Your own row is disabled', '“You can’t add credit for yourself.”', 'If it reaches the server anyway', null, D),
          st('req', { tab: 'credit', toast: T('Couldn’t add credit. You can’t add credit for yourself.', 'error') }, 'Refused', 'The error toast says why.', null, null, D)] },
        { label: 'No note', steps: [st('req', { overlay: 'add', noteErr: true }, 'Add a note', 'A note is required.', null, null, D)] },
        { label: 'From a member’s page', steps: [st('req-member', { overlay: 'add' }, 'The member is fixed', 'Add credit for this member only.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-leaderboards', title: 'Leaderboards', who: ['Member', 'Officer'], ref: 'Requirements, credit and tasks › Leaderboards',
      intro: 'One ranked list per requirement that earns credit, this term. Everyone is listed, members with no credit too. No podium, medals or trophies.',
      lanes: [
        { label: 'A member browses', steps: [
          st('leaderboards', {}, 'Service, whole chapter', 'Their own row says You. No credit comes last.', 'Taps <b>Fellowship</b>', 'Fellowship', { role: 'member', id: 'lb' }),
          st('leaderboards', { req: 'Fellowship' }, 'Fellowship', 'Ties share a rank: 1, 2, 2, 4.', null, null, M)] },
        { label: 'One PNM class', from: 'lb', act: 'Taps <b>Filter</b>', steps: [
          st('leaderboards', { overlay: 'filter-cls' }, 'Filter: PNM class', 'A combobox with search: the list of classes grows every term.', 'Taps <b>Spring 2027</b>', 'Spring 2027', { role: 'member', hitLast: true }),
          st('leaderboards', { cls: 'pledge' }, 'The PNM class', 'Only the members who joined that term.', null, null, M)] },
        { label: 'A long list on a computer', steps: [
          st('leaderboards', {}, '50 at a time', 'Pagination under the table, with Rows per page.', 'Opens <b>Rows per page</b>', 'Rows per page', W({ full: true, role: 'member' })),
          st('leaderboards', { overlay: 'per' }, 'Rows per page', '25, 50 or 100. HQ remembers the choice for this table.', 'Taps <b>100</b>', '100', W({ full: true, role: 'member', hitLast: true })),
          st('leaderboards', { per: 100 }, 'Everyone on one page', '1–71 of 71.', null, null, W({ full: true, role: 'member' }))] },
        { label: 'Nobody has credit yet', from: 'lb', act: 'Opens a requirement with no credit', steps: [st('leaderboards', { empty: true }, 'Empty', '“No Service credit yet this term.”', null, null, M)] },
        { label: 'An officer, from a requirement', steps: [
          st('req', {}, 'Service', 'The Leaderboard link is in the header line.', 'Taps <b>Leaderboard</b>', 'Leaderboard', W({ hitN: 2 })),
          st('leaderboards', {}, 'Leaderboards', 'The same page every member sees.', null, null, D)] }
      ] },

    /* ---------- Tasks, the officer's side ---------- */
    { page: 'Officer work', id: 'off-task-new', title: 'Setting a task', who: ['Officer with “create tasks”'], ref: 'Requirements, credit and tasks › The task form; Forms for tasks',
      intro: 'A task has a due date, who it’s for, and how it’s done: ticked off, a form someone approves, or done when dues are paid.',
      lanes: [
        { label: 'They tick it off (the usual way)', steps: [
          st('requirements', { tab: 'tasks' }, 'Manage requirements › Tasks', 'The tasks they set or approve.', 'Taps <b>New task</b>', 'New task', D),
          st('task-new', {}, 'New task', 'Title, term, due date, who it’s for, how it’s done.', 'Taps <b>Create task</b>', 'Create task', W({ id: 'tn' })),
          st('task', { officer: true }, 'The task', 'Officers see Who’s done and Edit task.', null, null, D)] },
        { label: 'A form', from: 'tn', act: 'Chooses <b>A form</b>', steps: [
          st('task-new', { how: 'form' }, 'Who approves', 'Starts on the person making the task.', 'Taps <b>Next: build the form</b>', 'Next: build the form', W({ full: true })),
          st('form-editor', { title: 'Read the chapter bylaws' }, 'The form editor', 'The task’s own questions: has the member read the bylaws, and anything to explain. See “Building a task’s form”.', null, null, D)] },
        { label: 'Something’s missing', from: 'tn', act: 'Taps <b>Create task</b>', steps: [st('task-new', { errors: true }, 'Three problems', 'Title, due date and who it’s for.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-task-form', title: 'Building a task’s form', who: ['Officer with “create tasks”'], ref: 'Forms for tasks › The form editor',
      intro: 'Questions are boxes, one open at a time. Sections can send members to a later section by their answer.',
      lanes: [
        { label: 'The usual way', steps: [
          st('form-editor', {}, 'One question open', 'Question, help text, type and options.', 'Taps <b>Add section</b>', 'Add section', D),
          st('form-editor', { mode: 'sections' }, 'Sections', 'Each section says where to go next.', 'Taps <b>Save form</b>', 'Save form', W({ id: 'fs', next: 'Saved' }))] },
        { label: 'A question with no title', from: 'fs', act: 'Taps <b>Save form</b>', steps: [st('form-editor', { mode: 'errors' }, 'Give question 2 a title', 'The question with the error opens.', null, null, D)] },
        { label: 'A section that loops back', from: 'fs', act: 'Taps <b>Save form</b>', steps: [st('form-editor', { mode: 'loop' }, 'Can’t go back', 'A flash says to choose a later section or Submit form.', null, null, D)] },
        { label: 'A file upload question', steps: [st('form-editor', { mode: 'file' }, 'When files are deleted', 'After approval (to start), or when the task closes.', null, null, D)] },
        { label: 'Members have already answered', steps: [st('form-editor', { mode: 'answered' }, 'Already answered', 'Changing a question changes it for them too.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-task-manage', title: 'Who’s done, editing and deleting a task', who: ['Officer who manages the task'], ref: 'Requirements, credit and tasks › Who’s done; The task form; Forms for tasks › Approving',
      intro: 'Who’s done is filtered by its tabs. A form task’s rows open the submission. Changing who a task is for, or deleting it, asks first.',
      lanes: [
        { label: 'Who’s done', steps: [
          st('requirements', { tab: 'tasks' }, 'Manage requirements › Tasks', 'Each row counts who’s done.', 'Taps the task', 'Sign the risk waiver', D),
          st('task-members', {}, 'Who’s done', 'All, Done, Waiting for approval, Overdue.', 'Taps <b>Overdue</b>', 'Overdue 3', W({ id: 'wd' })),
          st('task-members', { tab: 'overdue' }, 'Overdue', null, 'Taps <b>Download CSV</b>', 'Download CSV', D),
          st('task-members', { tab: 'overdue', toast: T('Downloaded sign-the-risk-waiver-overdue-2027-03-15.csv.') }, 'Downloaded', 'Only what’s shown, tab and search applied.', null, null, D)] },
        { label: 'A form waiting for approval', from: 'wd', act: 'Opens Ryan Cooper’s waiting row', steps: [
          st('submission', { waiver: true }, 'Ryan Cooper’s waiver', 'His answers and the signed waiver.', 'Taps <b>Approve</b>', 'Approve', D),
          st('submission', { waiver: true, approved: true, toast: T('Approved. Ryan Cooper’s files were deleted.') }, 'Approved', 'Files go after approval, when the form says so. No more buttons.', null, null, D)] },
        { label: 'Nothing waiting', from: 'wd', act: 'Taps <b>Waiting for approval</b>', steps: [st('task-members', { tab: 'waiting', none: true }, 'Nothing waiting', '“Nothing is waiting for approval.”', null, null, D)] },
        { label: 'Changing who it’s for', steps: [
          st('task', { officer: true }, 'The task', null, 'Taps <b>Edit task</b>', 'Edit task', D),
          st('task-edit', {}, 'Edit the task', null, 'Changes who it’s for, taps <b>Save changes</b>', 'Save changes', W({ id: 'te' })),
          st('task-edit', { overlay: 'audience' }, 'Save who it’s for?', '12 members get it and 3 lose it.', 'Taps <b>Save changes</b>', null, W({ next: 'Saved' }))] },
        { label: 'Deleting it', from: 'te', act: 'Taps <b>Delete task…</b>', steps: [
          st('task-edit', { overlay: 'delete' }, 'Delete task?', 'The record of who did it goes too.', 'Taps <b>Delete task</b>', null, W({ next: 'Deleted' }))] }
      ] },

    /* ---------- Reports ---------- */
    { page: 'Officer work', id: 'off-report-card', title: 'Checking how the chapter is doing', who: ['Officer'], ref: 'Reports (the report card)',
      intro: 'Reports is the chapter’s report card for one term: where everyone stands on each requirement, who’s behind, each member’s progress, and the profiles that need fixing. Fixing a detail happens in Membership.',
      lanes: [
        { label: 'From the report card to one member', steps: [
          st('reports', {}, 'Overview', 'Each requirement split by members on pace and behind; the term, events, money and profiles on the right.', 'Taps <b>See all 11 in Member progress</b>', 'See all 11 in Member progress', W({ id: 'rc' })),
          st('reports', { tab: 'progress', show: 'behind' }, 'Member progress: Behind on something', 'Every requirement as a column, most behind first. Copy emails or phones for all of them.', 'Taps <b>Service</b> to sort', 'Service', D),
          st('reports', { tab: 'progress', sort: 'Service' }, 'Sorted by Service', 'Least done first.', 'Opens a member', null, D),
          st('profile', { id: 'nw' }, 'Their profile', 'Their progress on every requirement.', null, null, D)] },
        { label: 'Profiles to fix', from: 'rc', act: 'Taps <b>See who</b> in Profiles', steps: [
          st('reports', { tab: 'profiles' }, 'Profiles', 'Who’s missing which fields, and whose email bounces.', 'Taps <b>Fix in Membership</b>', 'Fix in Membership', W({ next: 'Membership, filtered to them' }))] },
        { label: 'An officer without money or member-details permissions', steps: [st('reports', { limited: true }, 'Overview', 'No Money or Profiles boxes, no Profiles tab, no Download CSV.', null, null, D)] },
        { label: 'A new chapter', steps: [st('reports', {}, 'Nothing set up', 'No requirements yet; the figures read 0. (Try it with the New chapter test data.)', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-reports', title: 'Making a report', who: ['Officer'], ref: 'Reports',
      intro: 'A table of members, credit, events, attendance or money, with the columns and filters the officer picks. It can be saved, downloaded as a CSV, or shown as a chart.',
      lanes: [
        { label: 'A new report, saved', steps: [
          st('reports', { tab: 'custom' }, 'Custom reports', 'Ready-made reports, then saved ones.', 'Taps <b>New report</b>', 'New report', D),
          st('report', { fresh: true }, 'New report', 'Report on, Term, Columns and Filter.', 'Taps <b>Save</b>', 'Save', W({ id: 'nr' })),
          st('report', { overlay: 'save', fresh: true }, 'Save report', 'Named by kind and date to start.', 'Taps <b>Save report</b>', 'Save report', D),
          st('report', { toast: T('Saved.') }, 'A saved report', '“Saved.” It opens with current data, never a snapshot.', null, null, W({ id: 'rp' }))] },
        { label: 'No number column', from: 'nr', act: 'Picks columns without a number', steps: [st('report', { nonum: true, fresh: true }, 'No charts yet', 'Bar and Line wait for a number column, like Hours.', null, null, D)] },
        { label: 'Choosing columns', from: 'rp', act: 'Taps <b>Columns</b>', steps: [st('report', { overlay: 'columns' }, 'Columns', 'Only columns they may see. Up and down set the order.', null, null, D)] },
        { label: 'As a bar chart', from: 'rp', act: 'Taps <b>Bar</b>', steps: [st('report', { view: 'bar' }, 'Bar chart', 'Largest first.', null, null, D)] },
        { label: 'A line chart: another saved report, Chapter meetings by week', steps: [
          st('report', { view: 'line' }, 'Line chart', 'By week or month.', 'Taps a week', null, D),
          st('report', { view: 'line', tip: 5 }, 'One week', 'The tooltip repeats what the table has.', null, null, D)] },
        { label: 'Nothing matches', from: 'rp', act: 'Adds a filter', steps: [st('report', { empty: true }, 'Nothing matches', '“Nothing matches these filters.”', 'Taps <b>Clear filters</b>', 'Clear filters', W({ next: 'Every row again' }))] }
      ] },

    /* ---------- The roster, stages and graduating ---------- */
    { page: 'Officer work', id: 'off-roster-check', title: 'Changing member data in Membership', who: ['Officer with “manage the roster”'], ref: 'Members and access › The officer table; Components › Table (Editable cells); Components › Name type-ahead',
      intro: 'Membership only changes member data (Kingsley, 2026-12-09). The table opens read only; Edit table turns the cells into fields. Reports does the auditing.',
      lanes: [
        { label: 'Editing the table', steps: [
          st('members', {}, 'Membership', 'Read only: values, not fields. Status, then name, so alumni come last.', 'Taps <b>Filter</b>', 'Filter', D),
          st('members', { overlay: 'filter' }, 'The Filter panel', 'Status, Position, PNM class and Last signed in, then Email bounces and Two-step sign-in off, then More filters.', 'Picks <b>Potential New Member</b> under Status', null, D),
          st('members', { fStatus: 'Potential New Member' }, 'PNMs only', 'A chip says what’s on.', 'Taps <b>Edit table</b>', 'Edit table', W({ id: 'rc' })),
          st('members', { fStatus: 'Potential New Member', edit: '1', cols: 'status,pos,cls,bigs,littles,email,phone' }, 'Editing', 'Every editable cell is a field. Done leaves without changes.', 'Types “a” in Liam’s Bigs', null, D),
          st('members', { fStatus: 'Potential New Member', edit: '1', cols: 'status,pos,cls,bigs,littles,email,phone', ta: 'lp.bigs', taq: 'a', tai: '1' }, 'Suggestions', 'Actives first for bigs. Down moved the highlight; Enter picks it.', 'Presses <b>Enter</b>', null, D),
          st('members', { fStatus: 'Potential New Member', edit: '1', cols: 'status,pos,cls,bigs,littles,email,phone', picks: 'lp.bigs:ak/am', chg: 'lp.bigs,zm.phone' }, '2 unsaved changes', 'Aisha joins Alex as Liam’s big. Changed cells are highlighted.', 'Taps <b>Save changes</b>', 'Save changes', W({ id: 'ru' })),
          st('members', { fStatus: 'Potential New Member', picks: 'lp.bigs:ak/am', toast: T('Saved.') }, 'Saved', 'Back to read only.', null, null, D)] },
        { label: 'Some rows fail', from: 'ru', act: 'Taps <b>Save changes</b>', steps: [st('members', { qBounce: true, edit: '1', chg: 'gl.email', failed: true }, '1 row wasn’t saved', 'The rest save. The failed row keeps its edits.', 'Taps the line, fixes the cell', 'Grace Liu: enter', W({ next: 'Saves again' }))] },
        { label: 'Leaving with changes', from: 'ru', act: 'Taps another page', steps: [st('members', { edit: '1', chg: 'nw.phone', overlay: 'leave' }, 'Leave without saving?', 'Stay keeps the changes.', null, null, D)] },
        { label: 'On a phone', from: 'rc', act: 'Taps a row’s <b>…</b>, then <b>Edit details</b>', steps: [st('members', { overlay: 'editdet', who: 'nw' }, 'Edit Noah Williams', 'Every editable column stacked, bouncing fields first.', null, null, { size: 'phone' })] },
        { label: 'What PNMs see', act: 'Taps <b>What PNMs see</b>', steps: [st('members', { overlay: 'pnm' }, 'What PNMs see', 'Families, and lines, bigs and littles: hidden from PNMs to start.', 'Turns on <b>Families</b>', null, D), st('members', { overlay: 'pnm', pnmFam: '1', toast: T('PNMs now see families.') }, 'Families shown', 'Saves as it’s flipped.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-stages', title: 'Setting the graduation order', who: ['Admin'], ref: 'Members and access › Graduation order',
      intro: 'The order Graduate members moves people along, one status at a time. Types left out still exist; they’re just not in the order.',
      lanes: [
        { label: 'Adding an account type', steps: [
          st('stages', {}, 'Chapter settings › Account types', 'Graduation order, under the table.', 'Taps <b>Add an account type</b>', 'Add an account type', W({ full: true })),
          st('stages', { menu: true }, 'Types not in the order', null, 'Picks one, taps <b>Save changes</b>', null, W({ full: true, next: 'Saved' }))] },
        { label: 'Where the order shows: the officer table', steps: [st('members', { sort: 'status', dir: 'asc' }, 'Sorted by Status', 'The officer table’s Status column lists and sorts in the graduation order.', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-graduate', title: 'Graduating members', who: ['Officer with “manage the roster”'], ref: 'Members and access › Graduate members',
      intro: 'Each selected member moves to the next status in the graduation order, for this term or a later one. Earlier terms don’t change.',
      lanes: [
        { label: 'The usual way', steps: [
          st('members', {}, 'Membership', null, 'Ticks the rows', null, D),
          st('members', { sel: true }, '4 selected', null, 'Taps <b>Graduate…</b>', 'Graduate', W({ id: 'gs' })),
          st('members', { sel: true, overlay: 'graduate' }, 'Who changes', 'A box for each move. Anyone at the end of the order, or not in it, is listed last with the reason and isn’t counted.', 'Taps <b>Graduate 3 members</b>', 'Graduate 3 members', D),
          st('members', { graduated: true, toast: 'Graduated 3 members.' }, 'Graduated', 'The selection clears. Status shows the new status.', null, null, D)] },
        { label: 'Nobody would change', from: 'gs', act: 'Selects only Alumni, taps <b>Graduate…</b>', steps: [st('members', { sel: true, overlay: 'graduate-none' }, 'Nobody changes', 'The button reads Graduate 0 members and is off.', null, null, D)] },
        { label: 'Potential New Members and Actives together', from: 'gs', act: 'Selects 17 people, taps <b>Graduate…</b>', steps: [st('members', { sel: true, overlay: 'graduate', gradMixed: true }, 'Two moves at once', 'Potential New Members become Active. Actives become Alumni.', null, null, D)] },
        { label: 'No graduation order yet', from: 'gs', act: 'Taps <b>Graduate…</b>', steps: [st('members', { sel: true, overlay: 'graduate-noorder' }, 'Set the order first', 'The link goes to Account types.', null, null, D)] }
      ] },

    /* ---------- Removing, deleting and restoring; passwords and sign-in emails ---------- */
    { page: 'Officer work', id: 'off-remove', title: 'Removing and restoring a member', who: ['Officer with “remove members”'], ref: 'Members and access › Remove from chapter; The last admin; Removed tab',
      intro: 'Removing signs them out and keeps their history. It shows what changes first, one person at a time, and has no Undo. The chapter’s only admin can’t be removed.',
      lanes: [
        { label: 'From the profile', steps: [
          st('mprofile', { id: 'jl' }, 'Jordan Lee’s profile', null, 'Taps <b>…</b>', 'More for Jordan Lee', D),
          st('mprofile', { id: 'jl', overlay: 'menu' }, 'The … menu', null, 'Taps <b>Remove from chapter…</b>', 'Remove from chapter', W({ id: 'mm' })),
          st('mprofile', { id: 'jl', overlay: 'remove' }, 'Remove from the chapter?', 'Positions, upcoming sign-ups and open tasks.', 'Taps <b>Remove from chapter</b>', 'Remove from chapter', D),
          st('mprofile', { id: 'jl', removed: true, toast: 'Removed. Jordan Lee can’t sign in.' }, 'Removed', '“Removed. Jordan Lee can’t sign in.” They move to the Removed tab.', null, null, D)] },
        { label: 'Nothing changes', from: 'mm', act: 'Taps <b>Remove from chapter…</b>', steps: [st('mprofile', { id: 'jl', overlay: 'remove-none' }, 'Nothing to undo', 'No positions, upcoming sign-ups or open tasks.', null, null, D)] },
        { label: 'The chapter’s only admin', from: 'mm', act: 'Taps <b>Remove from chapter…</b>', steps: [st('mprofile', { id: 'df', overlay: 'lastadmin' }, 'Can’t be removed', 'Make another member an admin in Permissions first.', 'Taps <b>Close</b>', 'Close', W({ next: 'Nothing changed' }))] },
        { label: 'From the members list', steps: [st('members', { overlay: 'rowmenu' }, 'A row’s … menu', 'The same items, and View profile.', null, null, D)] },
        { label: 'Restoring', steps: [
          st('members', { tab: 'removed' }, 'Removed tab', 'Removed members, and deleted accounts with no button.', 'Taps <b>Restore…</b> on Omar Haddad', 'Restore', D),
          st('members', { tab: 'removed', overlay: 'restore' }, 'Restore Omar Haddad?', 'Old positions, sign-ups and tasks don’t come back.', 'Taps <b>Restore</b>', null, W({ next: '“Restored. Omar Haddad can sign in again.”' }))] },
        { label: 'No one removed', steps: [st('members', { tab: 'removed', empty: true }, 'Empty', '“No one has been removed.”', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-delete', title: 'Deleting an account', who: ['Officer with “delete an account”'], ref: 'Members and access › Delete account; The last admin',
      intro: 'It can’t be undone, so the name has to be typed first. The name stays on past events, credit and payments. The chapter’s only admin gets the same refusal as removing.',
      lanes: [
        { label: 'The usual way', steps: [
          st('mprofile', { id: 'jl', overlay: 'menu' }, 'The … menu', null, 'Taps <b>Delete account…</b>', 'Delete account', D),
          st('mprofile', { id: 'jl', overlay: 'delete' }, 'Delete Jordan Lee’s account?', 'Delete account stays off until the name is typed.', 'Types <b>Jordan Lee</b>', null, D),
          st('mprofile', { id: 'jl', overlay: 'delete', typed: true }, 'Name typed', null, 'Taps <b>Delete account</b>', 'Delete account', D),
          st('members', { tab: 'removed', deleted: 'jl', toast: 'Account deleted.' }, 'Removed tab', '“Account deleted.” Listed with the Account deleted label and no Restore.', 'Opens the deleted account', null, D),
          st('mprofile', { deleted: true, id: 'jl' }, 'A deleted account', 'Initials, name and one line. Nothing else.', null, null, D)] },
        { label: 'The chapter’s only admin', steps: [
          st('mprofile', { id: 'df', overlay: 'menu' }, 'Diego Flores’s … menu', 'He’s the chapter’s only admin.', 'Taps <b>Delete account…</b>', 'Delete account', D),
          st('mprofile', { id: 'df', overlay: 'lastadmin-delete' }, 'Diego Flores can’t be deleted', 'The same refusal as removing. Make another member an admin in Permissions first.', 'Taps <b>Close</b>', 'Close', W({ next: 'Nothing changed' }))] }
      ] },
    { page: 'Officer work', id: 'off-reset', title: 'Resetting a member’s password', who: ['Officer with “force a password reset”', 'Member'], ref: 'Members and access › Force password reset',
      intro: 'Signs the member out everywhere and emails a link to set a new password. A member who signs in only with Google has no password to reset.',
      lanes: [
        { label: 'The usual way', steps: [
          st('mprofile', { id: 'jl', overlay: 'menu' }, 'The … menu', null, 'Taps <b>Force password reset…</b>', 'Force password reset', W({ id: 'rm' })),
          st('mprofile', { id: 'jl', overlay: 'reset' }, 'Reset Jordan Lee’s password?', 'Their current password stops working.', 'Taps <b>Reset password</b>; Jordan signs in with the old one', 'Reset password', D),
          st('reset-page', {}, 'Set a new password', 'Says an officer reset it and where the link went.', 'Taps <b>Send the link again</b>', 'Send the link again', M),
          st('reset-page', { sent: true }, 'Link sent again', 'Waits 60 seconds between sends.', null, null, M)] },
        { label: 'Their email bounces', from: 'rm', act: 'Taps <b>Force password reset…</b>', steps: [st('mprofile', { id: 'jl', overlay: 'reset-bounce' }, 'The link may not arrive', 'Fix their email first.', null, null, D)] },
        { label: 'They lost their phone and backup codes', from: 'rm', act: 'Checks it’s really them, taps <b>Reset two-step sign-in…</b>', steps: [st('mprofile', { id: 'jl', overlay: 'reset2' }, 'Reset Jordan Lee’s two-step sign-in?', 'Signs them out and turns off the old codes. HQ emails them.', null, null, D)] },
        { label: 'Signs in with Google only', steps: [st('mprofile', { id: 'jl', overlay: 'menu-google' }, 'Reset is off', '“Signs in with Google only.”', null, null, D)] }
      ] },
    { page: 'Officer work', id: 'off-signin-email', title: 'Changing a member’s sign-in email', who: ['Officer with “force a password reset”', 'Member'], ref: 'Members and access › Change sign-in email',
      intro: 'For when a school address stops working. Nothing changes until the member opens the link sent to the new address. The old address is told at once.',
      lanes: [
        { label: 'The usual way', steps: [
          st('mprofile', { id: 'jl', overlay: 'menu' }, 'The … menu', null, 'Taps <b>Change sign-in email…</b>', 'Change sign-in email', W({ id: 'em0' })),
          st('mprofile', { id: 'jl', overlay: 'email' }, 'Change Jordan Lee’s sign-in email', 'Says it changes once Jordan opens the link.', 'Types the new address, taps <b>Send link</b>', 'Send link', W({ id: 'em' })),
          st('mprofile', { id: 'jl', emailPending: true, toast: 'Link sent to jordan.lee@gmail.com.' }, 'Waiting for Jordan', 'Officers see “Changing to …” under the email.', 'Jordan opens the email', null, W({ id: 'ep' })),
          st('email-change-mail', { which: 'new' }, 'Email to the new address', 'The link works for 7 days.', 'Taps <b>Confirm email</b>', 'Confirm email', M),
          st('email-changed', {}, 'Email changed', null, 'Taps <b>Continue to HQ</b>', 'Continue to HQ', M)] },
        { label: 'The old address is told at once', from: 'ep', act: 'Sent with the link', steps: [st('email-change-mail', { which: 'old' }, 'Email to the old address', 'The new address is masked. No button.', null, null, M)] },
        { label: 'Another account uses that address', from: 'em', act: 'Taps <b>Send link</b>', steps: [st('mprofile', { id: 'jl', overlay: 'email-err' }, 'Address taken', '“Another HQ account uses that address.”', null, null, D)] },
        { label: 'Opened again while waiting', from: 'ep', act: 'Opens the dialog again', steps: [st('mprofile', { id: 'jl', emailPending: true, overlay: 'email-pending' }, 'Still waiting', 'Send it again, cancel the change, or enter a different address.', null, 'Send it again', D)] },
        { label: 'Google sign-in connected', from: 'em0', act: 'Taps <b>Change sign-in email…</b>', steps: [
          st('mprofile', { id: 'jl', overlay: 'email-google' }, 'Google is disconnected later', 'Only when Jordan opens the link.', 'Taps <b>Send link</b>', 'Send link', D),
          st('email-change-mail', { which: 'new-google' }, 'Email to the new address', 'Says confirming disconnects Google sign-in.', 'Taps <b>Confirm email</b>', 'Confirm email', { role: 'member', id: 'gm' }),
          st('email-changed', { which: 'done-google' }, 'Email changed', 'Google sign-in is disconnected.', null, null, M)] },
        { label: 'Signed in only with Google', from: 'gm', act: 'Taps <b>Confirm email</b>; Jordan had no password', steps: [st('email-changed', { which: 'setpw' }, 'Set a password', 'There’s no password yet, so they set one.', null, 'Set password', M)] },
        { label: 'The link is over 7 days old', from: 'ep', act: 'Jordan opens it late', steps: [st('email-changed', { which: 'expired' }, 'This link has expired', 'They still sign in with the old address.', null, null, M)] },
        { label: 'From Edit profile', steps: [st('mprofile-edit', {}, 'Edit Jordan Lee’s profile', 'Email is read only.', 'Taps <b>Change sign-in email</b>', 'Change sign-in email', W({ next: 'The same dialog' }))] }
      ] }
  ]);
})();
