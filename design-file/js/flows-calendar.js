/* Flows: Events and its calendar views, Google Calendar, free time, sharing, guests, carpools, and cancelling or deleting an event.
   Every step is a screen state the design file already draws (see flows.js for how a flow is put together). */
(function () {
  var st = window.FLOWS.st, M = window.FLOWS.M, U = window.U;
  // Options: o({ id: 'x' }, M) merges any number of option objects.
  function o() { var x = {}; for (var i = 0; i < arguments.length; i++) for (var k in arguments[i]) x[k] = arguments[i][k]; return x; }
  var DK = { size: 'desktop' }, DKM = { size: 'desktop', role: 'member' };
  var ALL_HIDDEN = ['Service', 'Fellowship', 'Leadership', 'Chapter meetings', 'Socials', 'Potential New Member program', 'Gamma Omicron', 'Personal', 'CS classes', 'Holidays in United States'];
  var POP = '18:BeachcleanupatMissionBay', SIGNED = {}; SIGNED[POP] = { k: 's' }; // the beach cleanup, signed up for from the popover
  // px down the organiser’s phone event page to show the sign-up list’s guest rows (with and without a toast)
  var GUEST_LIST = 760, GUEST_LIST_T = 1000;

  window.FLOWS.add([
    /* ---------- Events and its calendar views ---------- */
    { page: 'Calendar and Google', id: 'cal-views', title: 'Moving around Events and its calendar', who: ['Every member'], ref: 'Screens designed so far › Events and the calendar; Components › Calendar entry, month grid, time grid, list',
      intro: 'Events is one page for every chapter calendar the member can see, as a list or on a calendar, with their own Google events once they connect. Phones have List, Day and Month; laptops have List, Day, Week and Month. The first time, phones open on List and laptops on Month; after that, HQ remembers the last view. The title, the view switch, Previous, Next and Today never scroll away.',
      lanes: [
        { label: 'On a laptop: the four views', steps: [
          st('events', { view: 'month', sel: 18 }, 'Month', 'Up to three lines a day: signed-up events first, in their calendar’s muted fill, then other chapter events, then their own Google events.', 'Clicks <b>Week</b>', 'Week', o({ id: 'mo' }, DKM)),
          st('events', { view: 'week', date: 18 }, 'Week', 'Fills the screen, and only the hours scroll, opening at 7 AM. Blocks carry no icons: the fill says signed up, the overlap says clash.', 'Clicks <b>Day</b>', 'Day', o({ id: 'wk' }, DKM)),
          st('events', { view: 'day', date: 18 }, 'Day', 'Blocks show the full time and the place. CS 210 lab overlaps the beach cleanup it clashes with.', 'Clicks <b>List</b>', 'List', DKM),
          st('events', { view: 'list' }, 'List', 'The same period line as every view: March, from today. One box per day. Google rows are muted and don’t open. Your lists stay beside it.', null, null, DKM)] },
        { label: 'A day has more than three entries', from: 'mo', act: 'Clicks <b>1 more</b>', steps: [
          st('events', { view: 'month', dayPop: 18 }, 'The day popover', 'Every entry for the day.', null, null, DKM)] },
        { label: 'Clicking a chapter event', from: 'wk', act: 'Clicks an event', steps: [
          st('events', { view: 'week', date: 18, pop: POP }, 'The event popover', 'One fact per line, one sentence for where they stand (and the clash), the credit, then Open event and the event’s own action.', 'Clicks <b>Open event</b>', 'Open event', o({ id: 'pop' }, DKM)),
          st('event', { id: 'e1', my: 'none', calPR: true }, 'The event page', 'Signing up is the only way onto their calendar.', null, null, DKM)] },
        { label: 'Signing up from the popover', from: 'pop', act: 'Clicks <b>Sign up</b>', steps: [
          st('events', { view: 'week', date: 18, over: SIGNED, toast: U.toast('Signed up. Added to Google Calendar.') }, 'Signed up', 'The popover closes and the block takes the Service calendar’s muted fill.', null, null, DKM)] },
        { label: 'Nothing in that month', from: 'mo', act: 'Clicks <b>Next</b> to a month with nothing on', steps: [
          st('events', { view: 'month', later: true }, 'No events in July', 'The empty grid stays, with a muted line under the header. Today isn’t in this month, so no day is marked.', null, null, DKM)] },
        { label: 'On a phone', steps: [
          st('events', { view: 'list' }, 'List first', 'One row stays pinned under the app bar: the period, Today and View and filter, then New event for people who can create events.', 'Taps <b>View and filter</b>', 'View and filter', M),
          st('events', { view: 'list', overlay: 'cals' }, 'View and filter', 'View (List, Day, Month), Show (All events, Your sign-ups, Fits your free time) and the calendars. Choosing a view closes it.', 'Taps <b>Month</b>', 'Month', M),
          st('events', { view: 'month' }, 'Month', 'Each day shows the titles that fit, then “+N”. The grid fills the screen.', 'Taps Thu 18', 'Thu 18', M),
          st('events', { view: 'day', date: 18 }, 'Day, Thu, Mar 18', 'The week strip above the grid: one tap to any day of the week. Only the hours scroll.', 'Taps an event', 'Beach cleanup at Mission Bay', M),
          st('event', { id: 'e1', my: 'none', calPR: true }, 'The event page', 'Phones skip the popover and open the event.', null, null, M)] }
      ] },

    /* ---------- Showing or hiding calendars, and a calendar's color ---------- */
    { page: 'Calendar and Google', id: 'cal-show', title: 'Filtering events and calendars, and a calendar’s color', who: ['Every member', 'Officer who sets requirements or manages calendars'], ref: 'Events and the calendar › Filter; Components › Filter panel, Calendar color menu',
      intro: 'One Filter button chooses which events show (All events, Your sign-ups, Fits your free time) and which calendars. Nobody follows or unfollows a calendar. Each change applies at once, with no toast. People who can set a calendar’s color change it here too, for everyone.',
      lanes: [
        { label: 'Hiding calendars', steps: [
          st('events', { view: 'month', sel: 18 }, 'Month', null, 'Clicks <b>Filter</b>', 'Filter', DKM),
          st('events', { view: 'month', overlay: 'cals', hidden: ['Socials'] }, 'The Filter panel', 'Show first, then the calendars. Unticking Socials hides it at once, and Filter counts 1. Hidden Google calendars don’t count toward their free time.', 'Unticks a Google calendar too, closes it', null, DKM),
          st('events', { view: 'month', hidden: ['Socials', 'Holidays in United States'] }, 'Two calendars hidden', 'A line under the header says how many show.', 'Clicks <b>Show all</b>', 'Show all', o({ id: 'hd' }, DKM)),
          st('events', { view: 'month', sel: 18 }, 'Everything shows again', null, null, null, DKM)] },
        { label: 'Every calendar hidden', from: 'hd', act: 'Hides the rest, opens List', steps: [
          st('events', { view: 'list', hidden: ALL_HIDDEN }, 'Nothing in the calendars shown', null, 'Taps <b>Show all calendars</b>', 'Show all calendars', DKM)] },
        { label: 'On a phone', steps: [
          st('events', { view: 'list' }, 'List', null, 'Taps <b>View and filter</b>', 'View and filter', M),
          st('events', { view: 'list', overlay: 'cals' }, 'View and filter', 'The whole row is the tap target. The footer holds Clear all and a green button counting the events left.', 'Taps <b>Show 19 events</b>', null, M)] },
        { label: 'Changing a calendar’s color', steps: [
          st('events', { view: 'month', overlay: 'cals' }, 'The Filter panel', 'A color button on each HQ calendar, only for people who can set it.', 'Clicks the color button on Socials', null, DK),
          st('events', { view: 'month', overlay: 'color', colorCal: 'Socials' }, 'Color for Socials', 'Eight swatches. A click saves for everyone, with the toast “Saved.” For a requirement’s calendar it changes the requirement’s color.', null, null, DK)] }
      ] },

    /* ---------- When the calendar or Google fails ---------- */
    { page: 'Calendar and Google', id: 'cal-fail', title: 'Calendar and Google failures', who: ['Every member'], ref: 'Events and the calendar › States',
      intro: 'Chapter events and the member’s own Google events load separately. When Google fails, the chapter’s events still show.',
      lanes: [
        { label: 'Loading, on a laptop', steps: [
          st('events', { view: 'month', loading: true }, 'Month loading', 'The header shows. The grid is its skeleton.', null, null, DKM)] },
        { label: 'Loading, on a phone', steps: [
          st('events', { view: 'list', loading: true }, 'List loading', 'Two day boxes of skeleton rows.', null, null, M)] },
        { label: 'Google Calendar didn’t load', steps: [
          st('events', { view: 'month', gfail: true }, 'Google Calendar failed', 'An attention flash. Chapter events are still here, and everything else works.', 'Clicks <b>Try again</b>', 'Try again', DKM),
          st('events', { view: 'month', sel: 18 }, 'Back to normal', null, null, null, DKM)] },
        { label: 'Google access ended (revoked or expired)', steps: [
          st('events', { view: 'month', gend: true }, 'Google access ended', '“Google Calendar stopped working. Reconnect it to see your own events.”', 'Clicks <b>Reconnect</b>', 'Reconnect', DKM),
          st('gcal', { state: 'none' }, 'Google Calendar settings', null, 'Clicks <b>Connect Google Calendar</b>, allows it on Google’s screen', 'Connect Google Calendar', DKM),
          st('gcal', { state: 'connected' }, 'Connected', 'The toast says “Connected.”', null, null, DKM)] },
        { label: 'Chapter events didn’t load', steps: [
          st('events', { view: 'month', failed: true }, 'Calendar failed to load', 'The failed flash takes the view’s place.', 'Clicks <b>Try again</b>', 'Try again', DKM)] }
      ] },

    /* ---------- Connecting Google Calendar ---------- */
    { page: 'Calendar and Google', id: 'cal-connect', title: 'Connecting Google Calendar', who: ['Every member'], ref: 'Layout › Google Calendar settings; Event page: signing up and Google Calendar',
      intro: 'Connecting lets HQ show the member’s own events and add events they sign up for. Officers only ever see how many people are free, never who or why. Google Calendar settings sit in the member’s own settings, only while calendar reading is on.',
      lanes: [
        { label: 'The usual way', steps: [
          st('events', { view: 'list', gc: false, show: 'fits' }, 'Events, showing Fits your free time', 'Chosen in View and filter. Nothing is connected, so it asks them to connect.', 'Taps <b>Connect Google Calendar</b>', 'Connect Google Calendar', M),
          st('gcal', { state: 'none' }, 'Google Calendar isn’t connected', 'Says what connecting does, and that officers never see who is free.', 'Taps <b>Connect Google Calendar</b>, allows it on Google’s screen', 'Connect Google Calendar', o({ id: 'gn' }, M)),
          st('gcal', { state: 'catchup' }, 'Connected, with the catch-up offer', 'Toast “Connected.” The flash shows when they’re signed up for events this term that aren’t in Google Calendar yet.', 'Taps <b>Add 6 events to Personal</b>', 'Add 6 events to Personal', o({ id: 'cu' }, M)),
          st('gcal', { state: 'adding' }, 'Adding the events', null, 'HQ finishes', null, M),
          st('gcal', { state: 'connected' }, 'Connected', 'The flash goes, with the toast “Added 6 events.” New sign-ups are added from now on.', null, null, M)] },
        { label: 'Nothing this term is missing from Google Calendar', from: 'gn', act: 'Allows it on Google’s screen', steps: [
          st('gcal', { state: 'connected' }, 'Connected, no offer', 'Toast “Connected.”', null, null, M)] },
        { label: 'Cancelled on Google’s screen', from: 'gn', act: 'Cancels on Google’s screen', steps: [
          st('gcal', { state: 'cancelled' }, 'Not connected', '“Google Calendar wasn’t connected. Connect it when you’re ready.”', 'Taps <b>Connect Google Calendar</b> later', 'Connect Google Calendar', M)] },
        { label: 'Google refused or failed', from: 'gn', act: 'Allows it, but Google fails', steps: [
          st('gcal', { state: 'failed' }, 'Couldn’t connect', 'A danger flash with Try again.', 'Taps <b>Try again</b>', 'Try again', M)] },
        { label: 'From an event they signed up for', steps: [
          st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'none', overlay: 'addcal' }, 'The Add to calendar menu', 'Google Calendar or another app adds it once, by hand. The last item connects.', 'Taps <b>Connect Google Calendar</b>', 'Connect Google Calendar', M),
          st('gcal', { state: 'none' }, 'Google Calendar settings', null, null, null, M)] },
        { label: 'Before the month calendar is built (milestone 1)', steps: [
          st('calendar-m1', { gc: false, show: 'fits' }, 'Events: not connected', 'Events is the List view only, with no view switch. Fits your free time offers to connect.', 'Taps <b>Connect Google Calendar</b>', 'Connect Google Calendar', M),
          st('calendar-m1', {}, 'Events: connected', 'Their own Google events show beside the chapter’s, as muted rows.', null, null, M)] }
      ] },

    /* ---------- Adding switched off, and disconnecting ---------- */
    { page: 'Calendar and Google', id: 'cal-gsettings', title: 'Adding events to Google Calendar, and disconnecting', who: ['Every member'], ref: 'Layout › Google Calendar settings; Event page: signing up and Google Calendar',
      intro: '“Add events I sign up for to Google Calendar” is on from the moment a member connects. Cancelling in APO App takes the event off again. Switches here save at once with the toast “Saved.”',
      lanes: [
        { label: 'Switching adding off', steps: [
          st('gcal', { state: 'connected' }, 'Connected', 'Show in APO App, then Events you sign up for.', 'Turns off <b>Add events I sign up for…</b>', null, o({ id: 'gc' }, M)),
          st('gcal', { state: 'connected', auto: false }, 'Adding switched off', 'The “Add them to” choice goes.', 'Signs up for an event', null, o({ id: 'off' }, M)),
          st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'manual' }, 'Signed up, not added', 'An Add to Google Calendar button shows when the event isn’t there already.', 'Taps <b>Add to Google Calendar</b>', 'Add to Google Calendar', M),
          st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'auto' }, 'In your Google Calendar', 'Toast “Added to Google Calendar.” The calendar row names the calendar.', null, null, M)] },
        { label: 'Switching it back on', from: 'off', act: 'Turns the switch back on', steps: [
          st('gcal', { state: 'catchup' }, 'The catch-up offer', 'Shown again when sign-ups this term are missing from Google Calendar.', null, null, M)] },
        { label: 'Disconnecting', from: 'gc', act: 'Taps <b>Disconnect Google Calendar…</b>', steps: [
          st('gcal', { state: 'connected', overlay: 'disconnect' }, 'Disconnect Google Calendar?', 'The app stops reading and deletes the busy times it kept. Events it added stay in Google Calendar.', 'Taps <b>Disconnect</b>', 'Disconnect', o({ hitLast: true }, M)),
          st('gcal', { state: 'none' }, 'Not connected', 'Toast “Disconnected.”', null, null, M)] },
        { label: 'Not connected, after signing up', steps: [
          st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'none' }, 'Signed up', 'HQ adds nothing and sends no invitation.', 'Taps <b>Add to calendar</b>', 'Add to calendar', M),
          st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'none', overlay: 'addcal' }, 'Google, Apple or another app', 'HQ can’t tell if they saved it, so the button stays while they’re signed up.', null, null, M)] }
      ] },

    /* ---------- Free time ---------- */
    { page: 'Calendar and Google', id: 'cal-free', title: 'Seeing when people are free', who: ['Anyone who can create events'], ref: 'Layout › Free time and the create-event form; Components › Heat map',
      intro: 'An officer picks who they’re planning for and sees, for every half hour of a week, how many of them are free. Counts only, never names or event details. Only members who connected Google Calendar count.',
      lanes: [
        { label: 'The usual way', steps: [
          st('home', {}, 'Home', null, 'Clicks <b>Free time</b> in the Officer group', 'Free time', DK),
          st('free-time', { state: 'nobody' }, 'Nobody chosen yet', '“Choose who to see when they’re free.”', 'Picks account types, groups or positions in <b>Who</b>', null, o({ id: 'fn' }, DK)),
          st('free-time', {}, 'The heat map', 'How many are free each half hour, 7 AM to 11 PM. The app looks 8 weeks ahead.', null, null, DK)] },
        { label: 'Nobody chosen has connected', from: 'fn', act: 'Picks the Service committee', steps: [
          st('free-time', { state: 'nocal' }, 'No calendars connected', 'The map shows as soon as one of them connects. The coverage line goes.', null, null, DK)] },
        { label: 'Loading, or it fails', from: 'fn', act: 'Picks who', steps: [
          st('free-time', { state: 'loading' }, 'Loading', 'Skeleton cells in the grid’s shape.', 'It fails', null, DK),
          st('free-time', { state: 'error' }, 'Couldn’t load free time', null, 'Clicks <b>Try again</b>', 'Try again', DK)] },
        { label: 'The same map on the event form’s Find a time tab', steps: [
          st('event-heat', {}, 'Find a time', 'For whoever can sign up. The event’s time is outlined. Click or drag across it to pick the time; the outlined block moves, and its top and bottom edges resize it. The time line above changes with it.', null, null, o({ full: true }, DK))] }
      ] },

    /* ---------- Sharing a calendar ---------- */
    { page: 'Calendar and Google', id: 'cal-share', title: 'Sharing a calendar', who: ['Officer with “share calendars”', 'Every member'], ref: 'Layout › Sharing calendars and events',
      intro: 'Each HQ calendar has a Share button in the Filter panel. People with “share calendars” share it with specific addresses. Everyone can subscribe to it from their own calendar app. Behind the calendar-sharing switch.',
      lanes: [
        { label: 'Sharing with specific people', steps: [
          st('events', { view: 'month', overlay: 'cals' }, 'The Filter panel', 'A Share button on each HQ calendar, before its color button.', 'Taps the Share button on Service', 'Share Service calendar', { id: 'cs' }),
          st('cal-share', { typed: true }, 'Share Service calendar', 'Two addresses typed. “Shared with” lists who has it; the x stops sharing at once.', 'Taps <b>Share with 2 people</b>', 'Share with 2 people', { id: 'sh', next: 'Toast “Shared with 2 people.”' })] },
        { label: 'Google fails', from: 'sh', act: 'Taps <b>Share with 2 people</b>', steps: [
          st('cal-share', { failed: true, typed: true }, 'Google didn’t share it', 'The addresses stay, to try again.', null, null)] },
        { label: 'Every member: subscribing', steps: [
          st('events', { view: 'month', overlay: 'cals' }, 'The Filter panel, as a member', 'A Share button on each HQ calendar, and no color button.', 'Taps the Share button on Service', 'Share Service calendar', M),
          st('cal-share', { canShare: false }, 'Subscribe only', 'They already add sign-ups to Google Calendar, so a flash warns that subscribing shows them twice.', 'Taps <b>Turn off adding</b>', 'Turn off adding', M),
          st('cal-share', { canShare: false, adding: false }, 'No warning', 'Toast “Saved. HQ no longer adds the events you sign up for.” Members who don’t add sign-ups see this from the start.', 'Taps <b>Add to Google Calendar</b>', 'Add to Google Calendar', o({ next: 'Google Calendar’s own subscribe step' }, M))] }
      ] },

    /* ---------- Sharing an event ---------- */
    { page: 'Calendar and Google', id: 'cal-share-event', title: 'Sharing an event', who: ['Every member', 'Organiser'], ref: 'Layout › Sharing calendars and events',
      intro: 'The event page’s Share opens the links to copy. Copying shows the toast “Copied.” There’s no footer: the x closes it.',
      lanes: [
        { label: 'A member', steps: [
          st('event', { id: 'e1', my: 'none', calPR: true }, 'The event page', null, 'Taps <b>Share</b>', 'Share', M),
          st('event', { id: 'e1', my: 'none', overlay: 'share', clash: false, calPR: true }, 'Share event', 'The HQ link, for members who can see the event.', 'Taps <b>Share with another app</b>', 'Share with another app', o({ next: 'The phone’s own share sheet' }, M))] },
        { label: 'The organiser or a chair', steps: [
          st('ev-org', {}, 'The organiser’s event page', null, 'Taps <b>Share</b>', 'Share'),
          st('ev-org', { overlay: 'share' }, 'Share event', 'Adds the public Google Calendar link. Anyone with it sees the title, time, place and description.', null, null)] }
      ] },

    /* ---------- Guests ---------- */
    { page: 'Calendar and Google', id: 'cal-guests', title: 'Adding and removing guests', who: ['Organiser, chair or admin'], ref: 'Layout › The event page for organisers › Guests on the sign-up list, Add guests',
      intro: 'Guests are people outside HQ. Google emails each one an invitation from the event’s calendar, and they answer in Google. A guest takes a spot. Behind the guests switch.',
      lanes: [
        { label: 'By email', steps: [
          st('ev-org', { guests: false }, 'The organiser’s event page', '14 of 20 signed up.', 'Taps <b>More actions</b>', 'More actions'),
          st('ev-org', { guests: false, overlay: 'more' }, 'More actions', null, 'Taps <b>Add guests</b>', 'Add guests'),
          st('ev-org', { guests: false, overlay: 'guests' }, 'Add guests', 'Typed addresses wait in one list. “6 spots left.” sits under it.', 'Taps <b>Add 2 guests</b>', 'Add 2 guests', { id: 'ge' }),
          st('ev-org', { toast: U.toast('Added 2 guests.') }, 'On the sign-up list', 'Toast “Added 2 guests.” The list now counts 16: 14 members and 2 guests. Each guest row shows their answer from Google.', null, null, { scroll: GUEST_LIST_T })] },
        { label: 'Someone without an email', from: 'ge', act: 'Taps <b>By name only</b>', steps: [
          st('ev-org', { guests: false, overlay: 'guests', guestMode: 'name' }, 'By name only', 'They’re on the list, but nobody contacts them.', null, null)] },
        { label: 'More guests than spots left', from: 'ge', act: 'Adds too many', steps: [
          st('ev-org', { id: 'e3', guests: false, overlay: 'guests', guestsOver: true }, 'Not enough spots', 'Drawn on an event with 11 of 12 signed up: “Only 1 spot is left. Remove a guest or raise the attendance limit.”', null, null)] },
        { label: 'The event is full', from: 'ge', act: 'Opens Add guests on a full event', steps: [
          st('ev-org', { id: 'e2', guests: false, overlay: 'guests', guestsFull: true }, 'The event is full', '20 of 20 signed up. The fields are off until the limit goes up.', 'Taps <b>Edit event</b>', 'Edit event')] },
        { label: 'Changing an answer, or removing a guest', steps: [
          st('ev-org', {}, 'The sign-up list', 'Sam Rivera and Dana Ortiz are on it as guests.', 'Taps Sam Rivera’s more button', 'More for Sam Rivera', { scroll: GUEST_LIST }),
          st('ev-org', { overlay: 'guestmenu' }, 'A guest’s menu', 'Changing the answer saves at once: “Saved. Google Calendar was updated.”', 'Taps <b>Remove guest…</b>', 'Remove guest…', { scroll: GUEST_LIST }),
          st('ev-org', { overlay: 'removeguest' }, 'Remove Sam Rivera?', 'Google tells them they’re no longer invited.', 'Taps <b>Remove guest</b>', 'Remove guest')] },
        { label: 'On a laptop', steps: [
          st('ev-org', { guests: false, overlay: 'more' }, 'The organiser’s event page', 'More actions holds Add guests.', 'Clicks <b>Add guests</b>', 'Add guests', DK),
          st('ev-org', { guests: false, overlay: 'guests' }, 'Add guests', 'A 480px dialog.', null, null, DK)] }
      ] },

    /* ---------- Carpools ---------- */
    { page: 'Calendar and Google', id: 'cal-carpools', title: 'Carpools', who: ['Member signed up for the event'], ref: 'Layout › Carpools',
      intro: 'Members signed up for an event offer to drive or take a seat. The event page’s Carpools row says where they stand and opens the Carpools page. Behind the carpools switch.',
      lanes: [
        { label: 'Offering to drive', steps: [
          st('event', { id: 'e1', my: 'signed', calPR: true, gcal: 'auto' }, 'The event page', 'Signed up. The Carpools row reads “3 cars · 4 seats left” while they’re in no car.', 'Taps <b>Carpools</b>', 'Carpools 3 cars', M),
          st('carpools', {}, 'Carpools', 'Signed up, in no car. One box per car.', 'Taps <b>Offer to drive</b>', 'Offer to drive', o({ id: 'cp' }, M)),
          st('carpools', { overlay: 'offer' }, 'Offer to drive', 'Seats for riders starts on 3. Where and when they leave are optional.', 'Taps <b>Offer to drive</b>', 'Offer to drive', o({ hitLast: true }, M)),
          st('carpools', { state: 'driving', overlay: 'drivermenu' }, 'Driving, once riders join', 'Offering shows the toast “You’re driving. 3 seats are open.” Here 2 riders have since taken seats, so 1 of 3 is left. Their own car comes first, with its menu.', null, null, o({ id: 'dm' }, M))] },
        { label: 'Taking a seat', from: 'cp', act: 'Taps <b>Take a seat</b>', steps: [
          st('carpools', { state: 'riding' }, 'Riding', 'Toast “You’re riding with Jordan Lee.” Only their car holds Leave car.', null, null, M)] },
        { label: 'Fewer seats than riders', from: 'dm', act: 'Taps <b>Change seats…</b>', steps: [
          st('carpools', { state: 'driving', overlay: 'change', seatErr: true }, 'Too few seats', '“You have 2 riders, so you need at least 2 seats.”', null, null, M)] },
        { label: 'Stopping driving', from: 'dm', act: 'Taps <b>Stop driving…</b>', steps: [
          st('carpools', { state: 'driving', overlay: 'stop' }, 'Stop driving?', 'Their 2 riders are told and lose their seat.', 'Taps <b>Stop driving</b>', 'Stop driving', M)] },
        { label: 'A rider whose driver stopped', steps: [
          st('carpools', { state: 'stopped' }, 'A driver stopped', 'The event page’s row reads “You don’t have a seat”.', 'Taps <b>Take a seat</b> in another car', 'Take a seat', M)] },
        { label: 'No one’s driving yet', steps: [
          st('carpools', { state: 'empty' }, 'No one’s driving yet', null, 'Taps <b>Offer to drive</b>', 'Offer to drive', M)] },
        { label: 'Not signed up for the event', steps: [
          st('carpools', { state: 'notsigned' }, 'Not signed up', '“Sign up for the event to drive or take a seat.” The cars show, with no buttons.', null, null, M)] },
        { label: 'The event page’s Carpools row, by where they stand', steps: [
          st('ev-carrows', {}, 'The Carpools row', 'In no car, nobody driving, riding, driving, and a driver who stopped.', null, null, M)] }
      ] },

    /* ---------- Cancelling or deleting an event ---------- */
    { page: 'Calendar and Google', id: 'cal-cancel', title: 'Cancelling or deleting an event', who: ['Organiser, chair or admin'], ref: 'Layout › The event page for organisers › Cancel event…, Delete event…',
      intro: 'Cancelling keeps the event in HQ, marked cancelled, and tells everyone signed up, in HQ and by email. Deleting removes it for good, with its sign-up list, files and check-ins. Both sit in More actions.',
      lanes: [
        { label: 'Cancelling', steps: [
          st('ev-org', {}, 'The organiser’s event page', null, 'Taps <b>More actions</b>', 'More actions'),
          st('ev-org', { overlay: 'more' }, 'More actions', null, 'Taps <b>Cancel event…</b>', 'Cancel event…', { id: 'mo' }),
          st('ev-org', { overlay: 'cancel' }, 'Cancel this event?', 'An optional message goes in the email. It lists the 16 people told. The way out is Keep event.', 'Taps <b>Cancel event</b>', 'Cancel event'),
          st('ev-org', { cancelled: true }, 'Cancelled', 'Toast “Cancelled. Everyone signed up is being told.” It never counts toward anyone’s progress. More actions now holds only Delete event.', 'Members open it', null),
          st('event', { id: 'e1', cancelled: true, calPR: true, guests: true }, 'The member’s view', 'No sign-up, check-in or note buttons. “Includes 2 guests” shows for members too. The calendar strikes it through.', null, null, M)] },
        { label: 'One event of a series', from: 'mo', act: 'Taps <b>Cancel event…</b>', steps: [
          st('ev-org', { overlay: 'cancel', repeat: true }, 'Cancel one of a series', 'This event, this and following events, or all events.', null, null)] },
        { label: 'Deleting', from: 'mo', act: 'Taps <b>Delete event…</b>', steps: [
          st('ev-org', { overlay: 'delete' }, 'Delete this event?', 'Can’t be undone. Lists who loses a spot, who is notified, and what is deleted.', 'Taps <b>Delete event</b>', 'Delete event', { id: 'dl' }),
          st('events', { deleted: 'e1', toast: U.toast('Deleted. Everyone signed up was notified.') }, 'Back on Events', 'It’s gone from Thu, Mar 18. Guests get Google’s cancellation.', null, null)] },
        { label: 'Keeping it in HQ after all', from: 'dl', act: 'Taps <b>Cancel it instead</b>', steps: [
          st('ev-org', { overlay: 'cancel' }, 'The cancel dialog', 'The delete dialog swaps for this one.', null, null)] },
        { label: 'Deleting a closed event', steps: [
          st('ev-org', { id: 'p2', overlay: 'delete', files: null, guests: false }, 'Delete a closed event', 'Also lists the credit closing gave, which members lose.', 'Taps <b>Delete event</b>', 'Delete event')] }
      ] }
  ]);
})();
