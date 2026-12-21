# HQ's data model: Data and API: #193 Announcement banners and pop-ups (switch `announcements`)

Part of [HQ's data model](../../../data-model.md).

#### #193 Announcement banners and pop-ups (switch `announcements`)

- **Tables read:** `announcements`.
- **Tables added:**
  - `announcements` gains `banner_text` (≤ 120), `banner_tone` check in ('urgent', 'warning', 'notice'), `banner_from`, `banner_until`, `popup_title`, `popup_text`, `popup_from`, `popup_until`; checks that each group is all set or all null, and each `until` is after its `from`. Partial indexes on `banner_until` and `popup_until` where not null.
  - `announcement_dismissals`: primary key (`announcement_id` → announcements cascade, `member_id` → members cascade); `banner_closed_at`, `popup_seen_at`.
- **Server functions:** `announcements.post`/`.update` accept the banner and pop-up fields; `announcements.close-banner({ announcementId })`, `announcements.mark-popups-seen({ announcementIds })` · any-member, in the audience. An urgent banner's notification is marked to push (#146).
- **Queries:** `liveBanners(db, access)` and `unseenPopups(db, access)`: in the member's audience (the executive board kind: the board and admins), window includes now, not dismissed. Read by the shell layout; no job runs on the windows.
- **Routes:** the shell layout (banner area, pop-up window); the form on `/announcements/manage`.
