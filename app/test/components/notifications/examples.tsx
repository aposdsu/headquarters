"use client";

import { Page } from "@/app/(app)/_shell/page-frame";
import { FilterPanel } from "@/app/(app)/(shell)/notifications/filter-panel";
import { NotificationRow } from "@/app/(app)/(shell)/notifications/notification-row";
import { NotificationChoices } from "@/app/(app)/(shell)/settings/notifications/choices";
import {
  SETTING_KINDS,
  type Choices,
  type SettingKind,
} from "@/server/notifications/kinds";
import {
  NOTIFICATION_CATEGORIES,
  NO_FILTERS,
  type NotificationItem,
} from "@/server/notifications/model";

// The examples themselves are a client component: their handlers are
// functions, which a server page can't pass down.

const NOW = "2027-03-18T20:00:00.000Z";

function item(
  id: string,
  rest: Partial<NotificationItem> & Pick<NotificationItem, "parts">,
): NotificationItem {
  return {
    id,
    cursor: id,
    category: "events",
    kind: "example",
    icon: "clock",
    href: "/events",
    createdAt: "2027-03-18T18:00:00.000Z",
    isNew: false,
    actions: [],
    actionDone: null,
    announcement: null,
    ...rest,
  };
}

const ROWS: NotificationItem[] = [
  item("a", {
    isNew: true,
    parts: [
      { text: "A spot opened for you at " },
      { text: "Trivia night", bold: true },
      { text: ". Accept it by 10:00 AM Thu, Mar 18." },
    ],
    actions: ["accept-spot", "decline-spot"],
  }),
  item("b", {
    isNew: true,
    createdAt: "2027-03-18T19:20:00.000Z",
    category: "tasks",
    icon: "list-checks",
    parts: [
      { text: "New task: " },
      { text: "Pay spring dues", bold: true },
      { text: ", due Fri, Mar 19." },
    ],
    actions: ["mark-done"],
  }),
  item("c", {
    createdAt: "2027-03-18T17:00:00.000Z",
    parts: [
      { text: "A spot opened for you at " },
      { text: "Beach cleanup", bold: true },
      { text: "." },
    ],
    actions: ["accept-spot", "decline-spot"],
  }),
  item("d", {
    createdAt: "2027-03-18T16:00:00.000Z",
    icon: "circle-check",
    parts: [
      { text: "You're signed up for " },
      { text: "Movie night", bold: true },
      { text: " on Fri, Mar 26." },
    ],
    actions: ["accept-spot"],
    actionDone: "accept-spot",
  }),
  item("e", {
    category: "announcements",
    icon: "megaphone",
    createdAt: "2027-03-18T15:00:00.000Z",
    parts: [
      { text: "Diego Flores", bold: true },
      { text: " posted an urgent announcement: Chapter meeting moved." },
    ],
    announcement: {
      tone: "urgent",
      priority: "important",
      popup: true,
      execBoard: false,
    },
  }),
  item("f", {
    category: "announcements",
    icon: "megaphone",
    createdAt: "2027-03-18T14:00:00.000Z",
    parts: [
      { text: "Diego Flores", bold: true },
      { text: " posted an announcement." },
    ],
    announcement: {
      tone: "warning",
      priority: "standard",
      popup: false,
      execBoard: false,
    },
  }),
  item("g", {
    category: "announcements",
    icon: "megaphone",
    createdAt: "2027-03-17T14:00:00.000Z",
    parts: [
      { text: "Diego Flores", bold: true },
      { text: " posted an announcement." },
    ],
    announcement: {
      tone: "notice",
      priority: "standard",
      popup: false,
      execBoard: true,
    },
  }),
  item("h", {
    category: "announcements",
    icon: "megaphone",
    createdAt: "2027-03-17T13:00:00.000Z",
    parts: [
      { text: "Diego Flores", bold: true },
      { text: " posted an important announcement." },
    ],
    announcement: {
      tone: null,
      priority: "important",
      popup: false,
      execBoard: false,
    },
  }),
  item("i", {
    category: "events",
    icon: "trash-2",
    createdAt: "2027-03-10T13:00:00.000Z",
    href: null,
    parts: [{ text: "Beach cleanup", bold: true }, { text: " was deleted." }],
  }),
];

// A row from each group, at its starting values: the whole table is taller
// than a phone's screen, and a fixed tab bar would show through the picture.
const CHOICES = Object.fromEntries(
  SETTING_KINDS.map((k) => [k.id, { push: k.push, email: k.email }]),
) as Choices;

const SHOWN: SettingKind[] = [
  "event-cancelled",
  "sign-up",
  "credit",
  "task-added",
  "dues",
  "announcement",
  "event-to-close",
];

export function NotificationExamples() {
  const now = new Date(NOW);
  return (
    <Page
      title="Notification examples"
      width="list"
      actions={
        <FilterPanel
          filters={{ ...NO_FILTERS, needsAction: true, from: "2027-03-01" }}
          counts={{
            total: 8,
            byCategory: {
              events: 3,
              attendance: 1,
              tasks: 2,
              money: 0,
              announcements: 4,
              blog: 0,
              members: 0,
              system: 0,
            },
          }}
          categories={NOTIFICATION_CATEGORIES.filter((c) => c !== "blog")}
          today="2027-03-18"
          onChange={() => {}}
        />
      }
    >
      <ul
        data-testid="notification-rows"
        className="overflow-hidden rounded-md border border-border-default"
      >
        {ROWS.map((row, i) => (
          <NotificationRow
            key={row.id}
            item={row}
            now={now}
            timeZone="America/Los_Angeles"
            primaryAction={i === 0}
            busy={false}
            arrived={false}
            onAction={() => {}}
          />
        ))}
      </ul>
      <div data-testid="notification-choices" className="mt-4 max-w-[640px]">
        <NotificationChoices choices={CHOICES} kinds={SHOWN} />
      </div>
    </Page>
  );
}
