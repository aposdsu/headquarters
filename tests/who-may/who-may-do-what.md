# Who may do what

Built by `pnpm who-may` from the code and from `tests/who-may/areas/`. Don't edit it. Everything here is refused for someone who isn't signed in, except where it says no sign-in or system admin. An admin has every permission.

| What | Who may do it |
| --- | --- |
| /_shell/sign-out-action.signOutAction | No sign-in |
| /_shell/sign-out-action.systemSignOutAction | No sign-in |
| /_shell/try-now-action.tryServiceNow | System admin |
| /announcements/actions.linkPreview | Everyone signed in |
| /announcements/actions.reachOf | Post announcements; an executive-board one only for its poster, the executive board and admins |
| /blog/actions.linkPreview | Everyone signed in |
| /blog/actions.savedImages | The post's author, except while it waits for approval, and Publish blog posts once it's published |
| /blog/actions.versions | The post's author, except while it waits for approval, and Publish blog posts once it's published |
| /events/actions.freeTime | Whoever edits a calendar, and Edit all calendars |
| /events/actions.linkPreview | Everyone signed in |
| /events/file-actions.checkEventLink | Everyone signed in |
| /group-email/actions.cover | Email a group |
| /roles/actions.readGiveRoleOptions | Assign roles |
| /roles/actions.readGrantCover | Assign roles |
| /settings/account/actions.connectGoogleSignIn | The member themself, while they have a password |
| /settings/account/password/actions.setFirstPassword | The member themself, while they have none |
| /settings/google-calendar/actions.connectGoogleCalendar | Everyone signed in |
| /system/account/actions.changeEmail | System admin, after Confirm your identity |
| /system/account/actions.changePassword | System admin, their own login |
| /system/account/actions.finishAgain | System admin, their own login |
| /system/account/actions.newCodes | System admin, their own login |
| /system/account/actions.startAgain | System admin, their own login |
| /system/admins/actions.dropAdmin | System admin |
| /system/admins/actions.forceReset | System admin |
| /system/admins/actions.inviteAdmin | System admin |
| /system/admins/actions.makeAdmin | System admin |
| /system/admins/actions.resetTwoStep | System admin |
| /system/error-check/actions.throwInAction | System admin |
| /system/feature-switches/actions.save | System admin |
| /system/files/actions.deleteFiles | System admin |
| /system/files/actions.saveRowsPerPage | System admin |
| /system/logs/actions.downloadLogs | System admin |
| /system/logs/actions.markErrorFixed | System admin |
| /system/new-email/[token]/actions.openNewEmailLink | Whoever has the link sent to a new address; no sign-in |
| /system/services/actions.saveAccount | System admin |
| /system/set-up/[token]/actions.setUp | Whoever has the link a system admin passed on; no sign-in |
| /system/settings/actions.saveAlerts | System admin |
| /system/settings/actions.saveMessages | System admin |
| /system/settings/actions.saveNameAndLogoSettings | System admin |
| /system/settings/actions.saveUploadFolder | System admin |
| /system/settings/actions.saveUploads | System admin |
| /system/settings/actions.startNameAndLogoUpload | System admin |
| /system/settings/two-step/actions.saveTwoStep | System admin |
| /system/sign-in/remember-time-zone.rememberTimeZone | System admin |
| /system/system-admins/actions.add | System admin, after Confirm your identity |
| /system/system-admins/actions.confirm | System admin |
| /system/system-admins/actions.newLink | System admin, after Confirm your identity |
| /system/system-admins/actions.remove | System admin, after Confirm your identity |
| /system/system-admins/actions.reset | System admin, after Confirm your identity |
| /system/your-name/actions.saveYourName | System admin |
| /test/mocks/actions.addToOthers | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.answerAsGuest | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.bounceEmail | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.changeCalendar | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.changeDevice | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.changeDriveFile | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.deleteCopy | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.deleteFromOthers | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.deliverNow | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.endAccess | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.putBack | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.runDaily | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.setAnswer | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /test/mocks/actions.turnPushOn | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| /unsubscribe/[token]/actions.turnEmailsBackOn | Whoever has the link from the email; no sign-in |
| /unsubscribe/[token]/actions.turnOffEmails | Whoever has the link from the email; no sign-in |
| GET /announcements/image/[id] | Whoever the announcement is for, and whoever posted or manages it |
| GET /api/auth/[...all] | No sign-in |
| GET /api/blog/posts | Everyone signed in |
| GET /api/email-state | No sign-in |
| GET /api/google-sign-in | No sign-in |
| GET /api/link-preview/image | Everyone signed in |
| GET /api/messages/events | Everyone signed in |
| GET /api/messages/people | Everyone signed in |
| GET /api/messages/restored/[id] | The workflow that restores a chat, by its signature; no sign-in |
| GET /api/notifications | Everyone signed in |
| GET /api/search | Everyone signed in |
| GET /api/shared-files/picture | Everyone signed in |
| GET /api/system-auth/[...all] | No sign-in |
| GET /api/version | No sign-in |
| GET /blog-public/feed.xml | No sign-in |
| GET /blog-public/media/[name] | No sign-in |
| GET /blog-public/posts.json | No sign-in |
| GET /design/[[...path]] | Whoever has the design file's password; no sign-in |
| GET /events/[id]/calendar.ics | Whoever can see the event |
| GET /events/[id]/files/[fileId] | Whoever can see the event |
| GET /events/series/[id] | Whoever has Messages and can see one of its dates |
| GET /groups/[id] | No sign-in |
| GET /groups/[id]/positions/[positionId] | No sign-in |
| GET /groups/assign | No sign-in |
| GET /health | No sign-in |
| GET /icons/[name] | No sign-in |
| GET /notifications/open/[id] | The member it was sent to |
| GET /session-ended | No sign-in |
| GET /tasks/[id]/files/[fileId] | The member who sent the file, and whoever approves the form's answers |
| GET /test/mocks/outside/[...path] | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| GET /test/mocks/picker | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| GET /test/whoami | Anyone on a test server, and nobody in the live app |
| GET /unsubscribe/[token]/one-click | No sign-in |
| HEAD /test/mocks/outside/[...path] | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| POST /api/auth/[...all] | No sign-in |
| POST /api/blog/draft | The post's author, except while it waits for approval, and Publish blog posts once it's published |
| POST /api/check-in | The member HQ gave the pass to, from a code on the organiser's screen |
| POST /api/error-check | System admin |
| POST /api/event-minutes/check | The event's organiser and chairs, its calendar's editors, and Edit all calendars, and Manage shared files, for an event they can see |
| POST /api/events/draft | The calendar's editors and Edit all calendars, and whoever can suggest on the calendar |
| POST /api/events/sidebars | Everyone signed in |
| POST /api/events/view | Everyone signed in |
| POST /api/jobs/deliver | HQ's own schedule, by its signature; no sign-in |
| POST /api/jobs/sweep | HQ's own schedule, by its signature; no sign-in |
| POST /api/messages/events | Whoever is in the chat |
| POST /api/messages/google-file | Everyone signed in |
| POST /api/messages/push | The messages service, by its signature; no sign-in |
| POST /api/messages/removed | The messages service, by its signature; no sign-in |
| POST /api/messages/restored | The workflow that restores a chat, by its signature; no sign-in |
| POST /api/messages/token | Everyone signed in |
| POST /api/shared-files/check | Manage shared files |
| POST /api/system-auth/[...all] | No sign-in |
| POST /api/system-services | System admin |
| POST /test/mocks/google/decide | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| POST /test/mocks/picker | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| POST /unsubscribe/[token]/one-click | Whoever has the link from the email; no sign-in |
| PUT /test/mocks/outside/[...path] | Anyone on the dev site or a computer with mocks, and nobody in the live app |
| account-types.createAccountType | Change chapter settings |
| account-types.deleteAccountType | Change chapter settings |
| account-types.editAccountType | Change chapter settings |
| account-types.moveAccountType | Change chapter settings |
| account-types.readBuildsOnChange | Change chapter settings |
| admins.addAdmin | Assign roles |
| admins.addAdminAsSystemAdmin | System admin |
| admins.inviteAdminAsSystemAdmin | System admin |
| admins.removeAdmin | Assign roles |
| admins.removeAdminAsSystemAdmin | System admin |
| alert-settings.saveAlertSettings | System admin |
| announcements.closeBanner | Everyone signed in |
| announcements.deleteAnnouncement | Post announcements, an executive-board one only for its poster, the executive board and admins |
| announcements.markPopupsSeen | Everyone signed in |
| announcements.pinAnnouncement | Post announcements, an executive-board one only for its poster, the executive board and admins |
| announcements.postAnnouncement | Post announcements |
| announcements.postScheduledAnnouncementNow | Post announcements, an executive-board one only for its poster, the executive board and admins |
| announcements.updateAnnouncement | Post announcements, an executive-board one only for its poster, the executive board and admins |
| audit-download.downloadAuditLog | See the audit log, See the audit log |
| blog.addBlogCategory | Publish blog posts |
| blog.addBlogComment | Whoever is signed in, on a published post |
| blog.approveBlogPost | Publish blog posts |
| blog.deleteBlogCategory | Publish blog posts |
| blog.deleteBlogComment | Whoever wrote the comment, the post's author, and Publish blog posts |
| blog.deleteBlogPost | The post's author, and Publish blog posts once it's sent in |
| blog.featureBlogPost | Publish blog posts |
| blog.likeBlogComment | Whoever is signed in, on a published post |
| blog.likeBlogPost | Whoever is signed in, on a published post |
| blog.moveBlogCategory | Publish blog posts |
| blog.publishBlogPost | Publish blog posts, on their own post or a published one |
| blog.renameBlogCategory | Publish blog posts |
| blog.restoreBlogVersion | The post's author, except while it waits for approval, and Publish blog posts once it's published |
| blog.saveBlogDraft | The post's author, except while it waits for approval, and Publish blog posts once it's published |
| blog.sendBackBlogPost | Publish blog posts |
| blog.setBlogComments | The post's author, and Publish blog posts once it's sent in |
| blog.submitBlogPost | The post's author |
| blog.unpublishBlogPost | Publish blog posts, unless its author's account was deleted |
| blog.viewBlogPost | Whoever is signed in, on a published post |
| budgets.createBudget | Manage the ledger |
| budgets.deleteBudget | Manage the ledger |
| budgets.setBudgetAudience | Manage the ledger, and whoever holds the position chosen as President |
| budgets.updateBudget | Manage the ledger |
| bugs.bugReportStatus | Everyone signed in |
| bugs.reportBug | Everyone signed in |
| calendar-suggesters.changeSuggesters | The calendar's editors, Edit all calendars, and Manage calendars |
| calendar-suggesters.describeSuggestingOff | Manage calendars |
| calendar-suggesters.setSuggestingEvents | Manage calendars |
| calendar-view.saveCalendarView | Everyone signed in |
| calendar-view.setCalendarColor | Manage calendars; for a requirement's calendar, Set requirements |
| calendar-view.setCalendarHidden | The member themself, in their own view |
| calendars.createCalendar | Manage calendars |
| calendars.deleteCalendar | Manage calendars |
| calendars.describeCalendarAudienceChange | Manage calendars |
| calendars.describeCalendarDelete | Manage calendars |
| calendars.describeCalendarSharing | Whoever can see a calendar that's open to everyone, and Share calendars |
| calendars.findSubscribedCalendar | Manage calendars |
| calendars.readCalendarNow | Manage calendars |
| calendars.setCalendarEditors | The calendar's editors, and Edit all calendars |
| calendars.shareCalendar | Share calendars, only a calendar they can see |
| calendars.subscribeCalendar | Manage calendars |
| calendars.unshareCalendar | Share calendars, only a calendar they can see |
| calendars.unsubscribeCalendar | Manage calendars |
| calendars.updateCalendar | Manage calendars |
| carpools.changeSeats | The car's driver, signed up for the event |
| carpools.leaveCar | Whoever is signed up for the event, from their own seat |
| carpools.offerToDrive | Whoever is signed up for the event |
| carpools.stopDriving | The car's driver, signed up for the event |
| carpools.takeSeat | Whoever is signed up for the event |
| chapter-chats.create | Manage chapter chats |
| chapter-chats.deleteChapterChat | The chat's admins, and Manage chapter chats |
| chapter-chats.readChapterChats | Manage chapter chats |
| chapter-chats.readChatChoices | The chat's admins, and Manage chapter chats |
| chapter-chats.readChatSettings | The chat's admins, and Manage chapter chats |
| chapter-chats.readWhatChatIsFor | Whoever is in the chat, and Manage chapter chats |
| chapter-chats.saveChapterChatDetails | The people in the chat its own setting lets, its admins at first |
| chapter-chats.setChapterChatAdmin | The chat's admins, and Manage chapter chats |
| chapter-chats.setChapterChatEarlier | The chat's admins, and Manage chapter chats |
| chapter-chats.setChapterChatPeople | The chat's admins, and Manage chapter chats |
| chapter-chats.setChapterChatPermission | The chat's admins, and Manage chapter chats |
| chapter-chats.undoDeleteChapterChat | Whoever deleted the chat, for 10 minutes |
| chapter-settings.changeChapterSettings | Change chapter settings |
| chapter-settings.describeTimeZoneChange | Change chapter settings |
| chapter-settings.setChapterLogo | Change chapter settings |
| chapter-settings.setReplyAddress | Change chapter settings |
| check-in.checkInByCode | Anyone signed in who can read the code on the organiser's screen |
| check-in.checkInByHand | The event's organiser and chairs, and Close events |
| check-in.checkInByPhoto | The member who sent the photo, on the event's list or allowed to walk in |
| check-in.checkInScreen | The event's organiser and chairs, and Close events |
| check-in.openCheckIn | The event's organiser and chairs, and Close events |
| check-in.saveCheckInSettings | Change chapter settings |
| check-in.scanCheckIn | The member HQ gave the pass to, from a code on the organiser's screen |
| closing.approveClose | The event's organiser and Close events, never whoever closed it |
| closing.closeEvent | The event's organiser and chairs, and Close events |
| closing.reopenEvent | The event's organiser and chairs, and Close events |
| closing.saveDecisions | The event's organiser and chairs, and Close events |
| credit.addCredit | Add credit by hand, but not for themself |
| credit.deleteCredit | Add credit by hand, but not their own |
| default-time-zone.setDefaultTimeZone | System admin |
| dues.addFee | Manage dues and fees |
| dues.changeDues | Manage dues and fees |
| dues.downloadWhoOwes | Download CSVs, with Manage dues and fees too |
| dues.editFee | Manage dues and fees |
| dues.editPayment | Manage dues and fees |
| dues.putBackDues | Manage dues and fees |
| dues.recordPayment | Manage dues and fees |
| dues.removeFee | Manage dues and fees |
| dues.removePayment | Manage dues and fees |
| dues.setDues | Manage dues and fees |
| dues.setLateFees | Manage dues and fees |
| dues.viewWhoOwes | Manage dues and fees |
| email-change.cancelEmailChange | The member themself, or Force a password reset |
| email-change.confirm | Whoever opens the link in the email, for its member; no sign-in |
| email-change.request | The member themself, with their password |
| email-change.resendEmailChange | The member themself, or Force a password reset, for someone else, but not a change an officer asked for if that member can change permissions |
| event-chats.join | Whoever is signed up for the event, and its organiser and chairs |
| event-drafts.describeEventDraft | The draft's maker |
| event-drafts.discardEventDraft | The draft's maker |
| event-drafts.saveEventDraft | The calendar's editors and Edit all calendars, and whoever can suggest on the calendar |
| event-files.addEventFiles | The event's organiser and chairs, its calendar's editors, and Edit all calendars |
| event-files.discardEventUpload | The member who uploaded it |
| event-files.removeEventFile | The event's organiser and chairs, its calendar's editors, and Edit all calendars |
| event-minutes.checkMinutesLink | The event's organiser and chairs, its calendar's editors, and Edit all calendars, and Manage shared files, for an event they can see |
| event-minutes.linkMinutes | The event's organiser and chairs, its calendar's editors, and Edit all calendars, and Manage shared files, for an event they can see |
| event-minutes.turnOnMinutesSharing | The event's organiser and chairs, its calendar's editors, and Edit all calendars, and Manage shared files, for an event they can see, when they hold a position with a Google account |
| event-minutes.unlinkMinutes | The event's organiser and chairs, its calendar's editors, and Edit all calendars, and Manage shared files, for an event they can see |
| event-suggestions.approveSuggestion | The calendar's editors, and Edit all calendars |
| event-suggestions.declineSuggestion | The calendar's editors, and Edit all calendars |
| events.cancelEvent | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| events.cancelEventSignUp | The member themself, from an event they can see |
| events.changeEvent | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| events.createEvent | The calendar's editors and Edit all calendars; whoever can suggest on the calendar too, if they can see it, waiting for approval |
| events.deleteEvent | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| events.describeEventCancel | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| events.describeEventDelete | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| events.linkEvents | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| events.saveSignUpNote | The member themself, once signed up |
| events.signUpForEvent | Whoever the event lets sign up |
| events.submitAttendance | The member themself, on the event's list |
| events.unlinkEvent | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| events.volunteerToChair | Whoever the event lets sign up |
| family-tree.createFamily | Manage families |
| family-tree.deleteFamily | Manage families |
| family-tree.setBigs | Edit the family tree, with Manage families too when it moves a line to another family |
| family-tree.setLittles | Edit the family tree |
| family-tree.setWhatPnmsSee | Manage families |
| family-tree.updateFamily | Manage families |
| feature-switches.saveSwitchesAsSystemAdmin | System admin |
| files.confirmUpload | The member who uploaded it |
| files.discardUpload | The member who uploaded it |
| files.uploadLink | Everyone signed in |
| google-calendar.addEventToGoogleCalendar | The member themself, for an event they're signed up for |
| google-calendar.addSignedUpEvents | Everyone signed in |
| google-calendar.disconnectGoogleCalendar | Everyone signed in |
| google-calendar.setAddSignedUpEvents | Everyone signed in |
| google-calendar.setGoogleCalendarShown | Everyone signed in |
| google-sign-in.disconnectGoogleSignIn | Everyone signed in |
| group-email.sendGroupEmail | Email a group |
| groups.addHolders | Manage groups and positions |
| groups.addPositionOverride | Change permissions |
| groups.createGroup | Manage groups and positions |
| groups.createPosition | Manage groups and positions |
| groups.deleteGroup | Manage groups and positions |
| groups.deletePosition | Manage groups and positions |
| groups.removeEndedHolding | Manage groups and positions |
| groups.removeHolder | Manage groups and positions |
| groups.removePositionAccount | Manage groups and positions, admins only |
| groups.removePositionOverride | Change permissions |
| groups.renameGroup | Manage groups and positions |
| groups.renamePosition | Manage groups and positions |
| groups.setPositionAccount | Manage groups and positions, admins only |
| groups.setPositionHolders | Manage groups and positions |
| groups.updateGroup | Manage groups and positions |
| guest-answers.findEvent | Whoever can see the event |
| guest-answers.save | Whoever can see the event |
| guests.addGuest | The event's organiser and chairs, its calendar's editors, and Edit all calendars |
| guests.removeGuest | The event's organiser and chairs, its calendar's editors, and Edit all calendars |
| guests.setGuestAnswer | The event's organiser and chairs, its calendar's editors, and Edit all calendars |
| import-people.importPeople | Invite and import members |
| import-people.previewPeopleImport | Invite and import members |
| invitations.cancelInvitation | Invite and import members |
| invitations.changeInvitationEmail | Invite and import members |
| invitations.inviteMember | Invite and import members |
| invitations.resendInvitation | Invite and import members |
| invitations.sendHeldInvitations | Invite and import members |
| ledger.addEntry | Manage the ledger |
| ledger.deleteEntry | Manage the ledger |
| ledger.downloadLedger | Manage the ledger, with Download CSVs too |
| ledger.editEntry | Manage the ledger |
| member-download.downloadMembers | Download CSVs, with a permission for the Membership table too: Invite and import members, Manage the roster, Remove members, Delete an account or Change a member's status |
| member-filters.deleteMemberFilter | Manage the roster, their own filters |
| member-filters.saveMemberFilter | Manage the roster, their own filters |
| member-update.previewMemberUpdate | Manage the roster |
| member-update.updateMembers | Manage the roster |
| members.addMember | Manage the roster |
| members.changeMemberEmail | Force a password reset for someone else who signs in and can't change permissions; Edit member details for someone with no account |
| members.deleteAccount | Delete an account, but not themself |
| members.describeRemoval | Remove members, and Delete an account |
| members.forceAdminPasswordResetAsSystemAdmin | System admin |
| members.forcePasswordReset | Force a password reset |
| members.markEmailWorking | Manage the roster |
| members.removeMember | Remove members, but not themself |
| members.removeMemberPhoto | The member themself, or Manage the roster |
| members.restoreMember | Remove members, unless the account was deleted |
| members.saveProfileAnswers | The member themself, or Manage the roster |
| members.setMemberPhoto | The member themself, or Manage the roster |
| members.updateProfile | The member themself, or Manage the roster |
| menu.addMenuLink | Change the menu |
| menu.editMenuLink | Change the menu |
| menu.moveMenuLink | Change the menu |
| menu.moveMenuPage | Change the menu |
| menu.removeMenuLink | Change the menu |
| menu.setMenuPageShown | Change the menu |
| message-blocks.block | Everyone signed in |
| message-blocks.unblock | Everyone signed in |
| message-groups.addPeople | Whoever is in the group |
| message-groups.leave | Whoever is in the group |
| message-groups.nextGroupAdmin | Whoever is in the group |
| message-groups.removePerson | The group's admins |
| message-groups.saveDetails | Whoever is in the group |
| message-groups.setAdmin | The group's admins |
| message-reports.closeReport | The executive board and admins, unless it's about them |
| message-reports.copyReported | Whoever is or was in the chat, about someone else's message |
| message-reports.listReports | The executive board and admins |
| message-reports.openReport | The executive board and admins, unless it's about them |
| message-reports.removeFromChat | The executive board and admins, unless it's about them |
| message-reports.reopenReport | The executive board and admins, unless it's about them |
| message-reports.reportAfter | The executive board and admins, unless it's about them |
| message-reports.reportFiles | The executive board and admins, unless it's about them |
| message-reports.reportedByMe | Everyone signed in |
| message-reports.saveRemoval | The executive board and admins, unless it's about them |
| message-reports.saveReport | Whoever is or was in the chat, about someone else's message |
| message-reports.turnOffSending | The executive board and admins, unless it's about them |
| message-reports.turnOnSending | The executive board and admins, never for themselves |
| message-settings.saveMessageSettings | System admin |
| messages.start | Everyone signed in |
| name-and-logo.saveNameAndLogo | System admin |
| name-and-logo.startSystemLogoUpload | System admin |
| notification-settings.setNotificationChoice | Everyone signed in |
| notifications.actOnNotification | The member it was sent to |
| notifications.markNotificationsRead | The member they were sent to |
| notifications.openNotification | The member it was sent to |
| officer-table.saveOfficerTableView | Everyone signed in |
| officer-table.setMemberPositions | Manage groups and positions |
| officer-table.setMemberStatus | Change a member's status |
| onboarding.acceptInvitation | The member the invitation was sent to, through its link |
| onboarding.saveAboutYou | Everyone signed in |
| onboarding.saveContact | Everyone signed in |
| onboarding.saveDetails | Everyone signed in |
| pnm-class.correctPnmClass | Manage the roster |
| position-changes.correctPositionTerm | Manage groups and positions |
| position-changes.disablePosition | Manage groups and positions |
| position-changes.enablePosition | Manage groups and positions |
| position-changes.movePosition | Manage groups and positions |
| position-changes.undoPositionChange | Manage groups and positions |
| position-impacts.readDeleteGroupImpact | Manage groups and positions |
| position-impacts.readDisableImpact | Manage groups and positions |
| position-impacts.readMoveImpact | Manage groups and positions |
| preferences.savePreference | Everyone signed in |
| privacy.setRecordMyVisits | Everyone signed in |
| profile-fields.addProfileField | Change chapter settings |
| profile-fields.deleteProfileField | Change chapter settings |
| profile-fields.editProfileField | Change chapter settings |
| profile-fields.moveProfileField | Change chapter settings |
| progress.downloadRequirementProgress | Download CSVs, with Set requirements or Add credit by hand too |
| progress.sortOwnProgress | Everyone signed in |
| progress.viewMemberProgress | The member themself, Set requirements, and Add credit by hand |
| progress.viewRequirementProgress | Set requirements, and Add credit by hand |
| push.subscribePush | Everyone signed in |
| push.unsubscribePush | Everyone signed in |
| reports.copyOwesContacts | Manage dues and fees |
| reports.copyProgressContacts | View reports |
| reports.deleteReport | View reports, their own, and an admin any shared one |
| reports.downloadAttendance | Download CSVs, with View reports too |
| reports.downloadCustomReport | Download CSVs, with View reports too |
| reports.downloadMemberDetails | Download CSVs, with View reports too |
| reports.downloadProfilesToFix | Download CSVs, with View reports and Edit member details too |
| reports.downloadProgress | Download CSVs, with View reports too |
| reports.renameReport | View reports, their own, and an admin any shared one |
| reports.saveReport | View reports, a new one, their own, and an admin any shared one |
| reports.viewAttendance | View reports, within the dates asked for |
| reports.viewMemberDetails | View reports |
| reports.viewProfilesToFix | View reports, with Edit member details too |
| reports.viewProgressReport | View reports |
| reports.viewReportData | View reports, with money only for someone who sees it on its own pages |
| requirements.createRequirement | Set requirements |
| requirements.deleteRequirement | Set requirements |
| requirements.describeRequirementDelete | Set requirements |
| requirements.describeTargetChange | Set requirements |
| requirements.removeOverride | Set requirements |
| requirements.setOverride | Set requirements |
| requirements.setRequirementTargets | Set requirements |
| requirements.updateRequirement | Set requirements |
| roles.createRole | Change permissions |
| roles.deleteRole | Change permissions |
| roles.grantRole | Assign roles |
| roles.removeGrant | Assign roles |
| roles.updateRole | Change permissions |
| service-accounts.saveServiceAccount | System admin |
| setup.addChairRoleAsSystemAdmin | System admin |
| setup.chooseLeaders | Change permissions |
| setup.choosePositions | Change permissions |
| setup.finishSetup | Change permissions |
| setup.previewPositions | Change permissions |
| shared-files.addSharedFile | Manage shared files, with Google's file picker only when they hold a position with a Google account |
| shared-files.cancelSharedFileUpload | Manage shared files |
| shared-files.checkSharedLink | Manage shared files, with Google's file picker only when they hold a position with a Google account |
| shared-files.createSharedFolder | Manage shared files |
| shared-files.finishSharedFileUpload | Manage shared files |
| shared-files.finishSharedFileVersion | Manage shared files |
| shared-files.moveSharedItem | Manage shared files |
| shared-files.newSharedFileVersion | Manage shared files |
| shared-files.removeSharedFile | Manage shared files |
| shared-files.removeSharedFolder | Manage shared files |
| shared-files.renameSharedFile | Manage shared files |
| shared-files.renameSharedFolder | Manage shared files |
| shared-files.starSharedItem | Everyone signed in |
| shared-files.starSharedItemForEveryone | Manage shared files |
| shared-files.startSharedFileUpload | Manage shared files |
| shared-files.turnOnLinkSharing | Manage shared files, with Google's file picker only when they hold a position with a Google account |
| store.cancelOrder | Whoever placed the order, and Manage the store |
| store.createStoreItem | Manage the store |
| store.deleteStoreItem | Manage the store |
| store.markOrderPaid | Manage the store |
| store.markOrderPickedUp | Manage the store |
| store.markOrdersNotPaid | Manage the store |
| store.markOrdersNotPickedUp | Manage the store |
| store.markOrdersPaid | Manage the store |
| store.markOrdersPickedUp | Manage the store |
| store.placeOrder | Everyone signed in |
| store.setVenmoAccount | Change chapter settings |
| store.updateStoreItem | Manage the store |
| stored-files.deleteRecords | System admin |
| tasks.approveSubmission | Approve form answers |
| tasks.countAudience | Create tasks |
| tasks.createTask | Create tasks |
| tasks.deleteTask | Create tasks, but not a dues task, which HQ makes |
| tasks.describeAudienceChange | Create tasks |
| tasks.describeFormChange | Create tasks |
| tasks.discardTaskUpload | The member who uploaded it |
| tasks.downloadSubmissions | Approve form answers, with Download CSVs or as the form's own approver |
| tasks.downloadWhosDone | Download CSVs, with Create tasks too |
| tasks.markTaskDone | Whoever the task is for |
| tasks.markTaskNotDone | Whoever the task is for |
| tasks.reopenSubmission | Approve form answers |
| tasks.saveForm | Create tasks |
| tasks.sendBackSubmission | Approve form answers |
| tasks.startTaskUpload | Whoever the task is for |
| tasks.submitForm | Whoever the task is for |
| tasks.updateTask | Create tasks, but not a dues task, which HQ makes |
| tasks.viewManagedTasks | Create tasks, and Approve form answers |
| tasks.viewOwnTasks | Everyone signed in |
| term-start.reviewStart | Change chapter settings, with each choice's own permission to change it |
| terms.changeTermDates | Change term dates |
| terms.createTerm | Change chapter settings |
| terms.deleteTerm | Change chapter settings |
| terms.readDatesRefusal | Change term dates |
| terms.updateTerm | Change chapter settings |
| timeline.addTimelineNote | Manage the roster |
| timeline.deleteTimelineNote | Manage the roster, their own notes |
| timeline.memberTimeline | Everyone signed in, and its notes only Manage the roster |
| transitions.completeTransition | The executive board and admins |
| transitions.markTransitionStep | Whoever takes the position over |
| transitions.tickOffTransition | Whoever hands the position over or takes it over |
| two-step.resetAdminTwoStepAsSystemAdmin | System admin |
| two-step.resetTwoStep | Force a password reset, but not for themself or someone who can change permissions |
| two-step.saveTwoStepSettingsAsSystemAdmin | System admin |
| upload-settings.chooseSharedFileUploadFolder | System admin |
| upload-settings.saveUploadSettings | System admin |
| waitlist.acceptSpot | The member the spot is held for |
| waitlist.addToEventList | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| waitlist.declineSpot | The member the spot is held for |
| waitlist.joinWaitlist | Whoever the event lets sign up |
| waitlist.leaveWaitlist | The member themself, from a list they're on or an event they can see |
| waitlist.removeFromEventList | Whoever can edit the event: its calendar's editors, Edit all calendars, and its organiser and chairs when the chapter lets them |
| waitlist.saveWaitlistSettings | Change chapter settings |
