// Which notifications open beside the list on tablet and desktop: those that
// open one record's page. Every other link (a list, a settings page, a page
// for doing a job, Messages) goes to its page, which is built wide.

const ID = "([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})";

export type PanelTarget =
  | { kind: "event"; id: string }
  | { kind: "task"; id: string }
  | { kind: "submission"; taskId: string; memberId: string }
  | { kind: "close"; eventId: string }
  | { kind: "post"; id: string }
  | { kind: "order"; id: string }
  | { kind: "account"; id: string }
  | { kind: "report"; id: string };

const PAGES: [RegExp, (m: string[]) => PanelTarget][] = [
  [new RegExp(`^/events/${ID}$`, "i"), (m) => ({ kind: "event", id: m[1]! })],
  [new RegExp(`^/tasks/${ID}$`, "i"), (m) => ({ kind: "task", id: m[1]! })],
  [
    new RegExp(`^/tasks/${ID}/members/${ID}$`, "i"),
    (m) => ({ kind: "submission", taskId: m[1]!, memberId: m[2]! }),
  ],
  [
    new RegExp(`^/events/${ID}/close$`, "i"),
    (m) => ({ kind: "close", eventId: m[1]! }),
  ],
  [new RegExp(`^/blog/${ID}$`, "i"), (m) => ({ kind: "post", id: m[1]! })],
  [
    new RegExp(`^/store/orders/${ID}$`, "i"),
    (m) => ({ kind: "order", id: m[1]! }),
  ],
  [
    new RegExp(`^/money/members/${ID}$`, "i"),
    (m) => ({ kind: "account", id: m[1]! }),
  ],
  [
    new RegExp(`^/message-reports/${ID}$`, "i"),
    (m) => ({ kind: "report", id: m[1]! }),
  ],
];

/** The record a notification's link opens in the panel, or null for any other link. */
export function panelTarget(href: string | null): PanelTarget | null {
  if (!href) return null;
  const path = href.split(/[?#]/)[0]!;
  for (const [pattern, target] of PAGES) {
    const m = pattern.exec(path);
    if (m) return target(m);
  }
  return null;
}

/** Notifications with this one open in the details panel. */
export function openIn(id: string): string {
  return `/notifications?notification=${id}`;
}
