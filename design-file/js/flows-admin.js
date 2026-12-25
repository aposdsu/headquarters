/* Flows: chapter settings, groups and positions, permissions, what testers see, the audit log and the system admin's
   pages, drawn from the real screens (DESIGN.md › Layout). The setup checklist and granting a role are in flows.js.
   Every name, number and date is placeholder data. */
(function () {
  var st = window.FLOWS.st, M = window.FLOWS.M, U = window.U;
  var D = { size: 'desktop' };
  function d(id) { return { size: 'desktop', id: id }; }
  var SA = { size: 'desktop', role: 'sysadmin' };
  function sa(id) { return { size: 'desktop', role: 'sysadmin', id: id }; }
  function mid(id) { return { role: 'member', id: id }; }
  function end(o, text) { var x = {}; for (var k in o) x[k] = o[k]; x.next = text; return x; }
  // A dialog's button that has the same name as a button on the page behind it: ring the dialog's (the last match).
  var DL = { size: 'desktop', hitLast: true }, SAL = { size: 'desktop', role: 'sysadmin', hitLast: true };
  function at(o, px) { var x = {}; for (var k in o) x[k] = o[k]; x.scroll = px; return x; }

  window.FLOWS.add([
    /* ---------- Chapter settings ---------- */
    { page: 'Chapter and system admin', id: 'adm-general', title: 'Changing the chapter’s name and logo', who: ['Admin'], ref: 'Chapter settings › General',
      intro: 'The gear opens Settings, and General is the first group under Chapter. The name and logo change the app bar at once, after Save changes.',
      lanes: [
        { label: 'Uploading a logo', steps: [
          st('chapter', {}, 'Settings › General', 'The letter mark shows until a logo is uploaded.', 'Taps <b>Upload logo</b>, chooses a PNG', 'Upload logo', d('gen')),
          st('ch-general', { logo: 'uploading' }, 'Uploading', 'Save changes waits until the upload ends.', null, null, D),
          st('ch-general', { logo: 'uploaded' }, 'A logo uploaded', 'Kept as a 512-pixel PNG.', 'Taps <b>Save changes</b>', 'Save changes', end(at(d('up'), 120), '“Saved.” The app bar changes at once.'))] },
        { label: 'Not a PNG', from: 'gen', act: 'Chooses a JPG', steps: [st('ch-general', { logo: 'notpng' }, 'Choose a PNG file', 'PNGs keep the logo’s transparent background.', null, null, D)] },
        { label: 'Smaller than 512 × 512', from: 'gen', act: 'Chooses a small PNG', steps: [st('ch-general', { logo: 'small' }, 'Logo too small', '“This logo is 300 × 300 pixels.”', null, null, D)] },
        { label: 'Not square', from: 'gen', act: 'Chooses a wide PNG', steps: [st('ch-general', { logo: 'notsquare' }, 'Fitted inside the square', 'HQ says so under the preview.', null, null, D)] },
        { label: 'Name too long, or a wrong color', from: 'gen', act: 'Taps <b>Save changes</b>', steps: [st('ch-general', { nameErr: 'long', badColor: true }, 'Two field errors', 'At most 24 characters; a color like #003087.', null, null, D)] },
        { label: 'Removing the logo', from: 'up', act: 'Taps <b>Remove logo</b>', steps: [st('ch-general', { logo: 'uploaded', overlay: 'rmlogo' }, 'Remove the logo?', 'The app shows the letter mark until another is uploaded.', 'Taps <b>Remove logo</b>', 'Remove logo', DL), st('ch-general', {}, 'The letter mark', null, null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-links', title: 'Changing the menu', who: ['Admin'], ref: 'Chapter settings › Menu',
      intro: 'Which pages everyone’s menu shows, in what order, and the chapter’s own links (decided 2026-12-06; groups, Kingsley 2026-12-08). Pages move and hide within their group: Your pages, Chapter, Officer. Home is always first; on phones this group is the tabs at the bottom. Each change saves on its own.',
      lanes: [
        { label: 'Hiding a page', steps: [
          st('ch-menu', {}, 'Menu', 'Your pages, Chapter, Officer, then Links.', 'Turns off <b>Show</b> for Leaderboards', 'Show', Object.assign({}, d('mn'), { hitN: 5 })),
          st('ch-menu', { hidden: 'leaderboards', toast: U.toast('Hidden from the menu.') }, 'Hidden', 'Gone from every menu. Its page still opens from a link or a notification.', null, null, D)] },
        { label: 'Moving a page', from: 'mn', act: 'Taps <b>…</b> on What I owe', steps: [
          st('ch-menu', { menu: 'owe' }, 'A page’s menu', 'Dragging the handle moves it too.', 'Taps <b>Move up</b>', 'Move up', D),
          st('ch-menu', { order: 'events.owe.tasks', toast: U.toast('Moved.') }, 'Moved', 'What I owe is the second phone tab now.', null, null, D)] },
        { label: 'On a phone', steps: [st('ch-menu', {}, 'Menu', '“Phone tab” marks the pages after Home. Membership and Groups and positions can move but not hide.', null, null, null)] },
        { label: 'Adding a link', steps: [
          st('ch-menu', {}, 'The Links box', 'Under the pages. Links open in a new tab.', 'Taps <b>Add link</b>', 'Add link', { size: 'desktop', id: 'ln', scroll: 860 }),
          st('ch-menu', { overlay: 'add' }, 'Add a link', 'A name as it shows in the menu, and an address.', 'Types Instagram and its address, taps <b>Add link</b>', 'Add link', { size: 'desktop', id: 'add', hitLast: true }),
          st('ch-menu', { added: true, toast: U.toast('Link added. Members see it in their menu.') }, 'Added', 'Instagram is last in the list.', null, null, { size: 'desktop', scroll: 860 })] },
        { label: 'An address without https://', from: 'add', act: 'Taps <b>Add link</b>', steps: [st('ch-menu', { overlay: 'add', err: 'url' }, 'Address refused', '“Enter an address that starts with https:// or http://.”', null, null, D)] },
        { label: 'A name over 30 characters', from: 'add', act: 'Taps <b>Add link</b>', steps: [st('ch-menu', { overlay: 'add', err: 'long' }, 'Name too long', null, null, null, D)] },
        { label: 'Editing or moving a link', from: 'ln', act: 'Taps a link’s <b>…</b>', steps: [
          st('ch-menu', { overlay: 'menu' }, 'A link’s menu', 'Move up and Move down save at once: “Moved.”', 'Taps <b>Edit</b>', 'Edit', { size: 'desktop', id: 'lm', scroll: 860, hitLast: true }),
          st('ch-menu', { overlay: 'edit' }, 'Edit link', null, 'Taps <b>Save link</b>', 'Save link', DL),
          st('ch-menu', { toast: U.toast('Saved.') }, 'Saved', '“Saved.”', null, null, D)] },
        { label: 'Removing a link', from: 'lm', act: 'Taps <b>Remove…</b>', steps: [st('ch-menu', { overlay: 'remove' }, 'Remove Discord from the menu?', 'Members stop seeing it in their menu.', 'Taps <b>Remove link</b>', 'Remove link', D), st('ch-menu', { removed: true, toast: U.toast('Removed.') }, 'Removed', 'Discord is off the list.', null, null, { size: 'desktop', scroll: 860 })] },
        { label: 'No links yet', steps: [st('ch-menu', { empty: true }, 'No links yet', 'The menu has no Links group while there are none.', 'Taps <b>Add link</b>', 'Add link', { size: 'desktop', scroll: 860 }), st('ch-menu', { empty: true, overlay: 'add' }, 'Add a link', null, null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-term-new', title: 'Adding a term and making it current', who: ['Admin'], ref: 'Chapter settings › Terms',
      intro: 'One term is current. Requirements use it, and so does everything else between terms. Officers have their permissions from a term’s first day to its last, unless a hand-over moves them sooner.',
      lanes: [
        { label: 'The usual way', steps: [
          st('ch-terms', { noNext: true }, 'Terms', 'Newest first. The current term has the Current label.', 'Taps <b>New term</b>', 'New term', D),
          st('ch-term', { mode: 'new' }, 'New term', 'Name, first day and last day.', 'Fills in Fall 2027, taps <b>Create term</b>', 'Create term', d('tn')),
          st('ch-start', { toast: U.toast('Created Fall 2027.') }, 'What carries over to Fall 2027', 'It opens by itself. Everyone who’s staying is ticked.', 'Unticks anyone leaving, taps <b>Save choices</b>', 'Save choices', D),
          st('ch-terms', { reviewed: true, toast: U.toast('Saved. Fall 2027 starts with these on Aug 24.') }, 'Saved', 'Fall 2027 starts by itself on its first day.', 'Taps the new term', 'Fall 2027', D),
          st('ch-term', { reviewed: true }, 'Fall 2027', 'Not current yet. To move requirements early, someone can make it current.', 'Ticks <b>This is the current term</b>', 'This is the current term', D),
          st('ch-term', { reviewed: true, overlay: 'current' }, 'Make Fall 2027 the current term?', 'Spring 2027 stops being current.', 'Taps <b>Make current</b>', 'Make current', D),
          st('ch-start', { moved: true }, 'Requirements have moved', 'What carries over shows them as done. The rest waits for the first day.', null, null, D)] },
        { label: 'Last day before the first', from: 'tn', act: 'Taps <b>Create term</b>', steps: [st('ch-term', { mode: 'new', err: 'dates' }, 'Dates refused', '“Enter a last day after the first day.”', null, null, D)] },
        { label: 'The dates overlap another term', from: 'tn', act: 'Taps <b>Create term</b>', steps: [st('ch-term', { mode: 'new', err: 'overlap' }, 'Overlaps Spring 2027', 'Names the other term and its dates.', null, null, D)] },
        { label: 'The name is taken', from: 'tn', act: 'Taps <b>Create term</b>', steps: [st('ch-term', { mode: 'new', err: 'name' }, 'Name taken', '“There’s already a term called Spring 2027.”', null, null, D)] },
        { label: 'Nobody reviews it', steps: [
          st('ch-terms', { near: true }, '14 days before', 'Terms says so, and people with “Change chapter settings” get a notification and an email. Again 3 days before.', 'Nobody opens it. The first day comes', null, D),
          st('ch-start', { done: 'unreviewed' }, 'Started without a review', 'Last term’s officers carry on, and the same people are told to check who holds what.', null, null, D)] },
        { label: 'No terms yet', steps: [st('ch-terms', { empty: true }, 'No terms yet', 'Add the term you’re in now, then make it current.', 'Taps <b>New term</b>', 'New term', D), st('ch-term', { mode: 'new' }, 'New term', null, null, null, D)] },
        { label: 'No term is current', steps: [st('ch-terms', { nocurrent: true }, 'No current term', 'A flash asks for the term you’re in to be made current.', 'Taps the term it is now', 'Spring 2027', D), st('ch-term', { notcur: true, first: true }, 'Spring 2027', 'They tick “This is the current term”. No other term is current, so it saves without asking.', 'Taps <b>Save changes</b>', 'Save changes', D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-term-edit', title: 'Changing or deleting a term', who: ['Admin', 'Officer with “change term dates”'], ref: 'Chapter settings › Terms',
      intro: 'A change that reaches everyone confirms first. A term with records, or the current term, can’t be deleted.',
      lanes: [
        { label: 'Moving the current term’s last day', steps: [
          st('ch-terms', {}, 'Terms', null, 'Taps <b>Spring 2027</b>', 'Spring 2027', D),
          st('ch-term', { cur: true }, 'Spring 2027', 'No Delete term…: “The current term can’t be deleted.”', 'Changes the last day, taps <b>Save changes</b>', 'Save changes', D),
          st('ch-term', { cur: true, overlay: 'lastday' }, 'Change Spring 2027’s last day to May 8?', 'When officers’ permissions end, and that only admins have theirs until the next term starts.', 'Taps <b>Change last day</b>', 'Change last day', D)] },
        { label: 'Dates that leave today out', steps: [st('ch-term', { cur: true, overlay: 'outside' }, 'Spring 2027 won’t include today', 'Officers lose their permissions as soon as it’s saved.', null, 'Change dates', D)] },
        { label: 'Someone who can change only the dates', steps: [st('ch-term', { cur: true, datesOnly: true, only: ['Terms'] }, 'Dates only', 'An officer with only “Change term dates”: under Chapter, Settings shows them just Terms, and the name and the current checkbox are disabled.', null, null, { size: 'desktop', role: 'officer-only' })] },
        { label: 'Deleting a term nobody used', steps: [
          st('ch-term', {}, 'Fall 2027', null, 'Taps <b>Delete term…</b>', 'Delete term…', d('del')),
          st('ch-term', { overlay: 'delete' }, 'Delete Fall 2027?', '“It has no records yet.”', 'Taps <b>Delete term</b>', 'Delete term', DL),
          st('ch-terms', { noNext: true, toast: U.toast('Deleted.') }, 'Deleted', 'Fall 2027 is off the list.', null, null, D)] },
        { label: 'Records belong to it', from: 'del', act: 'Taps <b>Delete term…</b>', steps: [st('ch-term', { overlay: 'refuse' }, 'Fall 2027 can’t be deleted', 'Lists its records with counts. Only a Close button.', null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-types', title: 'Account types and what they build on', who: ['Admin'], ref: 'Chapter settings › Account types',
      intro: 'A type that builds on another also gets every role given to that type. The order of the list is the order of the tabs in Members.',
      lanes: [
        { label: 'Adding a type', steps: [
          st('ch-types', {}, 'Account types', 'A table: what each builds on, its place in the graduation order and its members this term. Graduation order sits under it.', 'Taps <b>New account type</b>', 'New account type', d('tyl')),
          st('ch-type', { mode: 'new' }, 'New account type', 'Name, name for more than one, and Builds on.', 'Names it Honorary, taps <b>Create account type</b>', 'Create account type', d('tyn')),
          st('ch-types', { added: true, toast: U.toast('Account type created.') }, 'Created', 'Honorary is last in the list.', null, null, d('tyh'))] },
        { label: 'The name is taken', from: 'tyn', act: 'Taps <b>Create account type</b>', steps: [st('ch-type', { mode: 'new', err: 'name' }, 'Name taken', '“There’s already an account type called Active.”', null, null, D)] },
        { label: 'Editing a type', from: 'tyl', act: 'Taps <b>Active</b>', steps: [
          st('ch-type', {}, 'Active, building on Potential New Member', 'The line under Builds on lists the whole chain.', 'Taps <b>Save changes</b>', 'Save changes', d('tye')),
          st('ch-types', { toast: U.toast('Saved.') }, 'Saved', '“Saved.”', null, null, D)] },
        { label: 'A loop', from: 'tyl', act: 'Opens <b>Potential New Member</b>', steps: [
          st('ch-type', { id: 'pledge' }, 'Potential New Member, building on nothing', null, 'Picks Active in Builds on, taps <b>Save changes</b>', 'Save changes', D),
          st('ch-type', { id: 'pledge', err: 'loop' }, 'A loop is refused', 'Active builds on Potential New Member already. Choose another type.', null, null, D)] },
        { label: 'Members have it this term', from: 'tyl', act: 'Opens <b>Associate</b>', steps: [
          st('ch-type', { id: 'associate' }, 'Associate', null, 'Taps <b>Delete account type…</b>', 'Delete account type…', D),
          st('ch-type', { id: 'associate', overlay: 'refuse' }, 'Associate can’t be deleted', '3 members have it this term. Give them another status first.', 'Taps <b>See them in Members</b>', 'See them in Members', end(D, 'Members opens.'))] },
        { label: 'Another type builds on it', from: 'tyl', act: 'Opens <b>Potential New Member</b>', steps: [
          st('ch-type', { id: 'pledge' }, 'Potential New Member', null, 'Taps <b>Delete account type…</b>', 'Delete account type…', D),
          st('ch-type', { id: 'pledge', overlay: 'builds' }, 'Potential New Member can’t be deleted', 'Active and Associate build on Potential New Member. Change them first.', null, null, D)] },
        { label: 'Nobody has it this term', from: 'tyh', act: 'Opens <b>Honorary</b>', steps: [
          st('ch-type', { id: 'honorary' }, 'Honorary', 'No members have it this term.', 'Taps <b>Delete account type…</b>', 'Delete account type…', D),
          st('ch-type', { id: 'honorary', overlay: 'delete' }, 'Delete Honorary?', 'Members who had it in past terms keep it in those terms’ records.', 'Taps <b>Delete account type</b>', 'Delete account type', DL)] },
        { label: 'Moving or deleting from the list', from: 'tyl', act: 'Taps <b>…</b> on Active', steps: [
          st('ch-types', { menu: 'active' }, 'A type’s menu', 'Edit, Move up, Move down and Delete…. Moving saves at once.', 'Taps <b>Delete…</b>', 'Delete…', D),
          st('ch-types', { overlay: 'delete', del: 'active' }, 'Active can’t be deleted', 'Half active, Leave of absence and Bad standing build on it.', null, null, D)] },
        { label: 'On a phone', steps: [
          st('ch-types', { added: true }, 'Account types', 'One row per type, New account type under the box.', 'Taps <b>…</b> on Honorary', 'More for Honorary'),
          st('ch-types', { added: true, menu: 'honorary' }, 'Its menu', null, 'Taps <b>Delete…</b>', 'Delete…', { scroll: 240 }),
          st('ch-types', { added: true, overlay: 'delete', del: 'honorary' }, 'Delete Honorary?', 'Nobody has it this term.', 'Taps <b>Delete account type</b>', 'Delete account type', { hitLast: true }),
          st('ch-types', { added: true, deleted: 'honorary', toast: U.toast('Deleted.') }, 'Deleted', null, null, null)] },
        { label: 'No account types yet', steps: [st('ch-types', { empty: true }, 'No account types yet', 'Like Potential New Member, Active and Alumni.', 'Taps <b>New account type</b>', 'New account type', D), st('ch-type', { mode: 'new' }, 'New account type', null, null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-fields', title: 'Profile fields', who: ['Admin'], ref: 'Members and access › Profile fields',
      intro: 'Profiles show these fields in this order. The first seven are built into HQ and can’t be moved or deleted; the chapter adds its own after them.',
      lanes: [
        { label: 'Adding a field', steps: [
          st('profile-fields', {}, 'Profile fields', 'Each row: the kind, who sees it, who decides that, and who edits it.', 'Taps <b>Add field</b>', 'Add field', d('pf')),
          st('profile-field', { id: 'new' }, 'New field', 'Name, kind, who can see it, who decides, who edits it, and whether onboarding asks for it.', 'Names it, taps <b>Add field</b>', 'Add field', d('pfn')),
          st('profile-fields', { toast: 'Saved.', added: true }, 'Added', '“Saved.” The new field, T-shirt size, goes last.', null, null, D)] },
        { label: 'No name', from: 'pfn', act: 'Taps <b>Add field</b> with the name empty', steps: [st('profile-field', { id: 'new', err: true }, 'Refused', '“Give the field a name.”', null, null, D)] },
        { label: 'Editing a chapter field', from: 'pf', act: 'Taps the Major row', steps: [
          st('profile-field', { id: 'major' }, 'Major', 'Who sees it, who edits it, and whether onboarding asks for it.', 'Taps <b>Save field</b>', 'Save field', d('pfm')),
          st('profile-fields', { toast: 'Saved.' }, 'Saved', '“Saved.”', null, null, D)] },
        { label: 'A choice from a list', from: 'pfm', act: 'Picks <b>Choice from a list</b> in Kind', steps: [st('profile-field', { id: 'major', choice: true }, 'Options', 'One field per option, and Add option.', null, null, D)] },
        { label: 'Visibility', from: 'pfm', act: 'Opens <b>Visibility</b>', steps: [
          st('profile-field', { id: 'major', seeOpen: true }, 'The list', 'Every member, Only some people…, Officers, Private.', 'Picks <b>Only some people…</b>', 'Only some people', D),
          st('profile-field', { id: 'major', see: 'some' }, 'The picker', 'Account types, groups and positions. Officers who manage members always see every field.', null, null, D)] },
        { label: 'A built-in field', from: 'pf', act: 'Taps <b>Birth year</b>', steps: [st('profile-field', { id: 'birth' }, 'Birth year', 'Its name and kind are read only, and it can’t be deleted. Private, and each member chooses.', null, null, D)] },
        { label: 'A field the chapter decides', from: 'pf', act: 'Taps <b>Contact phone</b>', steps: [st('profile-field', { id: 'phone' }, 'Contact phone', 'Every member sees it and the chapter decides, so Members works as the chapter’s directory.', null, null, D)] },
        { label: 'The member’s view', steps: [
          st('profile-edit', {}, 'Edit profile', 'A field the chapter decides says so. One each member chooses for has its own select.', 'Taps <b>Officers</b> under Birthday', 'Officers', { scroll: 1040 }),
          st('profile-edit', { eye: 'birthday' }, 'Who can see your birthday', '“Officers who manage members can see everything here.”', 'Keeps <b>Officers</b>, saves', null, { scroll: 1040 }),
          st('profile', { id: 'ak' }, 'Your profile', 'A field others can’t see has an eye that says who can.', null, null, { scroll: 260 })] },
        { label: 'Deleting a field', from: 'pf', act: 'Taps the <b>…</b> on Major', steps: [
          st('profile-fields', { overlay: 'fieldmenu' }, 'A field’s menu', 'Move up and Move down save at once.', 'Taps <b>Delete field…</b>', 'Delete field…', { size: 'desktop', scroll: 300 }),
          st('profile-fields', { overlay: 'delete' }, 'Delete the Major field?', 'The answers 48 members gave are deleted.', 'Taps <b>Delete field</b>', 'Delete field', D),
          st('profile-fields', { toast: 'Field deleted.', deleted: true }, 'Deleted', '“Field deleted.” Major is gone.', null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-checkin-money', title: 'Check-in and money settings', who: ['Admin'], ref: 'Chapter settings; Check-in › Settings; The chapter store',
      intro: 'On a phone, Settings lists its groups under You and Chapter, with a summary line each. A group shows only to people who can change something in it.',
      lanes: [
        { label: 'Check-in', steps: [
          st('chapter', {}, 'Settings', 'The Chapter groups, in order.', 'Taps <b>Check-in</b>', 'Check-in', { id: 'ch', scroll: 420 }),
          st('chapter-group', { group: 'Check-in' }, 'Check-in', 'Ways to check in, and how near counts (about 800 feet to start).', 'Taps <b>Save changes</b>', 'Save changes', { next: '“Saved.”' })] },
        { label: 'Money', from: 'ch', act: 'Taps <b>Money</b>', steps: [
          st('ch-money', {}, 'Money', 'The chapter’s Venmo account. Without one, store orders say to pay the Treasurer the way the chapter asks.', 'Taps <b>Save changes</b>', 'Save changes', { next: '“Saved.”' })] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-google', title: 'When Google ends HQ’s access', who: ['Admin', 'System admin'], ref: 'HQ’s Google accounts',
      intro: 'HQ sends email, keeps calendars and uploads files as three of the chapter’s Google accounts. They’re set up outside the app. When Google ends access, admins see a warning on every page, and the System page tells the system admin what to run.',
      lanes: [
        { label: 'The sending account', steps: [
          st('google-warn', { which: 'send' }, 'The admins’ warning', 'On every page, for admins. Never sent by email.', null, null, D),
          st('sam', { page: 'system', rs: { system: { ok: true, gbroken: true } } }, 'System page', 'Names the command to run and the setting to change.', 'Runs the command, saves the new value on Vercel and redeploys', null, at(SA, 600)),
          st('sam', { page: 'system', rs: { system: { ok: true } } }, 'Connected', 'Opening the page tries the new access. The waiting emails go out.', null, null, at(SA, 600))] },
        { label: 'The calendar account', steps: [st('google-warn', { which: 'cal' }, 'HQ can’t update calendars', '5 changes are waiting.', null, null, D)] },
        { label: 'The sending and calendar accounts', steps: [st('google-warn', { which: 'both' }, 'HQ lost its Google connection', null, null, null, D)] },
        { label: 'An admin given the System page', steps: [st('system', { ok: true, member: true, gbroken: true }, 'System page, for an admin', 'The row says the system admin can fix it.', null, null, at(D, 600))] }
      ] },

    /* ---------- Groups, positions and permissions ---------- */
    { page: 'Chapter and system admin', id: 'adm-groups', title: 'Groups and the executive board', who: ['Admin', 'Officer with “manage groups and positions”'], ref: 'Groups, positions and permissions › Groups and positions',
      intro: 'Holders of the executive board’s positions this term are officers. Only one group is the executive board, groups don’t nest, and HQ never reads anything into a name.',
      lanes: [
        { label: 'Adding a group', steps: [
          st('groups', {}, 'Groups and positions', 'Holders shown for Spring 2027.', 'Taps <b>New group</b>', 'New group', D),
          st('groups', { overlay: 'group-form' }, 'New group', 'A name, and whether it’s the executive board.', 'Names it Alumni Relations Committee, taps <b>Create group</b>', 'Create group', D),
          st('groups', { added: true, toast: U.toast('Created Alumni Relations Committee.') }, 'Created', 'The new group is last, with no positions yet.', null, null, D)] },
        { label: 'A committee’s page', steps: [st('group', { id: 'service' }, 'A committee', '“Its positions don’t make anyone an officer.”', null, null, d('gs'))] },
        { label: 'Adding a position', steps: [
          st('group', { id: 'exec' }, 'The executive board', 'No Delete group while it’s marked.', 'Taps <b>New position</b>', 'New position', D),
          st('group', { id: 'exec', overlay: 'new-position' }, 'New position', 'One field: Name.', 'Taps <b>Add position</b>', 'Add position', end(D, 'The new position’s page opens.'))] },
        { label: 'Another group becomes the executive board', from: 'gs', act: 'Taps <b>Edit group</b>', steps: [
          st('group', { id: 'service', overlay: 'edit', execOn: true }, 'Ticks “This is the executive board”', null, 'Taps <b>Save changes</b>', 'Save changes', D),
          st('group', { id: 'service', overlay: 'exec' }, 'Who’s affected', '8 people stop being officers and 4 become officers.', 'Taps <b>Make it the executive board</b>', 'Make it the executive board', D)] },
        { label: 'Deleting a committee', from: 'gs', act: 'Taps <b>Delete group…</b>', steps: [st('group', { id: 'service', overlay: 'delete' }, 'Delete Service Committee?', 'Its positions go with it. Past terms’ records keep them.', 'Taps <b>Delete group</b>', 'Delete group', DL)] },
        { label: 'No executive board marked', steps: [st('groups', { noExec: true }, 'Nobody is an officer yet', 'The flash opens the first group’s form.', 'Taps <b>Choose a group</b>', 'Choose a group', D)] },
        { label: 'No groups yet', steps: [st('groups', { empty: true }, 'No groups yet', null, 'Taps <b>New group</b>', 'New group', D), st('groups', { empty: true, overlay: 'group-form' }, 'New group', null, null, null, D)] },
        { label: 'The page didn’t load', steps: [st('groups', { failed: true }, 'Failed to load', null, 'Taps <b>Try again</b>', 'Try again', D), st('groups', { loading: true }, 'Loading', null, null, null, D), st('groups', {}, 'Loaded', null, null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-position', title: 'A position: holders, account and overrides', who: ['Admin'], ref: 'Groups, positions and permissions › A position’s page',
      intro: 'A position’s page holds this term’s and next term’s holders, the hand-over, the position’s shared Google account and what the position can do. Nothing waits for approval.',
      lanes: [
        { label: 'Opening a position', steps: [
          st('groups', {}, 'Groups and positions', null, 'Taps <b>Executive Board</b>', 'Executive Board', D),
          st('group', { id: 'exec' }, 'Executive Board', null, 'Taps <b>Treasurer</b>', 'Treasurer', D),
          st('position', {}, 'Treasurer', 'Holders both terms, the hand-over, the account, roles and overrides.', null, null, d('po'))] },
        { label: 'Removing a holder', from: 'po', act: 'Taps the x by Maya Chen', steps: [st('position', { overlay: 'remove-holder' }, 'Remove Maya Chen from Treasurer?', 'What she loses now, and that her profile no longer shows it.', 'Taps <b>Remove</b>', 'Remove', DL)] },
        { label: 'Changing the position account', from: 'po', act: 'Taps <b>Change</b>', steps: [
          st('position', { overlay: 'account' }, 'Position account', 'An address in the chapter’s Google Workspace.', 'Types a Gmail address, taps <b>Save</b>', 'Save', D),
          st('position', { overlay: 'account-err' }, 'Outside the Workspace', '“Use an @aposdsu.org address.”', null, null, D)] },
        { label: 'Adding an override', from: 'po', act: 'Taps <b>Add an override</b>', steps: [
          st('position', { overlay: 'override' }, 'Add an override', 'A permission, and whether it adds or takes away.', 'Chooses both', null, d('ov')),
          st('position', { overlay: 'override-chosen' }, 'Both chosen', 'Says what changes for the position’s holders.', 'Taps <b>Add override</b>', 'Add override', D)] },
        { label: 'Nothing chosen', from: 'ov', act: 'Taps <b>Add override</b>', steps: [st('position', { overlay: 'override-err' }, 'Refused', '“Choose a permission.” “Choose whether it adds or takes away.”', null, null, D)] },
        { label: 'The override would leave nobody to change permissions', from: 'po', act: 'Takes away <b>Change permissions</b>', steps: [st('position', { overlay: 'override-last' }, 'Refused', '“Make someone else an admin first.”', null, null, D)] },
        { label: 'Deleting the position', from: 'po', act: 'Taps <b>Delete position…</b>', steps: [st('position', { overlay: 'delete' }, 'Delete Treasurer?', 'Lists its holders, grants and overrides.', 'Taps <b>Delete position</b>', 'Delete position', DL)] },
        { label: 'No one next term, no account', steps: [st('position', { next: 'none', account: 'none', overrides: 'none' }, 'Empty boxes', null, 'Taps <b>Set an account</b>', 'Set an account', D)] },
        { label: 'Next term isn’t set up yet', steps: [st('position', { next: 'noterm', handover: 'none' }, 'No Fall 2027', null, 'Taps <b>Add it in Settings, under Terms</b>', 'Add it in Settings', D), st('ch-terms', {}, 'Terms', null, null, null, D)] },
        { label: 'Transitions switched off', steps: [st('position', { transitions: 'off' }, 'No hand-over', 'Next term’s holders start on Aug 24; this term’s keep theirs until May 14.', null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-handover', title: 'Handing a position over to next term', who: ['Incoming holder', 'Outgoing holder', 'Admin'], ref: 'Groups, positions and permissions › The hand-over task',
      intro: 'Adding next term’s holders puts a hand-over task on both terms’ holders’ lists. The incoming holder takes over the position account first; when both sides tick it off, the permissions move.',
      lanes: [
        { label: 'The incoming holder', steps: [
          st('handover', { who: 'incoming', steps: 2 }, 'Account steps half done', 'Tick off my part waits: “Finish the account steps first.”', 'Ticks the last two steps as each is done', null, { role: 'member', scroll: 360 }),
          st('handover', { who: 'incoming', steps: 4, out: true }, 'Steps done, outgoing ticked', null, 'Taps <b>Tick off my part</b>', 'Tick off my part', M),
          st('handover', { who: 'incoming', done: true }, 'Hand-over done', 'Grace Liu has Treasurer’s permissions now. Maya Chen’s have ended.', null, null, M)] },
        { label: 'The outgoing holder ticks first', steps: [st('handover', { who: 'outgoing', mine: true }, 'Waiting', '“You ticked it off. Waiting for Grace Liu.”', null, null, M)] },
        { label: 'A position with no account', steps: [st('handover', { who: 'incoming', noAccount: true }, 'No account steps', 'Only the tick-off box.', 'Taps <b>Tick off my part</b>', 'Tick off my part', M)] },
        { label: 'An admin completes it for them', steps: [
          st('position', {}, 'Treasurer', 'The hand-over box: In progress.', 'Taps <b>Open the hand-over task</b>', 'Open the hand-over task', at(D, 380)),
          st('handover', { who: 'admin' }, 'The task, for an admin', null, 'Taps <b>Complete it for them</b>', 'Complete it for them', D),
          st('handover', { who: 'admin', overlay: 'complete' }, 'Complete the hand-over without Maya Chen?', 'Warns when the account steps aren’t done. Recorded in the audit log.', 'Taps <b>Complete hand-over</b>', 'Complete hand-over', D),
          st('handover', { who: 'incoming', done: true }, 'Done', null, null, null, D)] },
        { label: 'The term ended first', steps: [st('handover', { who: 'outgoing', ended: true }, 'Closed', 'Maya Chen’s permissions ended on May 14; Grace Liu’s start on Aug 24.', null, null, M)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-where', title: 'Permission sources', who: ['Admin', 'Member'], ref: 'Groups, positions and permissions › Where someone’s permissions come from',
      intro: 'Every permission someone holds today, with each source written the same way everywhere. Ended grants and next term’s permissions aren’t listed.',
      lanes: [
        { label: 'An admin looks someone up', steps: [
          st('permissions', { tab: 'roles' }, 'Permissions', '“See where someone’s permissions come from” sits above the tabs.', 'Picks Alex Kim in the look-up field (not ringed: it’s a search field, not a button)', null, D),
          st('my-permissions', { own: false }, 'Alex Kim’s permissions', 'Sources under each one; a Taken away box for overrides.', null, null, d('mp'))] },
        { label: 'Nothing beyond every member', from: 'mp', act: 'Looks up Liam Patel', steps: [st('my-permissions', { own: false, empty: true }, 'Nothing beyond every member', 'No button.', null, null, D)] },
        { label: 'A member checks their own', steps: [
          st('my-permissions', {}, 'Your permissions', 'From Permissions in the facts box of their own profile.', 'Types “refund” in Search permissions', null, M),
          st('my-permissions', { q: 'refund' }, 'No match', null, 'Taps <b>Clear search</b>', 'Clear search', { role: 'member', hitLast: true }),
          st('my-permissions', {}, 'Your permissions', null, null, null, M)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-roles', title: 'Making, changing or deleting a role', who: ['Admin', 'Officer with “change permissions”'], ref: 'Groups, positions and permissions › A role’s page',
      intro: 'A role is a set of permissions. A change reaches everyone it’s granted to on their next action, so saving a granted role says who it reaches first.',
      lanes: [
        { label: 'Changing a role', steps: [
          st('permissions', { tab: 'roles' }, 'Roles', 'The built-in Admin role first.', 'Taps <b>Event organiser</b>', 'Event organiser', d('rl')),
          st('role', { id: 'organiser' }, 'Event organiser', 'Name, the permissions by heading, and who it’s granted to.', 'Changes permissions, taps <b>Save changes</b>', 'Save changes', { size: 'desktop', id: 'ro', scroll: 1000 }),
          st('role', { id: 'organiser', overlay: 'save' }, 'Save changes to Event organiser?', 'Granted 3 times this term, covering 10 people. Lists what it adds and takes away.', 'Taps <b>Save changes</b>', 'Save changes', end(DL, '“Saved Event organiser.”'))] },
        { label: 'A new role', from: 'rl', act: 'Taps <b>New role</b>', steps: [
          st('role', { id: 'new' }, 'New role', 'A name, and at least one permission.', 'Fills it in, taps <b>Create role</b>', 'Create role', end({ size: 'desktop', id: 'rn', scroll: 600 }, 'The role is created.'))] },
        { label: 'Saved empty', from: 'rn', act: 'Taps <b>Create role</b> with nothing filled in', steps: [st('role', { id: 'new', errors: true }, 'Refused', '“Give the role a name.” “Choose at least one permission.”', null, null, D)] },
        { label: 'Deleting a role', from: 'ro', act: 'Taps <b>Delete role…</b>', steps: [st('role', { id: 'organiser', overlay: 'delete' }, 'Delete Event organiser?', 'Its 3 grants go with it.', 'Taps <b>Delete role</b>', 'Delete role', DL)] },
        { label: 'The admin role', from: 'rl', act: 'Taps <b>Admin</b>', steps: [
          st('role', { id: 'admin' }, 'Admin', 'Built in, with no form. Given by name, with no term.', 'Taps <b>Go to Admins</b>', 'Go to Admins', D),
          st('permissions', { tab: 'admins' }, 'Admins', null, null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-grants', title: 'Grants: refused and removed', who: ['Admin', 'Officer with “change permissions”'], ref: 'Groups, positions and permissions › Grant a role',
      intro: 'A grant gives a role to a group, position, account type or one member for one term. Granting is drawn in “Giving someone a permission”, earlier on this page; these are the other conditions.',
      lanes: [
        { label: 'Removing a grant', steps: [
          st('permissions', { tab: 'grants' }, 'Grants', 'This term’s grants.', 'Taps the x on Event organiser’s grant to Executive Board', 'Remove grant: Event organiser to Executive Board', D),
          st('permissions', { tab: 'grants', overlay: 'remove-grant' }, 'Remove this grant?', 'The 9 people it covers lose its permissions, unless another grant gives the same ones.', 'Taps <b>Remove grant</b>', 'Remove grant', DL)] },
        { label: 'A term with no grants', steps: [st('permissions', { tab: 'grants', term: 'Fall 2027' }, 'No grants in Fall 2027', null, null, null, D)] },
        { label: 'Nothing chosen', steps: [st('grant-form', { errors: true }, 'Grant a role, saved empty', '“Choose a role.” “Choose who gets it.”', null, null, D)] },
        { label: 'Already granted', steps: [st('grant-form', { dup: true }, 'Already granted', 'Event organiser is already granted to Service Chair for Spring 2027.', null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-chapter-admins', title: 'Adding or removing an admin', who: ['Admin'], ref: 'Groups, positions and permissions › Admins tab',
      intro: 'Admins can change everyone’s permissions. The role has no term, and hand-overs never change it. HQ never leaves the chapter without someone who can change permissions.',
      lanes: [
        { label: 'Adding an admin', steps: [
          st('permissions', { tab: 'admins' }, 'Admins', null, 'Taps <b>Add an admin</b>', 'Add an admin', d('pa')),
          st('permissions', { tab: 'admins', overlay: 'add-admin' }, 'Add an admin', 'Everyone with an HQ account, alumni included.', 'Picks Marcus Brown', null, D),
          st('permissions', { tab: 'admins', overlay: 'add-admin', chosen: true }, 'Chosen', null, 'Taps <b>Make admin</b>', 'Make admin', end(D, '“Marcus Brown is now an admin.”'))] },
        { label: 'Removing an admin', from: 'pa', act: 'Taps <b>…</b> by Hannah Park, then <b>Remove admin role…</b>', steps: [st('permissions', { tab: 'admins', overlay: 'remove-admin' }, 'Remove Hannah Park as an admin?', 'Anything else she’s been granted stays. Recorded in the audit log.', 'Taps <b>Remove admin</b>', 'Remove admin', D)] },
        { label: 'The only admin', steps: [st('permissions', { tab: 'admins', only: true }, 'No … button', '“Add another admin before removing them.”', null, null, D)] }
      ] },

    /* ---------- Feature switches (the system admin's; Kingsley, 2026-12-09) and the audit log ---------- */
    { page: 'Chapter and system admin', id: 'adm-switches', title: 'Switching on features still being built', who: ['System admin', 'Admin given “Change feature switches”', 'Tester'], ref: 'Feature switches',
      intro: 'Each feature still being built is Off, on for some people, or on for everyone. Changes wait until they’re saved, all together. Admins can only change them once a system admin gives them “Change feature switches” on Admins.',
      lanes: [
        { label: 'Several at once', steps: [st('sam', { page: 'switches' }, 'Feature switches', 'Every feature by area; the column says what each state means.', 'Ticks Blog, Store and Subscribed calendars', null, SA),
          st('sam', { page: 'switches', sel: { blog: true, store: true, 'subscribed-calendars': true } }, '3 selected', 'The column changes all three, with the same choices as one feature.', 'Picks <b>Everyone</b>', 'Everyone', sa('fs')),
          st('sam', { page: 'switches', chg: { blog: 'all', store: 'all', 'subscribed-calendars': 'all' } }, 'Not saved', 'A bar marks each changed row; Save stays at the bottom of the page.', 'Taps <b>Save 3 changes</b>', 'Save 3 changes', SAL),
          st('sam', { page: 'switches', chg: { blog: 'all', store: 'all', 'subscribed-calendars': 'all' }, overlay: 'save' }, 'Save these 3 changes?', 'Each change listed.', 'Taps <b>Save 3 changes</b>', 'Save 3 changes', SAL),
          st('sam', { page: 'switches', toast: 'Saved 3 changes. They reach members within a minute.' }, 'Saved', null, null, null, SA)] },
        { label: 'One feature', from: 'fs', act: 'Taps <b>Blog</b>', steps: [st('sam', { page: 'switches', panel: 'blog' }, 'Blog, in the summary column', 'Its visibility, the people chosen, and its history.', 'Picks <b>Everyone</b>', 'Everyone', SAL),
          st('sam', { page: 'switches', panel: 'blog', chg: { blog: 'all' } }, 'Not saved', 'Saved with the rest, from the bar at the bottom.', null, null, SA)] },
        { label: 'On a phone', steps: [st('sam', { page: 'switches' }, 'Feature switches', 'A row opens its own page.', 'Taps <b>Blog</b>', null, { size: 'phone', role: 'sysadmin' }),
          st('sam', { page: 'sw.blog', chg: { blog: 'all' } }, 'Blog', 'Changed: the bar at the bottom saves it.', null, null, { size: 'phone', role: 'sysadmin' })] },
        { label: 'A feature that isn’t ready', steps: [st('sam', { page: 'switches', chg: { 'calendar-adding': 'all', blog: 'all' }, overlay: 'save' }, 'It stays off', 'The save question says why; the others save.', null, null, SA)] },
        { label: 'Leaving with changes', steps: [st('sam', { page: 'switches', chg: { blog: 'all' }, overlay: 'leave' }, 'Discard your changes?', null, null, null, SA)] },
        { label: 'Testing label', steps: [st('reports-testers', {}, 'A Testing label', 'Reports, on for some people only, has it after its title. Nav items get no label.', null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-audit', title: 'Reading the audit log', who: ['Admin'], ref: 'Audit log',
      intro: 'Every change in HQ, in the chapter’s time zone: find one, read it against the others, and follow a person or a record through the rest. The log only reads.',
      lanes: [
        { label: 'Filtering', steps: [
          st('audit', {}, 'Audit log', 'One line an entry, one kind of data a column.', 'Picks Priya Raman in Person and Last 7 days in Dates', null, d('au')),
          st('audit', { filtered: true }, 'Filtered', 'Only what Priya changed, newest first.', 'Taps <b>Clear filters</b>', 'Clear filters', D),
          st('audit', {}, 'Every change', null, null, null, D)] },
        { label: 'Reading one entry', from: 'au', act: 'Taps a row', steps: [st('audit', { overlay: 'entry', sel: 0 }, 'The entry', 'All of it, beside the list, with the other changes to the same record.', 'Taps <b>Filter by record</b>', 'Filter by record', D), st('audit', { q: 'Fall 2027' }, 'Every change to Fall 2027', null, null, null, D)] },
        { label: 'Choosing dates', from: 'au', act: 'Picks <b>Choose dates…</b> in Dates', steps: [st('audit', { overlay: 'dates' }, 'Choose dates', null, 'Taps <b>Show changes</b>', 'Show changes', D)] },
        { label: 'Nothing matches', from: 'au', act: 'Sets filters', steps: [st('audit', { nomatch: true }, 'Nothing matches these filters', null, 'Taps <b>Clear filters</b>', 'Clear filters', D), st('audit', {}, 'Every change', null, null, null, D)] },
        { label: 'The page didn’t load', steps: [st('audit', { failed: true }, 'Failed to load', null, 'Taps <b>Try again</b>', 'Try again', D), st('audit', { loading: true }, 'Loading', null, null, null, D), st('audit', {}, 'Loaded', null, null, null, D)] },
        { label: 'A new copy of HQ', steps: [st('audit', { empty: true }, 'Nothing yet', '“Nothing has been recorded yet.”', null, null, D)] }
      ] },

    /* ---------- The system admin ---------- */
    { page: 'Chapter and system admin', id: 'adm-system', title: 'Checking the System page', who: ['System admin', 'Admin given the System page'], ref: 'System page; System page: email, jobs, storage and Google',
      intro: 'The system admin’s login has its own seven pages. System reads each service when it opens and on Refresh, never on a timer. Problems come first, with who they affect and where to fix them.',
      lanes: [
        { label: 'Reading the numbers', steps: [
          st('sam', { page: 'system' }, 'System', 'Problems first, then the limits, closest first, and recent changes.', 'Taps <b>Refresh</b>', 'Refresh', sa('sy')),
          st('sam', { page: 'system', rs: { system: { loading: true } } }, 'Reading', 'Each meter reads on its own.', null, null, SA),
          st('sam', { page: 'system' }, 'Read', null, null, null, SA)] },
        { label: 'Something needs attention', from: 'sy', act: 'Opens it on a bad day', steps: [st('sam', { page: 'system', rs: { system: { emailOut: true, near: true, gbroken: true } } }, 'Several problems', 'The top names each one, worst first, with who it affects, what to do, and a link to the service that fixes it.', null, null, SA)] },
        { label: 'A service didn’t answer', from: 'sy', act: 'Opens the page', steps: [st('sam', { page: 'system', rs: { system: { fail: true } } }, 'Gmail didn’t answer', 'The other meters still show.', 'Taps <b>Try again</b>', 'Try again', SA)] },
        { label: 'No backup for 48 hours', from: 'sy', act: 'Opens the page', steps: [st('sam', { page: 'system', rs: { system: { overdue: true } } }, 'Backup overdue', 'A problem at the top: the last backup finished 54 hours ago.', null, null, SA)] },
        { label: 'An admin given the System page', steps: [st('system', { member: true, gbroken: true }, 'System, in the Admin group', 'They see the numbers but can’t change the system admin’s settings.', null, null, D)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-sys-files', title: 'Freeing up storage', who: ['System admin'], ref: 'Stored files (system admin); System page: email, jobs, storage and Google',
      intro: 'Every file HQ keeps in R2 has a record, so the system admin sees what each file belongs to before deleting it. Current profile photos, the logo and backups can’t be deleted here.',
      lanes: [
        { label: 'Clearing old event files', steps: [
          st('sam', { page: 'system' }, 'System', 'Files stored, under Limits, ends with a link to Stored files.', 'Taps <b>Stored files</b>', 'Stored files', at(SA, 300)),
          st('sam', { page: 'files' }, 'Stored files', 'Biggest first. By kind shows where the space goes.', 'Ticks the old event files and what’s not in use', null, sa('sl')),
          st('sam', { page: 'files', rs: { 'stored-files': { sel: 'cd,bs,bfl,cf,cm,bm,bcf,bw,srf,mx,hf,ob' } } }, '12 selected', 'The bulk bar replaces the box header.', 'Taps <b>Delete 12 files…</b>', 'Delete 12 files…', SA),
          st('sam', { page: 'files', rs: { 'stored-files': { sel: 'cd,bs,bfl,cf,cm,bm,bcf,bw,srf,mx,hf,ob', overlay: 'delN' } } }, 'Delete 12 files?', 'Changes: 8 from 3 past events, 4 not in use.', 'Taps <b>Delete 12 files</b>', 'Delete 12 files', SAL),
          st('sam', { page: 'files', rs: { 'stored-files': { sel: 'cd,bs,bfl,cf,cm,bm,bcf,bw,srf,mx,hf,ob', overlay: 'delN', busy: true } } }, 'Deleting…', null, null, null, SA),
          st('sam', { page: 'files', rs: { 'stored-files': { gone: 'cd,bs,bfl,cf,cm,bm,bcf,bw,srf,mx,hf,ob', toast: U.toast('Deleted 12 files. 38 MB freed.') } } }, 'Deleted', '“Deleted 12 files. 38 MB freed.” The meter and By kind shrink; each deletion is in the audit log.', null, null, SA)] },
        { label: 'One file still in use', from: 'sl', act: 'Searches “Beach cleanup”', steps: [
          st('sam', { page: 'files', rs: { 'stored-files': { q: 'Beach cleanup' } } }, 'Beach cleanup flyer.png', 'In use: it belongs to Beach cleanup at Mission Bay.', 'Taps <b>…</b>', 'More for Beach cleanup flyer.png', SA),
          st('sam', { page: 'files', rs: { 'stored-files': { q: 'Beach cleanup', overlay: 'menu', who: 'bf' } } }, 'Its … menu', null, 'Taps <b>Delete file…</b>', 'Delete file…', SA),
          st('sam', { page: 'files', rs: { 'stored-files': { q: 'Beach cleanup', overlay: 'del1', who: 'bf' } } }, 'Delete Beach cleanup flyer.png?', '“It disappears from Beach cleanup at Mission Bay, Thu, Mar 18.”', 'Taps <b>Delete file</b>', 'Delete file', SAL),
          st('ev-org', { freed: 'Beach cleanup flyer.png' }, 'The event page', '“Removed to save space Mar 15” where the file was.', null, null, at(D, 1150))] },
        { label: 'Leftover files', steps: [
          st('sam', { page: 'system' }, 'System', 'The daily check found 3 files nothing in the app uses.', 'Taps <b>3 leftover files</b>', '3 leftover files', at(SA, 300)),
          st('sam', { page: 'files', rs: { 'stored-files': { status: 'norec' } } }, 'Leftover', 'Uploads that never finished, or something added outside HQ.', null, null, SA)] },
        { label: 'A photo someone is using', steps: [
          st('sam', { page: 'files', rs: { 'stored-files': { kind: 'photo', tip: 'ak' } } }, 'Profile photos', 'A current photo’s checkbox is disabled: “Remove it from the profile.” Its … menu has only Open.', null, null, SA)] },
        { label: 'Deleted files', steps: [
          st('sam', { page: 'files', rs: { 'stored-files': { showDel: true, sort: 'up', dir: 'desc' } } }, 'Show deleted', 'Each record stays, marked who deleted it and when.', null, null, SA)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-sys-admins', title: 'Admins and system admins', who: ['System admin'], ref: 'System admin › Admins; System admins; Confirm your identity',
      intro: 'A system admin adds the chapter’s first admin, who sets the chapter up from there. The chapter always keeps at least one admin. Changing another system admin’s sign-in asks for a code first.',
      lanes: [
        { label: 'Adding an admin', steps: [
          st('sam', { page: 'admins' }, 'Admins', 'Also extra access, for the System page and feature switches.', 'Taps <b>Add an admin</b>', 'Add an admin', sa('sa')),
          st('sam', { page: 'admins', overlay: 'add' }, 'Add an admin', 'Only members can be admins.', 'Taps <b>Add admin</b>', 'Add admin', end(SAL, '“Jordan Lee is an admin.”'))] },
        { label: 'Removing an admin', from: 'sa', act: 'Taps <b>…</b> by Priya Raman', steps: [
          st('sam', { page: 'admins', overlay: 'amenu', who: 'pr' }, 'An admin’s menu', null, 'Taps <b>Remove admin role…</b>', 'Remove admin role…', SA),
          st('sam', { page: 'admins', overlay: 'aremove', who: 'pr' }, 'Remove Priya Raman’s admin role?', 'They stay a member and keep what their positions let them do.', 'Taps <b>Remove admin role</b>', 'Remove admin role', SAL)] },
        { label: 'The only admin', steps: [st('sam', { page: 'admins', one: true, overlay: 'aremove', who: 'pr' }, 'Priya Raman is the only admin', '“Add another admin first.” Only a Close button.', null, null, SA)] },
        { label: 'A new copy of the app', steps: [st('sam', { page: 'admins', fresh: true }, 'No admins yet', null, 'Taps <b>Invite the first admin</b>', 'Invite the first admin', SAL), st('sam', { page: 'admins', fresh: true, overlay: 'first' }, 'Invite the first admin', 'They join as a member and are an admin from the start.', null, null, SA)] },
        { label: 'Adding a system admin', steps: [
          st('sam', { page: 'sysadmins' }, 'System admins', 'Names, emails, and who added whom.', 'Taps <b>Add a system admin</b>', 'Add a system admin', sa('ss')),
          st('sam', { page: 'sysadmins', overlay: 'sudo', who: 'jr' }, 'Confirm your identity', 'A code first, since a system admin can change anything.', 'Types the code, taps <b>Confirm</b>', 'Confirm', SAL),
          st('sam', { page: 'sysadmins', overlay: 'sadd' }, 'Add a system admin', null, 'Taps <b>Add system admin</b>', 'Add system admin', SAL),
          st('sam', { page: 'sysadmins', overlay: 'slinknew', who: 'jr' }, 'Setup link', 'Shown once; it works once, for 7 days.', null, null, SA)] },
        { label: 'Resetting another system admin', from: 'ss', act: 'Taps <b>…</b> by Sam Okafor, then <b>Reset password and two-step sign-in…</b>', steps: [
          st('sam', { page: 'sysadmins', overlay: 'sudo', who: 'so', sudoNext: 'sreset' }, 'Confirm your identity', 'A code from their own authenticator app, once per 15 minutes.', 'Types the code, taps <b>Confirm</b>', 'Confirm', SAL),
          st('sam', { page: 'sysadmins', overlay: 'sreset', who: 'so', sudoOk: true }, 'Reset Sam Okafor’s password and two-step sign-in?', null, 'Taps <b>Reset sign-in</b>', 'Reset sign-in', SAL),
          st('sam', { page: 'sysadmins', overlay: 'slinkdone', who: 'so' }, 'Setup link', null, null, null, SA)] },
        { label: 'A wrong code', steps: [st('sam', { page: 'sysadmins', overlay: 'sudo', who: 'so', sudoErr: true }, 'That code didn’t work', 'Nothing changes; it counts toward the sign-in limit.', null, null, SA)] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-sys-alerts', title: 'Alerts and upload settings', who: ['System admin'], ref: 'System admin › Settings › Alerts; Uploads',
      intro: 'HQ checks the System page’s numbers once a day and emails the people chosen when one passes a level. Levels and upload values save with the button, never as they’re typed.',
      lanes: [
        { label: 'Changing an alert', steps: [
          st('sam', { page: 'set.alerts' }, 'Alerts', 'One row per meter, on or off.', 'Taps <b>Database hours</b>', 'Database hours', SA),
          st('sam', { page: 'set.alert' }, 'Database hours', 'Two levels, and who gets it.', 'Taps <b>Save changes</b>', 'Save changes', end(sa('al'), '“Saved.”'))] },
        { label: 'Second level lower than the first', from: 'al', act: 'Taps <b>Save changes</b>', steps: [st('sam', { page: 'set.alert', rs: { 'ss-alert': { err: 'order' } } }, 'Refused', '“Make the second level higher than the first.”', null, null, SA)] },
        { label: 'A level over 100', from: 'al', act: 'Taps <b>Save changes</b>', steps: [st('sam', { page: 'set.alert', rs: { 'ss-alert': { err: 'level' } } }, 'Refused', '“Enter a level from 1 to 100.”', null, null, SA)] },
        { label: 'Nobody chosen', from: 'al', act: 'Taps <b>Save changes</b>', steps: [st('sam', { page: 'set.alert', rs: { 'ss-alert': { err: 'nobody' } } }, 'Refused', '“Choose at least one person.”', null, null, SA)] },
        { label: 'An alert that’s off', steps: [st('sam', { page: 'set.alert', rs: { 'ss-alert': { off: true } } }, 'Jobs run today', 'The fields are disabled until Send this alert is ticked.', null, null, SA)] },
        { label: 'Uploads', steps: [
          st('sam', { page: 'set.uploads' }, 'Uploads', 'Photos, graphics and file size limits, each with its default. Changes apply to new uploads only.', 'Taps <b>Save changes</b>', 'Save changes', end(at(sa('ul'), 340), '“Saved.”'))] },
        { label: 'Quality under 50', from: 'ul', act: 'Taps <b>Save changes</b>', steps: [st('sam', { page: 'set.uploads', rs: { 'ss-uploads': { err: 'quality' } } }, 'Refused', '“Enter a quality from 50 to 100.”', null, null, SA)] },
        { label: 'An image cap over 5 MB', from: 'ul', act: 'Taps <b>Save changes</b>', steps: [st('sam', { page: 'set.uploads', rs: { 'ss-uploads': { err: 'cap' } } }, 'Refused', '“Enter a cap of 5 MB or less. Bigger images fail on phones.”', null, null, at(SA, 220))] },
        { label: 'Choosing where shared file uploads go', steps: [
          st('sam', { page: 'set.uploads', rs: { 'ss-uploads': { folder: 'none' } } }, 'Not set up yet', 'Uploads to shared files are off until a folder is chosen.', 'Taps <b>Choose folder…</b>, picks a folder in Google’s picker', 'Choose folder', at(SA, 520)),
          st('sam', { page: 'set.uploads', rs: { 'ss-uploads': { toast: U.toast('Saved.') } } }, 'The chosen folder', 'Saved at once, with no Save button.', null, null, at(SA, 520))] },
        { label: 'HQ’s files account isn’t working', steps: [
          st('sam', { page: 'set.uploads', rs: { 'ss-uploads': { files: 'none' } } }, 'Not working', 'No Choose folder…: Google’s picker opens as that account. The System page says how to fix it.', null, null, at(SA, 520))] }
      ] },
    { page: 'Chapter and system admin', id: 'adm-sys-twostep', title: 'Setting two-step sign-in', who: ['System admin'], ref: 'System admin › Settings › Two-step sign-in',
      intro: 'For members and for admins, each Off, Optional or Required. Admins never get less than members. The system admin’s own two-step sign-in is always on.',
      lanes: [
        { label: 'Requiring it for everyone', steps: [
          st('sam', { page: 'set.tsrules' }, 'Off for admins and members', null, 'Picks Required for members, taps <b>Save changes</b>', 'Save changes', sa('ts')),
          st('sam', { page: 'set.tsrules', rs: { 'ss-twostep': { everyone: 'required', overlay: 'require' } } }, 'Require two-step sign-in for everyone?', '71 members have to set it up before they can use the app again.', 'Taps <b>Require two-step sign-in</b>', 'Require two-step sign-in', SA),
          st('sam', { page: 'set.tsrules', rs: { 'ss-twostep': { everyone: 'required' } } }, 'Required for everyone', 'For admins offers only Required.', null, null, SA)] },
        { label: 'Optional for everyone', from: 'ts', act: 'Picks Optional for everyone', steps: [st('sam', { page: 'set.tsrules', rs: { 'ss-twostep': { everyone: 'optional' } } }, 'Optional for everyone', 'For admins can’t be Off.', null, null, SA)] },
        { label: 'Required for admins only', from: 'ts', act: 'Picks Required for admins', steps: [st('sam', { page: 'set.tsrules', rs: { 'ss-twostep': { admins: 'required', everyone: 'optional' } } }, 'Required for admins, optional for members', null, null, null, SA)] },
        { label: 'No code method', from: 'ts', act: 'Unticks both kinds, saves', steps: [st('sam', { page: 'set.tsrules', rs: { 'ss-twostep': { noKind: true } } }, 'Refused', '“Choose at least one way.”', null, null, SA)] },
        { label: 'Turning it off while people use it', steps: [st('sam', { page: 'set.tsrules', rs: { 'ss-twostep': { overlay: 'turnoff' } } }, 'Turn off two-step sign-in for members?', 'Their password alone signs them in from now on. What they set up is kept, in case it’s turned back on.', 'Taps <b>Turn off two-step sign-in</b>', 'Turn off two-step sign-in', SA)] },
        { label: 'Its feature switch is off', steps: [st('sam', { page: 'set.tsrules', rs: { 'ss-twostep': { switchOff: true } } }, 'Waiting for its feature switch', 'The fields are disabled until HQ’s developers switch it on.', null, null, SA)] }
      ] },

    { page: 'Chapter and system admin', id: 'adm-sys-fix', title: 'Fixing a broken service', who: ['System admin'], ref: 'System admin › Services; Help',
      intro: 'System says what’s broken and links to where it’s fixed. Services shows whether the fault is the service’s own. Help holds the steps for the rarer jobs.',
      lanes: [
        { label: 'From the problem', steps: [
          st('sam', { page: 'system' }, 'System', 'Database hours run out Mar 24, and who it affects.', 'Taps <b>Open Neon</b>: Neon opens in a new tab', 'Open Neon', SA)] },
        { label: 'When System shows none', steps: [
          st('sam', { page: 'services' }, 'Services', 'What each service does, and what stops without it.', 'Taps <b>Status</b>: the service’s own status page opens', 'Status', SA),
          st('sam', { page: 'help' }, 'Help', 'Common jobs, then the documentation for when something breaks.', null, null, SA)] }
      ] },

    /* ---------- Help, and a bug report that goes wrong ---------- */
    { page: 'Chapter and system admin', id: 'adm-help-bug', title: 'Help, and a bug report that goes wrong', who: ['Every member'], ref: 'Help page and tooltips; Report a bug',
      intro: 'Help and Report a bug sit at the end of More (and the bottom of the sidebar on a laptop). Sending a report that works is drawn in “Reporting a bug”, on the Messages, files and settings page; these are the other conditions.',
      lanes: [
        { label: 'Finding help', steps: [
          st('overlay', { kind: 'more' }, 'More', null, 'Taps <b>Help</b>', 'Help', M),
          st('help', {}, 'Help', 'One static page, a section per main task.', 'Taps <b>Reporting a bug</b>', 'Reporting a bug', end(M, 'Jumps to that section, which says to report a bug from the menu.'))] },
        { label: 'Sent empty', steps: [
          st('overlay', { kind: 'more' }, 'More', null, 'Taps <b>Report a bug</b>', 'Report a bug', { role: 'member', id: 'mo', scroll: 40 }),
          st('bug', {}, 'Report a bug', 'The warning that reports are public comes first.', 'Taps <b>Send report</b>', 'Send report', mid('bg')),
          st('bug', { state: 'err' }, 'Nothing typed', '“Describe what went wrong before sending.”', null, null, M)] },
        { label: 'It didn’t go through', from: 'bg', act: 'Types, taps <b>Send report</b>', steps: [
          st('bug', { state: 'sending' }, 'Sending', null, null, null, M),
          st('bug', { state: 'failed' }, 'Didn’t go through', 'The text is still there.', 'Taps <b>Send report</b> again later', 'Send report', M),
          st('bug', { sent: true }, 'Sent', '“Report sent. Thanks.”', null, null, M)] },
        { label: 'Nearly too long', from: 'bg', act: 'Types a lot', steps: [st('bug', { state: 'long' }, '1,850 of 2,000', 'Past 2,000 the count turns red and sending is refused.', null, null, M)] },
        { label: 'Five today already', from: 'mo', act: 'Taps <b>Report a bug</b> after sending 5 today', steps: [st('bug', { state: 'limit' }, 'Five today already', '“You’ve sent 5 reports today. You can send more tomorrow.” In place of the form, with a default Close.', null, null, M)] },
        { label: 'Offline', from: 'bg', act: 'Loses the connection', steps: [st('bug', { state: 'offline' }, 'Offline', 'Send report is disabled: “You’re offline.”', null, null, M)] }
      ] }
  ]);
})();
