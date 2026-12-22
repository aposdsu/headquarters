/* Flows: announcements, the bell, meeting minutes, shared files, group email after sending, member settings,
   and the Treasurer's side of money and the store, then what members see when something fails.
   Each step draws a screen state that already exists elsewhere in this file. Placeholder data throughout. */
(function () {
  var st = window.FLOWS.st, M = window.FLOWS.M, U = window.U;
  var P = 'Messages, files, settings and money';
  var SKIPPED = 270; // px down the phone email page to the Skipped box and its Membership link
  var DK = { size: 'desktop' };
  var MD = { role: 'member', size: 'desktop' };
  function o(base, more) { var x = {}, k; for (k in base) x[k] = base[k]; for (k in more || {}) x[k] = more[k]; return x; }

  window.FLOWS.add([
    /* ---------- Announcements ---------- */
    { page: P, id: 'com-announce', title: 'Posting and reading an announcement', who: ['Officer with “Post announcements”', 'Member'], ref: 'Layout › Screens designed so far › Announcements; Components › Images in announcements',
      intro: 'An officer posts the text, an optional image with its description, and who it’s for. The members it’s for get a notification. An urgent one always comes as push.',
      lanes: [
        { label: 'An officer posts one', steps: [
          st('ann-manage', {}, 'Manage announcements', 'Each says when it was posted and who it’s for. It’s in the Officer group.', 'Taps <b>New announcement</b>', 'New announcement', DK),
          st('announcement-form', { noFile: true }, 'New announcement', 'The text first. The image is optional.', 'Chooses a flyer', 'choose one', DK),
          st('announcement-form', {}, 'Ready to post', 'An image needs a description for screen readers. The audience says “Covers all 615 members.”', 'Taps <b>Post</b>', 'Post', DK),
          st('ann-manage', { posted: true }, 'Posted', 'Back on Manage announcements with the toast “Posted.”, the new one at the top. The members it’s for are notified.', null, null, DK)] },
        { label: 'A member reads it', steps: [
          st('notifications', {}, 'Notifications', 'The bell opens this page: “Diego Flores posted an announcement.”', 'Taps the notification', 'Diego Flores', M),
          st('announcements', {}, 'Announcements', 'Diego Flores’s post is at the top, with an Urgent label. Hannah Park’s from yesterday has a flyer.', 'Taps Hannah Park’s flyer', null, M),
          st('announcements', { overlay: 'image' }, 'The image, full size', 'A full-screen sheet on phones, a dialog on desktop.', null, null, M)] },
        // 2026-12-08: audience and link previews (Announcements › The form; Components › Link preview card)
        { label: 'For some account types only', steps: [
          st('announcement-form', { audOpen: true }, 'Who it’s for', 'Everyone is the start. The list offers Some account types and Something else….', 'Chooses <b>Some account types</b>', 'Some account types', DK),
          st('announcement-form', { aud: 'types' }, 'Some account types', 'A checkbox per account type, Actives ticked to start. Half actives, Leave of absence and Bad standing build on Actives, so they show ticked and locked: “Covers 63 members”.', 'Ticks <b>PNMs</b>', 'PNMs', DK),
          st('announcement-form', { aud: 'types', types: 'act,pnm' }, 'PNMs, and everyone who builds on them', 'Actives shows “Included with PNMs”, and Half actives, Leave of absence and Bad standing, which are under both ticked types, show “Included with Actives and PNMs”: “Covers 84 members”. The row will say “PNMs, Actives, Associates and 3 more”. To leave a type out, Something else… offers groups, positions and single members.', null, null, DK)] },
        { label: 'Pasting a link', steps: [
          st('announcement-form', { lp: 'loading' }, 'A link pasted on its own line', 'A skeleton card under the text while HQ reads the page. Pasted inside a sentence, or with Shift held, it would stay a plain link.', null, null, DK),
          st('announcement-form', { lp: 'drive' }, 'Its preview card', 'The file’s name, kind and thumbnail.', 'Presses <b>Backspace</b> straight away', null, DK),
          st('announcement-form', { lp: 'removed' }, 'A plain link', 'The card goes and the link stays. Ctrl+Z brings the card back.', null, null, DK),
          st('announcements', {}, 'What readers see', 'Maya Chen’s dues post has its form’s card under the text, and the whole card opens the form in a new tab.', null, null, M)] }
      ] },

    /* ---------- 2026-12-08: banners, pop-ups and scheduling ---------- */
    { page: P, id: 'com-annx', title: 'Posting an announcement with a banner and a pop-up', who: ['Officer with “Post announcements”', 'Member'], ref: 'Layout › Announcements › The optional sections; Components › Banner; Components › Announcement pop-ups',
      intro: 'Banners and pop-ups are optional sections of the form, each with its own window and a live preview. Members see the banner at the top of every page until they close it, and the pop-up once, when they next open HQ.',
      lanes: [
        { label: 'An officer posts one', steps: [
          st('announcement-form', {}, 'New announcement', 'Both extras are collapsed: off.', 'Opens <b>Show a banner</b>', 'Show a banner', o({ id: 'ax' }, DK)),
          st('announcement-form', { bn: true }, 'A banner', 'Text, tone and its window, with the banner as members will see it.', 'Opens <b>Show a pop-up</b>', 'Show a pop-up when members open HQ', o(DK, { scroll: 420 })),
          st('announcement-form', { bn: true, pop: true }, 'A pop-up too', 'Its title and text, and a small rendition of the window.', 'Taps <b>Post</b>', 'Post', o(DK, { scroll: 980 })),
          st('ann-manage', { posted: true, postedBn: 'warning', postedPop: true }, 'Posted', 'The row carries “Banner” and “Pop-up”.', null, null, DK)] },
        { label: 'Scheduling it', from: 'ax', act: 'Opens the <b>Post</b> menu', steps: [
          st('announcement-form', { postMenu: true }, 'Post now or Schedule…', null, 'Taps <b>Schedule…</b>', 'Schedule…', o(DK, { scroll: 160 })),
          st('announcement-form', { overlay: 'sched', tp: 'schedT' }, 'Quarter-hours only', '“Posts at the time you pick.”', 'Picks a time, taps <b>Schedule</b>', null, DK),
          st('ann-manage', { tab: 'scheduled' }, 'Scheduled', 'Edit or Post now from its row.', null, null, DK)] },
        { label: 'A member opens HQ', steps: [
          st('popupsHome', { i: 0 }, 'News from the chapter', 'Every unseen pop-up in one window, latest first.', 'Taps <b>Next</b>', 'Next', M),
          st('popupsHome', { i: 1 }, '2 of 2', 'Close, the x or Escape closes it, and both are seen.', 'Taps <b>Close</b>', 'Close', { role: 'member', hitLast: true }),
          st('homeUrgent', {}, 'Banners', 'One area pages through the live banners, latest first.', 'Taps the x', null, M),
          st('homeUrgent', { off: 'df|2h ago' }, 'The next banner', 'A closed banner doesn’t come back.', null, null, M)] }
      ] },

    /* ---------- 2026-12-08: the chapter blog (built in milestone 4) ---------- */
    { page: P, id: 'com-blog', title: 'Writing and approving a blog post', who: ['Member', 'Officer with “Publish blog posts”'], ref: 'Layout › The chapter blog (built in milestone 4)',
      intro: 'Any member writes a post and submits it. A publisher approves it or sends it back with a note. Public posts reach the chapter website through the feed files.',
      lanes: [
        { label: 'A member writes one', steps: [
          st('blog', {}, 'Blog', 'A news feed with the featured post first.', 'Taps <b>New post</b>', 'New post', M),
          st('blog-editor', { as: 'member' }, 'New post', 'Drafts save by themselves.', 'Writes it, taps <b>Submit for approval</b>', 'Submit for approval', M),
          st('blog', { tab: 'drafts', sentNew: true, toast: U.toast('Sent for approval.') }, 'Your drafts', 'The new post is first, with “Waiting for approval”.', null, null, M)] },
        { label: 'A publisher approves it', steps: [
          st('notifications', {}, 'Notifications', '“Zoe Martinez submitted My first service project for approval.”', 'Taps it', 'Zoe Martinez', o({ scroll: 330 }, DK)),
          st('blog-post', { id: 'b7' }, 'The post, waiting', 'Approve and publish, or Send back…', 'Taps <b>Approve and publish</b>', 'Approve and publish', o({ id: 'bp' }, DK)),
          st('blog', { published: 'b7', toast: U.toast('Published. Zoe Martinez and members were notified.') }, 'Published', 'It’s in the feed; members are notified.', null, null, DK)] },
        { label: 'Or sends it back', from: 'bp', act: 'Taps <b>Send back…</b>', steps: [
          st('blog-post', { id: 'b7', overlay: 'sendback' }, 'A note to the author', 'Required.', 'Writes the note, taps <b>Send back</b>', 'Send back', o({ hitLast: true }, DK)),
          st('blog-editor', { id: 'b9' }, 'The author’s editor', 'The note sits above the fields. Drawn with another post that was sent back.', null, null, M)] },
        { label: 'Reading one', steps: [
          st('blog-post', { id: 'b1' }, 'A post', 'Likes, comments, share, then previous, next and related posts.', 'Taps the author', 'Jordan Lee', M),
          st('blog-author', { id: 'jl' }, 'The author’s page', 'Their bio and their posts.', null, null, M)] }
      ] },

    /* ---------- 2026-12-08: from Search to the results page ---------- */
    { page: P, id: 'com-search', title: 'Searching, and the Search results page', who: ['Every member'], ref: 'Components › Search; Screens designed so far › Search results page',
      intro: 'Search looks in members, groups, events and pages to start. Announcements and blog posts are searched on their own pages, or when turned on.',
      lanes: [
        { label: 'Looking further', steps: [
          st('searchOpen', { q: 'spring' }, 'Nothing matches', 'But announcements and blog posts would: “2 announcements match. Include announcements”.', 'Taps <b>Include announcements</b>', 'Include announcements', M),
          st('searchOpen', { q: 'spring', types: ['members', 'groups', 'events', 'pages', 'ann'] }, 'Announcements on', 'Their own group. The last row opens every result.', 'Taps <b>See all results</b>', 'See all results', M),
          st('search', { q: 'spring', types: 'members,groups,events,pages,ann' }, 'Search results', 'Grouped, 5 a group, with filters and sorting.', null, null, M)] }
      ] },

    /* ---------- The bell and notifications ---------- */
    { page: P, id: 'com-bell', title: 'The bell and the notifications page', who: ['Every member'], ref: 'Components › Bell and notifications; Notification wording',
      intro: 'Every notification shows in HQ. The bell counts what’s new since the member last opened the notifications page, and opens that page: there’s no menu. Each notification opens what it’s about, and stays unread until it’s opened, marked read or “Mark all as read” is used.',
      lanes: [
        { label: 'The usual way', steps: [
          st('home', {}, 'Home', 'The bell shows 3 new.', 'Taps the bell', '3', M),
          st('notifications', {}, 'Unread', 'Opening the page clears the badge, and nothing else. Unread rows have a dot and a blue tint.', 'Taps the announcement', 'Diego Flores', o({ id: 'nt' }, M)),
          st('announcements', {}, 'Announcements', 'That notification is read now.', null, null, M)] },
        { label: 'A spot is held for them', from: 'nt', act: 'Taps <b>Accept spot</b>', steps: [
          st('notifications', { done: { 'n-spot': 'accepted' } }, 'Accepted', 'The row stays where it was, even on Unread: read now, with “You accepted the spot.” in place of the buttons, so nothing moves under the thumb. They’re signed up.', null, null, M)] },
        { label: 'Reading them all at once', from: 'nt', act: 'Taps <b>All</b>', steps: [
          st('notifications', { tab: 'all' }, 'All', 'Today, Yesterday and Older. Read ones too.', 'Taps <b>Mark all as read</b>', 'Mark all as read', M),
          st('notifications', { tab: 'all', read: { 'n-behind': true, 'n-spot': true, 'n-ann': true, 'n-task': true } }, 'All read', 'Mark all as read is disabled now.', 'Taps <b>Notification settings</b>', 'Notification settings', M),
          st('set-notifications', { push: 'on', member: true }, 'Notification settings', 'Push and email for each kind.', null, null, M)] },
        { label: 'A file someone shared stopped opening', steps: [
          st('comms-notifs', {}, 'Notifications page', '“Service partner contacts stopped opening.” It goes to whoever shared the file.', 'Taps the notification', 'stopped opening'),
          st('files', { filter: true }, 'Shared files, filtered', 'Only files that no longer open. Alex Kim added this one.')] },
        { label: 'Minutes are posted', steps: [
          st('comms-notifs', {}, 'Notifications page', '“Minutes for Chapter meeting on Sun, Mar 14 are posted.”', 'Taps the notification', 'are posted', M),
          st('meeting', { minutes: 'linked' }, 'The event page', 'With the Minutes box.', null, null, M)] }
      ] },

    /* ---------- Meeting minutes ---------- */
    { page: P, id: 'com-minutes', title: 'Linking meeting minutes', who: ['Organiser, chair or file manager', 'Member'], ref: 'Layout › Meeting minutes',
      intro: 'Minutes are a Google Doc from the chapter’s Drive, picked in Google’s own picker and checked like a shared file. Members see nothing about minutes until they’re linked.',
      lanes: [
        { label: 'Linking them', steps: [
          st('meeting', {}, 'A past chapter meeting', 'Someone who manages shared files sees “Link minutes” after Share.', 'Taps <b>Link minutes</b>, picks the Doc in Google’s picker', 'Link minutes', { id: 'ml' }),
          st('meeting', { overlay: 'mcheck', mcheck: 'checking' }, 'Checking the Doc', 'Usually under 2 seconds. The buttons wait.'),
          st('meeting', { overlay: 'mcheck', mcheck: 'ok' }, 'Every check passed', 'A Google Doc, owned by aposdsu.org, open to anyone with the link.', 'Taps <b>Link minutes</b>'),
          st('meeting', { overlay: 'mcheck', mcheck: 'linking' }, 'Linking…'),
          st('meeting', { minutes: 'linked-linker', toastText: 'Minutes linked. 615 members were notified.' }, 'Linked', 'The Minutes box is on the event page.', null, null, { id: 'lk' })] },
        { label: 'Not a Google Doc', from: 'ml', act: 'Picks a PDF', steps: [
          st('meeting', { overlay: 'mcheck', mcheck: 'doc' }, 'Minutes have to be a Google Doc', null, 'Taps <b>Pick another file</b>', 'Pick another file', { next: 'Google’s picker opens again.' })] },
        { label: 'Not open to anyone with the link', from: 'ml', act: 'Picks the Doc', steps: [
          st('meeting', { overlay: 'mcheck', mcheck: 'link' }, 'Only people given access can open it', 'HQ can turn it on, as for shared files.', 'Taps <b>Turn on link sharing</b>', 'Turn on link sharing'),
          st('meeting', { overlay: 'mcheck', mcheck: 'turning' }, 'Turning on…', null, 'Google says yes'),
          st('meeting', { overlay: 'mcheck', mcheck: 'turned' }, 'Link sharing is on', 'The check turns green, and says it stays on if they cancel. Link minutes appears.', 'Taps <b>Link minutes</b>', 'Link minutes')] },
        { label: 'A member opens them', steps: [
          st('meeting', { minutes: 'linked' }, 'Minutes', 'Linked by Alex Kim, with when the Doc was last updated.', 'Taps the minutes', 'Chapter meeting minutes', { role: 'member', next: 'The Doc opens in Google, in a new tab.' })] },
        { label: 'Changing them', from: 'lk', act: 'Taps the minutes’ “…”', steps: [
          st('meeting', { minutes: 'linked-linker', overlay: 'mmenu' }, 'Their menu', null, 'Taps <b>Change minutes…</b>, picks another Doc', 'Change minutes'),
          st('meeting', { minutes: 'linked-linker', overlay: 'mcheck', mcheck: 'ok' }, 'Change minutes', 'The same checks, and a line naming the minutes it replaces.', 'Taps <b>Link these minutes</b>', 'Link these minutes'),
          st('meeting', { minutes: 'linked-linker', toastText: 'Minutes changed. 615 members were notified.' }, 'Changed')] },
        { label: 'Unlinking them', from: 'lk', act: 'Opens the menu, taps <b>Unlink…</b>', steps: [
          st('meeting', { minutes: 'linked-linker', overlay: 'munlink' }, 'Unlink the minutes?', 'The Doc stays in Google Drive, and nobody is notified.', 'Taps <b>Unlink</b>', 'Unlink'),
          st('meeting', {}, 'Not linked', 'Toast: “Minutes unlinked.”')] },
        { label: 'The Doc stops opening', from: 'lk', act: 'The daily check can’t open it', steps: [
          st('meeting', { minutes: 'gone-linker' }, 'No longer opens', 'People who can link minutes are told to fix its sharing or change them.', 'A member opens the event'),
          st('meeting', { minutes: 'gone' }, 'What members see', 'The name is plain text, with “No longer available”.', null, null, M)] },
        { label: 'Only the minutes fail to load', steps: [
          st('meeting', { minutes: 'loading' }, 'Loading', 'One skeleton row.', 'The minutes fail to load', null, M),
          st('meeting', { minutes: 'failed' }, 'Couldn’t load the minutes', 'The rest of the page works.', 'Taps <b>Try again</b>', 'Try again', M)] }
      ] },

    /* ---------- Shared files: adding ---------- */
    { page: P, id: 'com-files-add', title: 'Attaching a link as a shared file', who: ['Officer with “manage shared files”'], ref: 'Layout › Shared files › Adding a file › Link',
      intro: 'Add file opens on Upload; Link is the other side of the switch. Any site will do. HQ opens the link as a stranger would, and Add file waits until anyone can open it.',
      lanes: [
        { label: 'A link anyone can open', steps: [
          st('files-manage', {}, 'Shared files', null, 'Taps <b>Add file</b>', 'Add file', { id: 'fa' }),
          st('files-manage', { overlay: 'add' }, 'Add file', 'It opens on Upload.', 'Taps <b>Link</b>', 'Link'),
          st('files-manage', { overlay: 'add', afm: 'link' }, 'Link', 'Add file waits for a link.', 'Pastes a Canva link', null, { id: 'fl' }),
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'checking', afurl: 'https://www.canva.com/design/DAFq2/view' }, 'Checking the link…', 'Usually under 2 seconds.', 'The check passes', null, { id: 'fc' }),
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'ok', aff: 'web', afurl: 'https://www.canva.com/design/DAFq2/view' }, 'Anyone can open it', 'The title, kind and site. “Name in HQ” is filled from the title.', 'Taps <b>Add file</b>', 'Add file'),
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'adding', aff: 'web', afurl: 'https://www.canva.com/design/DAFq2/view' }, 'Adding…', null, 'It’s added'),
          st('files-manage', { added: 'web', addedToast: true }, 'Added', '“Web page · canva.com”, at the top of the list. Every member gets a notification.')] },
        { label: 'Outside the chapter’s Drive', from: 'fc', act: 'It’s a Drive file someone else owns', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'okext', aff: 'pdfx', afurl: 'https://drive.google.com/file/d/1Lm4Xo/view' }, 'A warning, not a block', '“If its owner deletes it or stops sharing it, it stops opening.” Add file is enabled.', 'Taps <b>Add file</b>', 'Add file')] },
        { label: 'It asks people to sign in', from: 'fc', act: 'A sign-in page answers', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'signin', afurl: 'https://onedrive.live.com/private/budget.xlsx' }, 'It asks people to sign in.', 'Share it so anyone with the link can view, then paste it again. Add file stays disabled.')] },
        { label: 'Their own Drive file, not shared', from: 'fc', act: 'Only people given access can open it', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'private', aff: 'priv', afurl: 'https://docs.google.com/document/d/1pRiv8/edit' }, 'Only people given access can open it.', 'Turning on link sharing lets anyone with the link view it, in the chapter or not.', 'Taps <b>Turn on link sharing</b>', 'Turn on link sharing'),
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'linking', aff: 'priv', afurl: 'https://docs.google.com/document/d/1pRiv8/edit' }, 'Turning on…', 'HQ sets it to “Anyone with the link can view”.', 'Google says yes'),
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'linked', aff: 'priv', afurl: 'https://docs.google.com/document/d/1pRiv8/edit' }, 'Link sharing is on', 'The row turns green, and says it stays on if they cancel. The name field and Add file appear.', 'Taps <b>Add file</b>', 'Add file')] },
        { label: 'Nothing there', from: 'fc', act: 'The page answers 404', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'missing', afurl: 'https://www.dropbox.com/s/404/agenda.pdf' }, 'That page doesn’t exist.', 'Check the link, or ask whoever sent it for a new one.')] },
        { label: 'No answer', from: 'fc', act: 'The site doesn’t answer', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'unreach', afurl: 'https://chapter-files.unreachable.net/handbook' }, 'HQ couldn’t reach it.', 'Check the link and try again.')] },
        { label: 'Not a link', from: 'fl', act: 'Types words, not an address', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'notlink', afurl: 'rush week schedule' }, 'That isn’t a link.', 'Paste a whole address, starting with https://.')] },
        { label: 'Already in the list', from: 'fc', act: 'Someone added it before', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'already', afurl: 'https://docs.google.com/document/d/rush/edit' }, 'It’s already in shared files.', null, 'Taps <b>Show it</b>', 'Show it', { next: 'The dialog closes and the list scrolls to the file.' })] },
        { label: 'Choosing from Google Drive', from: 'fl', act: 'Taps <b>Choose from Google Drive</b>', steps: [
          st('files-manage', { overlay: 'add', afm: 'link', afopen: true }, 'Opening Google Drive…', 'While Google’s script loads.', 'Picks a file in Google’s picker'),
          st('files-manage', { overlay: 'add', afm: 'link', afg: true }, 'Google’s picker (Google’s screen; not drawn)', null, 'Picks a Doc'),
          st('files-manage', { overlay: 'add', afm: 'link', afl: 'ok', aff: 'doc', afurl: 'https://docs.google.com/document/d/1qR8vT/edit' }, 'The link is filled and checked', '“Google Doc · docs.google.com”.', 'Taps <b>Add file</b>', 'Add file')] },
        { label: 'Holding two position accounts', from: 'fl', act: 'Taps <b>Choose from Google Drive</b>', steps: [
          st('files-manage', { role: 'multi', overlay: 'add', afm: 'link', afas: true }, 'Choose which account', 'A menu under the button, on phones too. Google suggests the one chosen.', 'Taps <b>Secretary</b>', 'Secretary')] },
        { label: 'The browser blocks Google’s window', from: 'fl', act: 'Taps <b>Choose from Google Drive</b>', steps: [
          st('files-manage', { blocked: true }, 'Pop-ups blocked', 'An error toast.')] },
        { label: 'No position account', steps: [
          st('files-manage', { role: 'noaccount', overlay: 'add', afm: 'link' }, 'Link without Choose from Google Drive', 'Pasting a link works the same. No line asking for a position account.')] },
        { label: 'No longer allowed to add files', from: 'fc', act: 'Their position or permission changed since the page loaded', steps: [
          st('files-manage', { overlay: 'add', afno: true }, 'You can’t add files right now', 'Ask an admin if you think you should.', 'Taps <b>Close</b>', 'Close', { hitLast: true })] }
      ] },

    /* ---------- Shared files: uploading ---------- */
    { page: P, id: 'com-files-upload', title: 'Uploading a shared file', who: ['Officer with “manage shared files”'], ref: 'Layout › Shared files › Adding a file › Upload',
      intro: 'Add file opens on Upload. HQ puts the file in HQ shared files, in the chapter’s Drive, where anyone with the link can open it. One file at a time, up to 50 MB.',
      lanes: [
        { label: 'Uploading a file', steps: [
          st('files-manage', {}, 'Shared files', null, 'Taps <b>Add file</b>', 'Add file'),
          st('files-manage', { overlay: 'add' }, 'Add file, on Upload', 'The drop area (on phones, Choose file).', 'Chooses a file on the device', null, { id: 'fu' }),
          st('files-manage', { overlay: 'add', afu: 'progress', afp: 45 }, 'Uploading… 45%', 'Add file waits for the upload.', 'The upload finishes', null, { id: 'fp' }),
          st('files-manage', { overlay: 'add', afu: 'done' }, 'Uploaded to the chapter’s Drive', '“Name in HQ” starts as the file’s name.', 'Taps <b>Add file</b>', 'Add file'),
          st('files-manage', { overlay: 'add', afu: 'adding' }, 'Adding…', null, 'It’s added'),
          st('files-manage', { uploaded: true, upToast: 'added' }, 'Added', 'At the top of the list. Every member gets a notification.', null, null, { id: 'fd' })] },
        { label: 'Switching to Link', from: 'fp', act: 'Taps <b>Link</b>', steps: [
          st('files-manage', { overlay: 'add', afm: 'link' }, 'Link, empty', 'One or the other: the upload stops and HQ deletes it.')] },
        { label: 'Too big', from: 'fu', act: 'Chooses a 64 MB file', steps: [
          st('files-manage', { overlay: 'add', afu: 'big' }, 'Files can be up to 50 MB', null, 'Taps <b>Choose another file</b>', 'Choose another file')] },
        { label: 'A kind HQ doesn’t take', from: 'fu', act: 'Chooses a Keynote file', steps: [
          st('files-manage', { overlay: 'add', afu: 'kind' }, 'PDFs, images, Word, Excel and PowerPoint', null, 'Taps <b>Choose another file</b>', 'Choose another file')] },
        { label: 'The connection drops', from: 'fp', act: 'The upload stops', steps: [
          st('files-manage', { overlay: 'add', afu: 'stopped' }, 'The upload stopped', 'Try again picks up where it stopped.', 'Taps <b>Try again</b>', 'Try again')] },
        { label: 'Google didn’t answer', from: 'fp', act: 'Google doesn’t answer', steps: [
          st('files-manage', { overlay: 'add', afu: 'gdown' }, 'Try again in a minute', null, 'Taps <b>Try again</b>', 'Try again')] },
        { label: 'Uploads aren’t set up yet', from: 'fu', act: 'No folder chosen yet', steps: [
          st('files-manage', { overlay: 'add', afu: 'nosetup' }, 'Ask the system admin', 'Attaching a link still works.', 'Taps <b>Close</b>', 'Close')] },
        { label: 'A new version', steps: [
          st('files-manage', { uploaded: 'earlier', overlay: 'upmenu' }, 'An uploaded file’s menu', '“Upload a new version…” comes first.', 'Taps it, chooses the new file', 'Upload a new version'),
          st('files-manage', { uploaded: 'earlier', overlay: 'upload', ver: true, up: 'done' }, 'New version of Spring formal flyer', 'No name field. Members aren’t notified again.', 'Taps <b>Update file</b>', 'Update file'),
          st('files-manage', { uploaded: 'earlier', newver: true, upToast: 'updated' }, 'Updated', '“Updated. The link stays the same.” The row says Updated Mar 15.')] },
        { label: 'Removing an uploaded file', steps: [
          st('files-manage', { uploaded: 'earlier', overlay: 'removeup' }, 'Remove Spring formal flyer?', 'It stays in the chapter’s Drive, where anyone with its link can still open it.', 'Taps <b>Remove file</b>', 'Remove file', { next: 'Toast: “Removed from the list.”' })] }
      ] },

    /* ---------- Shared files: previewing ---------- */
    { page: P, id: 'com-files-preview', title: 'Previewing shared files', who: ['Member', 'Officer with “manage shared files”'], ref: 'Components › File preview; Layout › Shared files › Previewing a file',
      intro: 'Rows and tiles show each file’s thumbnail. A file opens a preview in HQ; Previous and Next (or the arrow keys) move through the list, and the preview’s button opens the file in a new tab.',
      lanes: [
        { label: 'Looking through the files', steps: [
          st('files', { role: 'member' }, 'Shared files', 'Thumbnails where Google or the page has one; the kind’s icon otherwise.', 'Taps <b>Rush week schedule</b>', 'Rush week schedule', M),
          st('files', { role: 'member', overlay: 'preview', pv: 'f1' }, 'A Google Doc', 'Google’s viewer. Previous is disabled on the first file.', 'Taps <b>Next</b> (or presses →)', 'Next file', o(M, { id: 'pn' })),
          st('files', { role: 'member', overlay: 'preview', pv: 'f2' }, 'A Google Sheet', '“2 of 8”.', 'Taps <b>Next</b>', 'Next file', M),
          st('files', { role: 'member', overlay: 'preview', pv: 'f8' }, 'A web link', 'Its link preview card. The button reads Open link.', 'Taps <b>Next</b>', 'Next file', M),
          st('files', { role: 'member', overlay: 'preview', pv: 'f7' }, 'An image', 'The image whole, as large as fits.', 'Taps <b>Next</b> twice', 'Next file', M),
          st('files', { role: 'member', overlay: 'preview', pv: 'f9' }, 'A PDF on Dropbox', 'Google’s viewer for the PDF; Open link opens it on Dropbox.', 'Taps <b>Open link</b>', 'Open link', o(M, { next: 'It opens in a new tab.' }))] },
        { label: 'On a phone', steps: [
          st('files', { role: 'member', overlay: 'preview', pv: 'f3' }, 'A full-screen sheet', 'Previous, the open button and Next sit at the bottom.', null, null, { role: 'member', size: 'phone' })] },
        { label: 'With “manage shared files”', steps: [
          st('files-manage', { overlay: 'preview', pv: 'f2', pvm: true }, 'The preview’s … (Manage shared files)', 'The row’s menu, as a popover under the button.', 'Taps <b>Rename…</b>', 'Rename'),
          st('files-manage', { folder: 'rush', overlay: 'rename' }, 'Rename file', null)] },
        { label: 'No preview', from: 'pn', act: 'Opens Bylaws, which has no preview', steps: [
          st('files', { role: 'member', overlay: 'preview', pv: 'f6' }, 'There’s no preview of this file.', 'The open button is the empty state’s button. Next is disabled on the last file.', null, null, M)] }
      ] },

    /* ---------- Shared files: looking after them ---------- */
    { page: P, id: 'com-files-manage', title: 'Looking after shared files', who: ['Officer with “manage shared files”', 'Member'], ref: 'Layout › Shared files',
      intro: 'Renaming and removing change only HQ’s list. The file in Drive stays as it is. A daily check marks files that Google can’t open anymore.',
      lanes: [
        { label: 'Renaming a file', steps: [
          st('files-manage', { folder: 'rush', overlay: 'rowmenu' }, 'A file’s menu', 'From the file’s “…”.', 'Taps <b>Rename…</b>', 'Rename', { id: 'rm' }),
          st('files-manage', { folder: 'rush', overlay: 'rename' }, 'Rename file', 'The name in Drive doesn’t change.', 'Taps <b>Save</b>', 'Save', { id: 'rn', next: 'Toast: “Renamed.”' })] },
        { label: 'The name is left empty', from: 'rn', act: 'Empties the name, taps <b>Save</b>', steps: [
          st('files-manage', { folder: 'rush', overlay: 'rename', renameErr: true }, 'Give the file a name')] },
        { label: 'Removing a file', from: 'rm', act: 'Taps <b>Remove…</b>', steps: [
          st('files-manage', { folder: 'rush', overlay: 'remove' }, 'Remove Rush week schedule?', 'It stays in Google Drive, where anyone with its link can still open it.', 'Taps <b>Remove file</b>', 'Remove file', { next: 'Toast: “Removed from the list.”' })] },
        { label: 'A file stops opening', steps: [
          st('files-manage', { filter: true }, 'Files that no longer open', 'From the notification, or the filter.', 'Taps the file’s “…”', 'More for Service partner contacts'),
          st('files-manage', { folder: 'service', overlay: 'gonemenu' }, 'Its menu', '“Open in Google Drive” comes first, to fix its sharing.', 'Taps <b>Open in Google Drive</b>', 'Open in Google Drive', { next: 'Once it opens again, the next check clears the mark. Or “Remove…” takes it off the list.' })] },
        { label: 'Finding a file', steps: [
          st('files', { overlay: 'sort' }, 'Sort', 'Date added, newest first, to start.', 'Closes it, searches “minutes”'),
          st('files', { q: 'minutes', nomatch: true }, 'No files match', null, 'Taps <b>Clear search</b>', 'Clear search')] },
        { label: 'Filters that find nothing', steps: [
          st('files', { fkind: 7 }, 'Nothing matches these filters', null, 'Taps <b>Clear filters</b>', 'Clear filters')] },
        { label: 'Large icons', steps: [
          st('files', { view: 'grid' }, 'Large icons', 'Each member’s choice of view is kept.')] },
        { label: 'A member opens a file', steps: [
          st('files-block', {}, 'Home: Recently shared files', 'The 3 newest.', 'Taps <b>All files</b>', 'All files', M),
          st('files', { role: 'member' }, 'Shared files', 'No Add button and no menus.', 'Taps a file', 'Rush week schedule', { role: 'member', next: 'It opens in Google, in a new tab.' })] },
        { label: 'Nothing shared yet', steps: [
          st('files', { empty: true, role: 'member' }, 'Shared files', '“Files your officers share show up here.”', null, null, M),
          st('files-manage', { empty: true }, 'Manage shared files', '“Add the files the chapter needs, like schedules and handbooks.”', null, null)] },
        { label: 'Loading, or it fails', steps: [
          st('files', { loading: true }, 'Loading', '3 skeleton rows.', null, null, M),
          st('files', { failed: true }, 'The page failed to load', null, 'Taps <b>Try again</b>', 'Try again', M)] }
      ] },

    /* ---------- Group email, after sending ---------- */
    { page: P, id: 'com-email-sent', title: 'After a group email is sent', who: ['Officer with “email members”'], ref: 'Layout › Group email › The email’s page',
      intro: 'The email’s page shows delivery as copies go out. Sending carries on if the officer leaves. Addresses that bounce are skipped and listed.',
      lanes: [
        { label: 'The usual way', steps: [
          st('email-sent', { state: 'sending', toast: 'sending' }, 'Still sending', '40 of 82 sent, with a bar.', 'The copies finish going out', null, { id: 'es' }),
          st('email-sent', {}, 'Sent, 2 skipped', 'Their email bounces, so HQ didn’t send to them.', 'Taps <b>Correct them in Membership</b>', 'Correct them in Membership', { scroll: SKIPPED }),
          st('members', { qBounce: true }, 'The officer table: Email bounces', 'The link opens the officer table filtered to Email bounces, with Noah and Grace, the two skipped. Their addresses are corrected in its cells.', null, null, { next: 'Then the officer emails them directly.' })] },
        { label: 'Nobody skipped', steps: [st('email-sent', { noskip: true }, 'Sent to everyone')] },
        { label: 'Gmail’s daily limit is reached', from: 'es', act: 'Gmail stops for the day', steps: [
          st('email-sent', { state: 'limit' }, 'Daily limit reached', 'HQ sends the other 42 on Tue, Mar 16 from 8:00 AM. Nobody gets a second copy.')] },
        { label: 'Gmail can’t be reached', from: 'es', act: 'The Google connection breaks', steps: [
          st('email-sent', { state: 'nogmail' }, 'HQ can’t reach Gmail', 'It keeps trying. Admins see it on the System page.')] },
        { label: 'Coming back later', steps: [
          st('group-email', { sending: true }, 'Group email', 'The newest has a Sending label.', 'Taps it', 'Sunday’s meeting moves to Room 220'),
          st('email-sent', { loading: true }, 'Loading', null, 'It loads'),
          st('email-sent', { state: 'sending' }, 'Still sending', 'The figure refreshes every few seconds.')] }
      ] },

    /* ---------- Unsubscribe ---------- */
    { page: P, id: 'com-unsub', title: 'Turning off emails from an email', who: ['Every member'], ref: 'Layout › Member settings › The unsubscribe page',
      intro: 'Every notification email ends with “Turn off these emails”. Group emails from officers aren’t notifications, so they have no such link.',
      lanes: [
        { label: 'The usual way', steps: [
          st('unsubscribe', {}, 'Emails turned off', 'Signed in or not. The kind is named in its own words.', 'Taps <b>Undo</b>', 'Undo', { role: 'member', id: 'un' }),
          st('unsubscribe', { state: 'undone' }, 'Emails turned back on', null, null, null, M)] },
        { label: 'Changing more than one kind', from: 'un', act: 'Taps <b>Notification settings</b>', steps: [
          st('set-notifications', { push: 'on', member: true }, 'Notification settings', null, null, null, M)] },
        { label: 'An old or changed link', steps: [
          st('unsubscribe', { state: 'bad' }, 'This link doesn’t work anymore', null, 'Taps <b>Notification settings</b>', 'Notification settings', M),
          st('set-notifications', { push: 'on', member: true }, 'Notification settings', null, null, null, M)] }
      ] },

    /* ---------- Notification settings ---------- */
    { page: P, id: 'com-notif', title: 'Choosing how notifications reach me', who: ['Every member'], ref: 'Layout › Member settings › Notifications',
      intro: 'Everything shows in HQ. Each kind can also come by push, by email, both or neither. Each checkbox saves as it changes, so there’s no Save button.',
      lanes: [
        { label: 'The usual way', steps: [
          st('set-notifications', { push: 'on', member: true }, 'Notifications', 'Push is on for this device.', 'Ticks a box', null, { role: 'member', id: 'nt' }),
          st('set-notifications', { push: 'on', member: true, over: { '0.2.1': 1 }, toast: U.toast('Saved.') }, 'Saved', null, null, null, M)] },
        { label: 'Saving fails', from: 'nt', act: 'Ticks a box', steps: [
          st('set-notifications', { push: 'on', member: true, toast: U.toast('Couldn’t save. Try again.', 'error') }, 'Couldn’t save', 'The box goes back.', null, null, M)] },
        { label: 'Offline', from: 'nt', act: 'Loses the connection', steps: [
          st('set-notifications', { push: 'on', member: true, offline: true }, 'Nothing that saves can be used', null, null, null, M)] },
        { label: 'Push isn’t on for this device (an officer, with For officers)', steps: [
          st('set-notifications', { push: 'off' }, 'Push is off here', null, 'Taps <b>Turn on push for this device</b>', 'Turn on push for this device', { next: 'The browser asks. Allowed: the toast “Push is on for this device.”' })] },
        { label: 'The browser blocks notifications', steps: [
          st('set-notifications', { push: 'blocked', member: true }, 'Blocked in this browser', 'Allow them in the browser’s site settings.', null, null, M)] },
        { label: 'An iPhone without HQ on the Home Screen', steps: [
          st('set-notifications', { push: 'ios', member: true }, 'Add HQ to the Home Screen', null, 'Taps <b>How to add HQ</b>', 'How to add HQ', M),
          st('help', {}, 'Help', null, null, null, M)] },
        { label: 'Loading, or it fails', steps: [
          st('set-notifications', { loading: true }, 'Loading', 'The header row and 5 skeleton rows.', 'It fails to load', null, M),
          st('set-notifications', { failed: true }, 'The page failed to load', null, 'Taps <b>Try again</b>', 'Try again', M)] }
      ] },

    /* ---------- Settings itself ---------- */
    { page: P, id: 'com-settings', title: 'Finding Settings, and privacy', who: ['Every member'], ref: 'Layout › Member settings › Getting there; Privacy',
      intro: 'Settings is one page. Under You: Account, Notifications, Google Calendar and Privacy. People who can change something for the chapter also see Chapter groups under it. The account menu has it on every size: from the avatar on phones and tablets, and from the account button at the bottom of the sidebar on desktop. On phones and tablets, More has it too.',
      lanes: [
        { label: 'On desktop', steps: [
          st('home', {}, 'Home', 'The account button sits at the bottom of the sidebar: avatar, name and arrows.', 'Clicks the account button', 'Alex Kim', MD),
          st('overlay', { kind: 'account' }, 'The account menu', 'It opens upward from the account button.', 'Clicks <b>Settings</b>', 'Settings', o(MD, { hitLast: true })),
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true }, 'Settings opens Account', 'The sub-navigation lists each group.', 'Taps <b>Notifications</b>', 'Notifications', MD),
          st('set-notifications', { push: 'on', member: true }, 'Notifications', null, 'Taps <b>Privacy</b>', 'Privacy', MD),
          st('set-privacy', {}, 'Privacy', null, null, null, MD)] },
        { label: 'On a phone', steps: [
          st('overlay', { kind: 'more' }, 'More', 'Settings comes before Help.', 'Taps <b>Settings</b>', 'Settings', M),
          st('settings', { push: 'on' }, 'Settings', 'Each group with its summary line.', null, null, M)] },
        { label: 'Turning off recordings', steps: [
          st('set-privacy', {}, 'Record my visits: on', 'Names, numbers and anything typed show as blank blocks.', 'Turns the switch off', null, M),
          st('set-privacy', { rec: false, toast: U.toast('Saved.') }, 'Off', 'HQ still sends error reports, without names or anything typed.', null, null, M)] }
      ] },

    /* ---------- Google sign-in ---------- */
    { page: P, id: 'com-google', title: 'Connecting Google sign-in', who: ['Every member'], ref: 'Layout › Member settings › Account › Sign in with Google',
      intro: 'A connected Google account must use the sign-in email. While it’s connected, the email can’t change. A member needs a password before they can disconnect it.',
      lanes: [
        { label: 'The usual way', steps: [
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true }, 'Not connected', null, 'Taps <b>Continue with Google</b>', 'Continue with Google', M),
          st('set-account', { google: 'connecting', tf: 'optional', emailCodes: true }, 'Connecting…', 'Google’s own screen opens.', 'Chooses the account on Google’s screen', null, { role: 'member', id: 'gg' }),
          st('set-account', { google: 'connected', tf: 'optional', emailCodes: true, toast: U.toast('Connected.') }, 'Connected', 'Toast: “Connected.” The Email row is no longer a link.', null, 'Disconnect', { role: 'member', id: 'gok' })] },
        { label: 'Cancelled on Google’s screen', from: 'gg', act: 'Cancels', steps: [
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true, flash: 'cancelled' }, 'Google wasn’t connected', null, null, null, M)] },
        { label: 'A Google account with a different email', from: 'gg', act: 'Chooses sam.kim@gmail.com', steps: [
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true, flash: 'mismatch' }, 'Uses a different email', 'Choose the matching account, or change the email first.', null, null, M)] },
        { label: 'Another member already connected it', from: 'gg', act: 'Chooses that account', steps: [
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true, flash: 'taken' }, 'Connected to another HQ account', null, null, null, M)] },
        { label: 'Google refused or failed', from: 'gg', act: 'Google says no', steps: [
          st('set-account', { google: 'none', tf: 'optional', emailCodes: true, flash: 'failed' }, 'Couldn’t connect to Google', null, 'Taps <b>Try again</b>', 'Try again', M)] },
        { label: 'Disconnecting', from: 'gok', act: 'Taps <b>Disconnect…</b>', steps: [
          st('set-account', { google: 'connected', tf: 'optional', emailCodes: true, overlay: 'gdisc' }, 'Disconnect Google sign-in?', 'Google Calendar stays connected.', 'Taps <b>Disconnect</b>', 'Disconnect', { role: 'member', hitLast: true, next: 'Back to “Not connected”, with the toast “Disconnected.”' })] }
      ] },

    /* ---------- Two-step sign-in ---------- */
    { page: P, id: 'com-twostep', title: 'Two-step sign-in from Settings', who: ['Every member'], ref: 'Layout › Member settings › Account › Two-step sign-in',
      intro: 'The system admin decides for the whole chapter: Off (no box), Optional (each member chooses) or Required (it can’t be turned off). Changing anything asks for the password.',
      lanes: [
        { label: 'Setting it up (Optional)', steps: [
          st('set-account', { google: 'none', tf: 'off' }, 'Two-step sign-in: Off', 'A member who signs in with a password.', 'Taps <b>Set up two-step sign-in</b>', 'Set up two-step sign-in', M),
          st('set-account', { google: 'none', tf: 'off', overlay: 'tfsetup', pw: 'typed' }, 'Password first', 'Changing two-step sign-in always asks for the password.', 'Types the password, taps <b>Continue</b>', 'Continue', o(M, { hitLast: true })),
          st('set-tfsetup', { fresh: true }, 'Set up two-step sign-in', 'Add HQ to the authenticator app, then type the 6-digit code it shows.', 'Taps <b>Verify</b>', 'Verify', { role: 'member', id: 'tv', next: 'Back to Account, where the box reads On.' })] },
        { label: 'Wrong code', from: 'tv', act: 'Types an old code', steps: [
          st('set-tfsetup', { fresh: true, wrong: true }, 'That code didn’t work', 'Try the newest code in the app.', null, null, M)] },
        { label: 'Changing the authenticator app', steps: [
          st('set-account', { google: 'connected', tf: 'required' }, 'On, and required', 'It can’t be turned off.', 'Taps <b>Change</b>', 'Change', o(M, { hitN: 2 })),
          st('set-account', { google: 'connected', overlay: 'tfchange' }, 'Password first', 'The current app keeps working until the new one is set up.', 'Types the password, taps <b>Continue</b>', 'Continue', M),
          st('set-tfsetup', {}, 'Change authenticator app', null, 'Taps <b>Verify</b>', 'Verify', { role: 'member', next: 'Back to Account, with the toast “Authenticator app changed.”' })] },
        { label: 'New backup codes', steps: [
          st('set-account', { google: 'connected', tf: 'low', bounce: true }, '2 of 10 left', 'The count turns attention-colored beside the button that fixes it.', 'Taps <b>Make new codes…</b>, types the password, confirms', 'Make new codes', { role: 'member', id: 'nc' }),
          st('set-codes', {}, 'Save your new backup codes', 'Done waits until the box is ticked.', 'Ticks “I’ve saved my backup codes”', 'I’ve saved my backup codes', M),
          st('set-codes', { ticked: true }, 'Ticked', null, 'Taps <b>Done</b>', 'Done', { role: 'member', next: 'Back to Account, with the toast “New backup codes saved.”' })] },
        { label: 'Wrong password', from: 'nc', act: 'Types the wrong password', steps: [
          st('set-account', { google: 'connected', tf: 'low', overlay: 'tfcodes', pw: 'wrong' }, 'That’s not your password', 'The field is emptied.', null, null, M)] },
        { label: 'Turning it off (Optional only)', steps: [
          st('set-account', { google: 'connected', tf: 'optional', overlay: 'tfoff', pw: 'typed' }, 'Turn off two-step sign-in?', 'The app and backup codes stop working.', 'Taps <b>Turn off</b>', 'Turn off', o(M, { hitLast: true })),
          st('set-account', { google: 'connected', tf: 'off', toast: U.toast('Two-step sign-in turned off.') }, 'Off', null, null, null, M)] },
        { label: 'The system admin turned it off', steps: [
          st('set-account', { google: 'none', tf: 'sysoff' }, 'No two-step box', 'What members set up is kept in case it’s turned back on.', null, null, M)] }
      ] },

    /* ---------- Password ---------- */
    { page: P, id: 'com-password', title: 'Changing my password', who: ['Every member'], ref: 'Layout › Member settings › Change password',
      intro: 'Changing the password signs the member out on their other devices. A field with an error is emptied; the others keep what was typed.',
      lanes: [
        { label: 'The usual way', steps: [
          st('set-account', { google: 'connected', tf: 'required' }, 'Settings › Account', null, 'Taps <b>Password</b>', 'Password', M),
          st('set-password', {}, 'Change password', null, 'Fills it in, taps <b>Change password</b>', 'Change password', { role: 'member', id: 'pw' }),
          st('set-password', { filled: true, saving: true }, 'Changing…', null, null, null, M),
          st('set-account', { google: 'connected', toast: U.toast('Password changed. You’re signed out on your other devices.') }, 'Back to Account', null, null, null, M)] },
        { label: 'Wrong current password', from: 'pw', act: 'Taps <b>Change password</b>', steps: [
          st('set-password', { errors: { cur: 'That’s not your current password.' } }, 'That’s not your current password', null, null, null, M)] },
        { label: 'Too short, and not matching', from: 'pw', act: 'Taps <b>Change password</b>', steps: [
          st('set-password', { errors: { neu: 'Use at least 8 characters.', conf: 'The new passwords don’t match.' } }, 'Fix 2 problems', null, null, null, M)] },
        { label: 'Too many tries', from: 'pw', act: 'Keeps trying', steps: [
          st('set-password', { many: true }, 'Try again in a few minutes', null, null, null, M)] }
      ] },

    /* ---------- Money: dues and late fees ---------- */
    { page: P, id: 'com-dues', title: 'Setting dues and late fees', who: ['Treasurer'], ref: 'Layout › Money › Dues and fees; Setting dues; Late fees',
      intro: 'Saving dues asks first, because it changes what many people owe. Late fees are off to start, come at most once per term’s dues, and never go back in time.',
      lanes: [
        { label: 'Setting a term’s dues', steps: [
          st('money', { tab: 'dues', none: true, noFees: true }, 'No dues set yet', null, 'Taps <b>Set dues</b>, fills in the form, taps <b>Save dues</b>', 'Set dues', DK),
          st('money-dues-form', { mode: 'new', overlay: 'confirm' }, 'Set Spring 2027 dues?', 'Lists what each account type will owe, the types that follow another one under their own names.', 'Taps <b>Set dues</b>', 'Set dues', DK),
          st('money', { tab: 'dues', fresh: true, noFees: true, toast: U.toast('Saved.') }, 'Dues and fees', 'Toast: “Saved.” Each account type’s amount. Nobody has paid yet.', null, null, DK)] },
        { label: 'Changing them', steps: [
          st('money', { tab: 'dues' }, 'Dues and fees', null, 'Taps <b>Edit</b>', 'Edit', DK),
          st('money-dues-form', {}, 'Spring 2027 dues', 'Actives changed to $90.00, and Leave of absence to 0.00. Half actives and Bad standing follow Actives.', 'Taps <b>Save dues</b>', 'Save dues', o(DK, { id: 'df' })),
          st('money-dues-form', { overlay: 'confirm' }, 'Change Spring 2027 dues?', 'Lists only what changes, including the types that follow Actives, and how many had paid in full. Payments stay, and changed dues keep their own amount.', 'Taps <b>Change dues</b>', 'Change dues', DK)] },
        { label: 'Something’s missing', from: 'df', act: 'Taps <b>Save dues</b>', steps: [
          st('money-dues-form', { errors: true }, 'Fix 2 problems', 'A due date, and an amount in dollars and cents.', null, null, DK)] },
        { label: 'Turning on late fees', steps: [
          st('money', { tab: 'dues' }, 'Dues and fees', null, 'Taps <b>Late fees</b>', 'Late fees', DK),
          st('money-late-fees', { hitCheck: true }, 'Late fees: off', 'For dues only.', 'Ticks “Add a late fee automatically”', null, DK),
          st('money-late-fees', { on: true }, 'Amount and grace period', 'The line says when the fee is added.', 'Taps <b>Save changes</b>', 'Save changes', o(DK, { id: 'lf' })),
          st('money-late-fees', { on: true, overlay: 'confirm' }, 'Turn on late fees?', '7 members owe Spring 2027 dues now.', 'Taps <b>Turn on late fees</b>', 'Turn on late fees', DK),
          st('money', { tab: 'dues', lateOn: true }, 'Late fees on', 'Toast: “Saved.”', null, null, DK)] },
        { label: 'This term’s grace period has ended', from: 'lf', act: 'Turns them on after the grace period ended', steps: [
          st('money-late-fees', { on: true, passed: true }, 'Starts with the next dues', 'Late fees never go back in time.', null, null, DK)] }
      ] },

    /* ---------- Money: one-off fees ---------- */
    { page: P, id: 'com-fees', title: 'One-off fees', who: ['Treasurer'], ref: 'Layout › Money › Add fee; Dues and fees',
      intro: 'A fee goes to the members chosen. Changing its amount asks first. A fee someone has paid toward can’t be lowered below that, or removed.',
      lanes: [
        { label: 'Adding a fee for many', steps: [
          st('money', { tab: 'dues', noTicket: true }, 'Dues and fees', 'One one-off fee so far.', 'Taps <b>Add fee</b>', 'Add fee', DK),
          st('money', { tab: 'dues', noTicket: true, overlay: 'fee' }, 'Add fee', 'Spring formal ticket, $40.00, for the Spring formal guests group: 23 members.', 'Taps <b>Add fee for 23 members</b>', 'Add fee for 23 members', o(DK, { next: 'Toast: “Added Spring formal ticket for 23 members.”' }))] },
        { label: 'Changing its amount', steps: [
          st('money', { tab: 'dues', overlay: 'editfee' }, 'Edit fee', 'From the fee’s “…”. It changes for everyone who has it.', 'Changes it to $45.00, taps <b>Save fee</b>', 'Save fee', DK),
          st('money', { tab: 'dues', overlay: 'changefee' }, 'Change Spring formal ticket to $45.00?', '23 members will owe $5.00 more, 19 of them after paying in full.', 'Taps <b>Change fee</b>', 'Change fee', DK)] },
        { label: 'Removing it', steps: [
          st('money', { tab: 'dues', photo: true, menu: 'fee0' }, 'Chapter photo', 'Nobody has paid it yet.', 'Taps <b>Remove fee…</b>', 'Remove fee', o(DK, { scroll: 160 })),
          st('money', { tab: 'dues', photo: true, overlay: 'removefee' }, 'Remove Chapter photo?', '12 members won’t owe it.', 'Taps <b>Remove fee</b>', 'Remove fee', DK)] },
        { label: 'A fee for one member', steps: [
          st('money-member', {}, 'Jordan Lee’s account', null, 'Taps <b>Add fee</b>', 'Add fee', DK),
          st('money-member', { overlay: 'fee' }, 'Add fee', 'Jordan Lee is already chosen.', 'Taps <b>Add fee</b>', null, DK)] },
        { label: 'Lowering or removing a fee someone has paid toward', steps: [
          st('money', { tab: 'dues', overlay: 'editfee', feeAmt: '20.00' }, 'Edit fee', '19 members have paid $40.00 toward the Spring formal ticket.', 'Changes it to $20.00, taps <b>Save fee</b>', 'Save fee', o(DK, { id: 'fp' })),
          st('money', { tab: 'dues', overlay: 'editfeepaid' }, 'Refused under the amount', '“19 members have paid up to $40.00 toward Spring formal ticket. Enter $40.00 or more, or change those payments first.” Nothing changes.', null, null, DK)] },
        { label: 'Removing it instead', from: 'fp', act: 'Taps <b>Remove fee…</b> from the fee’s “…”', steps: [
          st('money', { tab: 'dues', overlay: 'removefeepaid' }, 'Spring formal ticket can’t be removed', 'A refusing dialog in place of the confirmation, with only a Close button.', null, null, DK)] },
        { label: 'Removing one member’s fee', steps: [
          st('money-member', { overlay: 'removefee' }, 'Remove Spring formal ticket?', 'From the fee’s “…” in Jordan Lee’s History. Only Jordan stops owing it.', 'Taps <b>Remove fee</b>', 'Remove fee', DK)] }
      ] },

    /* ---------- Money: fixing one member's account ---------- */
    { page: P, id: 'com-member-money', title: 'Changing one member’s dues, and fixing payments', who: ['Treasurer'], ref: 'Layout › Money › A member’s account; Change dues',
      intro: 'HQ has no dues waivers. A member asks outside HQ, and the Treasurer changes that member’s dues here, with a note only money officers see. HQ never records more than is owed.',
      lanes: [
        { label: 'Changing their dues', steps: [
          st('money-member', {}, 'Jordan Lee’s account', null, 'Taps <b>Change dues…</b>', 'Change dues', o(DK, { id: 'ma' })),
          st('money-member', { overlay: 'change' }, 'Change Jordan Lee’s dues', 'A new amount and a note saying why.', 'Taps <b>Change dues</b>', 'Change dues', o(DK, { id: 'cd', hitLast: true })),
          st('money-member', { changed: true }, 'Changed', 'History shows who, the amounts, and the note behind a lock. Jordan never sees the note.', null, null, o(DK, { id: 'chg' }))] },
        { label: 'Down to what’s already paid', from: 'cd', act: 'Types 30.00, what Jordan has paid', steps: [
          st('money-member', { overlay: 'changezero' }, 'This also ticks off the dues task', 'Jordan has paid $30.00, so $30.00 pays the dues off: “This also ticks off Jordan’s dues task.” (0.00 does this only for a member who has paid nothing.)', null, null, DK)] },
        { label: 'Below what’s paid, or no note', from: 'cd', act: 'Taps <b>Change dues</b>', steps: [
          st('money-member', { overlay: 'changeerr' }, 'Fix 2 problems', 'Jordan has paid $30.00, so $30.00 or more. And a note is required.', null, null, DK)] },
        { label: 'Dues owed for two terms', from: 'ma', act: 'Taps <b>Change dues…</b>', steps: [
          st('money-member', { overlay: 'changemulti' }, 'Choose which dues', 'A Dues select comes first.', null, null, DK)] },
        { label: 'Putting them back', from: 'chg', act: 'Opens the change’s “…”, taps <b>Put back to $85.00…</b>', steps: [
          st('money-member', { changed: true, overlay: 'putback' }, 'Put Jordan Lee’s dues back to $85.00?', 'Jordan will owe $40.00 more.', 'Taps <b>Put back</b>', 'Put back', DK)] },
        { label: 'A payment recorded wrong', steps: [
          st('money-member', { overlay: 'editpay' }, 'Edit payment', 'From the payment’s “…”.', 'Taps <b>Save payment</b>', 'Save payment', DK)] },
        { label: 'A payment that shouldn’t be there', steps: [
          st('money-member', { overlay: 'removepay' }, 'Remove this payment?', 'Jordan will owe $30.00 more. The audit log keeps a record.', 'Taps <b>Remove payment</b>', 'Remove payment', DK)] }
      ] },

    /* ---------- Money: the ledger ---------- */
    { page: P, id: 'com-ledger', title: 'Keeping the ledger', who: ['Officer with “manage the ledger”'], ref: 'Layout › Money › Ledger; Add entry',
      intro: 'Money in and out, by category. Dues payments aren’t added here automatically. Money out against a budget counts toward it.',
      lanes: [
        { label: 'Adding an entry', steps: [
          st('money', { tab: 'ledger' }, 'The ledger', 'Net and totals follow the filters.', 'Taps <b>Add entry</b>', 'Add entry', o(DK, { id: 'lg' })),
          st('money', { tab: 'ledger', overlay: 'entryfresh' }, 'Add entry', 'Nothing chosen to start.', 'Taps <b>Money out</b>', 'Money out', o(DK, { id: 'ef' })),
          st('money', { tab: 'ledger', overlay: 'entryout' }, 'Money out', 'A budget is optional.', 'Taps <b>Add entry</b>', 'Add entry', o(DK, { id: 'eo', hitLast: true, next: 'Toast: “Added.”' }))] },
        { label: 'Going over a budget', from: 'eo', act: 'Types 145.00, picks VP Leadership', steps: [
          st('money', { tab: 'ledger', overlay: 'entryover' }, 'Going over a budget', 'A warning under the select. It can still be saved.', null, null, DK)] },
        { label: 'A new category', from: 'ef', act: 'Taps <b>Money in</b>, picks “New category…”', steps: [
          st('money', { tab: 'ledger', overlay: 'newcat' }, 'New category', 'A text field, with “Choose from the list”.', null, null, DK)] },
        { label: 'Fixing an entry', from: 'lg', act: 'Taps a row', steps: [
          st('money', { tab: 'ledger', overlay: 'editentry' }, 'Edit entry', null, 'Taps <b>Save entry</b>', 'Save entry', o(DK, { next: 'Toast: “Saved.”' }))] },
        { label: 'Deleting an entry', from: 'lg', act: 'Taps a row, then <b>Delete entry…</b>', steps: [
          st('money', { tab: 'ledger', overlay: 'delentry' }, 'Delete this entry?', 'It comes off the ledger and its budget.', 'Taps <b>Delete entry</b>', 'Delete entry', o(DK, { next: 'Toast: “Deleted.”' }))] },
        { label: 'Filtering and downloading', steps: [
          st('money', { tab: 'ledger', filtered: true }, 'Filtered by category', null, 'Taps <b>Download CSV</b>', 'Download CSV', DK),
          st('money', { tab: 'ledger', filtered: true, toast: U.toast('Downloaded ledger-2027-01-26-to-2027-05-14.csv.') }, 'Downloaded', 'Every entry that matches, not only the page shown.', null, null, DK)] },
        { label: 'Nothing matches', steps: [
          st('money', { tab: 'ledger', filtered: true, cat: 'Supplies', dates: true }, 'Nothing matches these filters', null, 'Taps <b>Clear filters</b>', 'Clear filters', DK)] },
        { label: 'Nothing recorded yet', steps: [
          st('money', { tab: 'ledger', empty: true }, 'Nothing in the ledger yet', null, null, null, DK)] }
      ] },

    /* ---------- Money: budgets ---------- */
    { page: P, id: 'com-budgets', title: 'Budgets', who: ['Officer with “manage the ledger”', 'Committee chair'], ref: 'Layout › Money › Budgets; A budget; New budget',
      intro: 'A budget is for one group or position, for a term. The Treasurer and the President see every budget. Others see only the budgets they’re allowed to, read only.',
      lanes: [
        { label: 'Giving a budget', steps: [
          st('money', { tab: 'budgets' }, 'Budgets', 'A meter for each.', 'Taps <b>New budget</b>', 'New budget', o(DK, { id: 'bg' })),
          st('money', { tab: 'budgets', overlay: 'budget' }, 'New budget', 'For, term, amount, and who can see it.', 'Taps <b>Create budget</b>', 'Create budget', o(DK, { id: 'nb' }))] },
        { label: 'It already has one', from: 'nb', act: 'Taps <b>Create budget</b>', steps: [
          st('money', { tab: 'budgets', overlay: 'budgetdup' }, 'Already has a Spring 2027 budget', null, 'Taps <b>Open it</b>', 'Open it', DK)] },
        { label: 'Spending from a budget', from: 'bg', act: 'Taps <b>Service Committee</b>', steps: [
          st('money-budget', {}, 'Service Committee', 'Spending against it, with a Total row.', 'Taps <b>Record spending</b>', 'Record spending', o(DK, { id: 'bd' })),
          st('money-budget', { overlay: 'record' }, 'Money out, this budget chosen', null, 'Fills it in, taps <b>Record spending</b>', 'Record spending', o(DK, { hitLast: true, next: 'Toast: “Added.”' }))] },
        { label: 'Over budget', from: 'bg', act: 'Taps <b>Fellowship Committee</b>', steps: [
          st('money-budget', { over: true }, 'Over budget', 'The label says so, and the facts say how much over.', null, null, DK)] },
        { label: 'Who can see it', from: 'bd', act: 'Taps <b>Change</b> under Who can see this', steps: [
          st('money-budget', { overlay: 'vis' }, 'Who can see this budget', 'The chair, the executive board, and chosen people and groups.', 'Taps <b>Save</b>', 'Save', DK)] },
        { label: 'Editing it', from: 'bd', act: 'Taps <b>Edit budget</b>', steps: [
          st('money-budget', { overlay: 'edit' }, 'Edit budget', null, 'Taps <b>Save budget</b>', 'Save budget', DK)] },
        { label: 'Deleting it', from: 'bd', act: 'Taps <b>Delete budget…</b>', steps: [
          st('money-budget', { overlay: 'delete' }, 'Delete Service Committee’s budget?', 'Its entries stay in the ledger, without a budget.', 'Taps <b>Delete budget</b>', null, DK)] },
        { label: 'A chair who sees only some budgets', steps: [
          st('money', { role: 'viewer' }, 'Money: only Budgets', 'Only Money under Officer, no Admin items.', 'Taps <b>Service Committee</b>', 'Service Committee', o(DK, { role: 'money-only' })),
          st('money-budget', { role: 'viewer' }, 'Read only', 'Nothing to press, and spending rows don’t open.', null, null, o(DK, { role: 'money-only' }))] },
        { label: 'No budgets yet', steps: [
          st('money', { tab: 'budgets', empty: true }, 'No budgets for Spring 2027', null, null, null, DK)] }
      ] },

    /* ---------- The store, the Treasurer's side ---------- */
    { page: P, id: 'com-store', title: 'Running the store', who: ['Manage the store'], ref: 'Layout › The chapter store',
      intro: 'Members pay on Venmo, outside HQ. Whoever has Manage the store (the Treasurer, to start) adds items, marks orders paid, then picked up, and can cancel an order that isn’t paid. A store order is never a recorded payment.',
      lanes: [
        { label: 'Adding an item', steps: [
          st('store', { role: 'treasurer' }, 'Store: Items', 'A hidden item shows with a Hidden label.', 'Taps <b>New item</b>', 'New item', o(DK, { id: 'si', full: true })),
          st('store-item-form', { mode: 'new' }, 'New item', 'Blank to start: name, sizes and prices, and “Show in the store”.', 'Fills it in, taps <b>Create item</b>', 'Create item', DK)] },
        { label: 'Marking an order paid', from: 'si', act: 'Taps <b>Orders</b>', steps: [
          st('store-orders', {}, 'Orders not paid', 'Jordan Lee’s service polo, order 1041, is second.', 'Taps <b>Mark paid</b> on Jordan’s order', 'Mark paid', o(DK, { id: 'so', hitN: 2 })),
          st('store-orders', { markedPaid: true }, 'Marked paid', 'The order drops out of Not paid. Undo lasts 8 seconds, and Jordan is notified once it’s gone.', null, null, DK)] },
        { label: 'Several at once', from: 'so', act: 'Ticks three orders', steps: [
          st('store-orders', { selected: true }, 'Three selected', null, 'Taps <b>Mark paid</b>', 'Mark paid', DK)] },
        { label: 'Cancelling an order', from: 'so', act: 'Opens the “…” on Alex Kim’s order, taps <b>Cancel order…</b>', steps: [
          st('store-orders', { overlay: 'cancel', which: '1042' }, 'Cancel Alex Kim’s order 1042?', 'Red “Cancel order” and “Keep order”, so two buttons never both say Cancel.', 'Taps <b>Cancel order</b>', 'Cancel order', DK)] }
      ] },

    /* ---------- Offline and errors ---------- */
    { page: P, id: 'com-errors', title: 'When something fails', who: ['Every member'], ref: 'Components › Error states; Flash; Toast',
      intro: 'HQ says what failed and how to try again. What was typed stays. Offline, nothing that saves can be used until HQ is back online.',
      lanes: [
        { label: 'Offline', steps: [
          st('offline', {}, 'You’re offline', 'A flash under the app bar. Changes won’t save.', 'Opens a page that isn’t loaded', null, M),
          st('offline', { page: true }, 'The offline page', 'HQ needs a connection to load it.', 'Taps <b>Try again</b>', 'Try again', M)] },
        { label: 'A page fails to load', steps: [
          st('errors', { kind: 'failed', title: 'Members', nav: 'roster' }, 'HQ couldn’t load this page', null, 'Taps <b>Try again</b>', 'Try again', M)] },
        { label: 'One box fails', steps: [
          st('home', { taskFail: true }, 'Couldn’t load your tasks', 'The rest of the page works.', 'Taps <b>Try again</b>', 'Try again', o(M, { scroll: 960 }))] },
        { label: 'An action fails', steps: [
          st('toastDemo', { error: true }, 'Couldn’t sign you up', 'An error toast stays until dismissed. The button is back to normal.', null, null, M)] },
        { label: 'Something goes wrong in HQ', steps: [
          st('errors', { kind: 'crash', title: 'Members', nav: 'roster' }, 'Something went wrong on this page', 'Reported automatically. The menu still works.', 'Taps <b>Reload page</b>', 'Reload page', M)] },
        { label: 'Signed out while saving', steps: [
          st('errors', { kind: 'signedout' }, 'You’re signed out', 'What was typed is kept.', 'Taps <b>Sign in</b>', 'Sign in', M),
          st('signin', {}, 'Sign in', 'Then back to the form, filled in as it was.', null, null, M)] },
        { label: 'No permission', steps: [
          st('errors', { kind: 'permission', title: 'Money', nav: 'money' }, 'You don’t have permission to see this', 'Ask an admin if you think you should.', null, null, M)] },
        { label: 'Not found', steps: [
          st('errors', { kind: 'notfound' }, 'This event doesn’t exist or was deleted', null, 'Taps <b>Back to Events</b>', 'Back to Events', M),
          st('events', {}, 'Events', null, null, null, M)] },
        { label: 'Admins only: Google disconnected', steps: [
          st('errors', { kind: 'google' }, 'HQ can’t send email', 'On every page, until it’s reconnected.', 'Taps <b>Reconnect</b>', 'Reconnect')] }
      ] }
  ]);
})();
