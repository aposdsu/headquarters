import { NoPermission, SettingsList } from "./frame";
import { loadSettingsGroups } from "./groups";
import AccountPage from "./account/page";
import AccountTypesPage from "./chapter/account-types/page";
import BlogSettingsPage from "./chapter/blog/page";
import CalendarsPage from "./chapter/calendars/page";
import CheckInSettingsPage from "./chapter/check-in/page";
import EventSettingsPage from "./chapter/events/page";
import GeneralPage from "./chapter/general/page";
import MenuPage from "./chapter/menu/page";
import MoneySettingsPage from "./chapter/money/page";
import PositionsPage from "./chapter/positions/page";
import ProfileFieldsPage from "./chapter/profile-fields/page";
import TermsPage from "./chapter/terms/page";
import GoogleCalendarPage from "./google-calendar/page";
import NotificationsPage from "./notifications/page";
import PrivacyPage from "./privacy/page";

const PAGES = {
  account: AccountPage,
  notifications: NotificationsPage,
  privacy: PrivacyPage,
  "google-calendar": GoogleCalendarPage,
  general: GeneralPage,
  menu: MenuPage,
  "account-types": AccountTypesPage,
  terms: TermsPage,
  "profile-fields": ProfileFieldsPage,
  "check-in": CheckInSettingsPage,
  money: MoneySettingsPage,
  calendars: CalendarsPage,
  events: EventSettingsPage,
  positions: PositionsPage,
  blog: BlogSettingsPage,
};

// Phones list the groups; tablet and desktop open the first one beside the
// sub-navigation.
export const instant = false;
export default async function SettingsPage() {
  const groups = await loadSettingsGroups();
  if (!groups.length) return <NoPermission />;
  // Edit profile opens another page, so it is never the one shown here.
  const first = groups.find((g) => g.slug !== "edit-profile");
  if (!first || first.slug === "edit-profile") return <NoPermission />;
  const First = PAGES[first.slug];
  return (
    <>
      <SettingsList groups={groups} />
      <div className="hidden settings-menu:block">
        <First />
      </div>
    </>
  );
}
