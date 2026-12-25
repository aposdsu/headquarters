import { createElement, type ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  ClosingScreen,
  type ClosingData,
  type Row,
} from "@/app/(app)/(shell)/events/[id]/close/closing-screen.tsx";
import { EventsCalendar } from "@/app/(app)/(shell)/events/events-calendar.tsx";
import { SummaryProvider } from "@/app/(app)/(shell)/events/summary-toggle.tsx";

// What the Events screens offer in each state, as first drawn.

vi.mock("next/navigation", () => ({
  useRouter: () => ({}),
  usePathname: () => "/events",
}));
vi.mock("@/app/(app)/_shell/page-frame", () => ({
  Page: ({ children }: { children: unknown }) => children,
}));
// The screens' server actions reach the database.
vi.mock("@/app/(app)/(shell)/events/actions", () => ({}));
vi.mock("@/app/(app)/(shell)/events/[id]/close/actions", () => ({}));

const text = (html: string) => html.replaceAll("&#x27;", "'");
const count = (html: string, words: string) => html.split(words).length - 1;

describe("Approve everyone who checked in", () => {
  const button = (rows: Partial<Row>[]) => {
    const data = {
      eventId: "e1",
      state: "open",
      canClose: true,
      canApprove: false,
      credits: [],
      requirements: [],
      rows: rows.map((r, i) => ({
        memberId: `m${i}`,
        name: `Person ${i}`,
        initials: "P",
        hasProfile: true,
        happened: "",
        decision: null,
        amounts: null,
        chairCredit: [],
        ...r,
      })),
    } as unknown as ClosingData;
    return renderToStaticMarkup(createElement(ClosingScreen, { data }));
  };
  const label = "Approve everyone who checked in";

  it("shows while someone who checked in has no decision", () => {
    expect(
      button([{ checkedIn: true, decision: "rejected" }, { checkedIn: true }]),
    ).toContain(label);
  });

  it("goes once everyone who checked in has one", () => {
    expect(
      button([
        { checkedIn: true, decision: "rejected" },
        { checkedIn: true, decision: "excused" },
        { checkedIn: false },
      ]),
    ).not.toContain(label);
  });
});

describe("One requirement's events", () => {
  type Props = ComponentProps<typeof EventsCalendar>;
  const entry = (over: Partial<Props["entries"][number]>) =>
    ({
      key: over.title,
      kind: "chapter",
      eventId: over.title,
      start: "2027-03-12T14:00",
      end: "2027-03-12T16:00",
      time: "2:00 PM",
      spotsTaken: 3,
      attendanceLimit: 3,
      action: null,
      waiting: null,
      suggestion: null,
      ...over,
    }) as Props["entries"][number];
  const draw = (over: Partial<Props>) =>
    text(
      renderToStaticMarkup(
        createElement(
          SummaryProvider,
          { hidden: true } as ComponentProps<typeof SummaryProvider>,
          createElement(EventsCalendar, {
            view: "list",
            chooseView: null,
            credit: { name: "Service", byHand: null },
            months: true,
            reading: true,
            date: "2027-02-10",
            today: "2027-02-10",
            now: "2027-02-10T12:00",
            show: "all",
            period: {
              title: "Today to Mar 12",
              days: ["2027-02-10", "2027-03-12"],
            },
            entries: [],
            lists: { signedUp: [], fits: null },
            fitsFirst: null,
            askFirstHint: null,
            // Hidden, which this list doesn't go by.
            calendars: [{ id: "c", name: "Service", hidden: true }] as never,
            google: "ok",
            googleCalendars: [],
            counts: { signedUp: 0, fits: null },
            ...over,
          } satisfies Props),
        ),
      ),
    );

  it("has the period and the filter chip, and nothing to page, filter or switch", () => {
    const html = draw({
      entries: [
        entry({ title: "Beach cleanup", attendanceLimit: 20 }),
        entry({ title: "Food bank" }),
      ],
    });
    expect(count(html, "Today to Mar 12")).toBe(1);
    expect(html).toMatch(
      /<a [^>]*aria-label="Remove filter: gives credit for Service"[^>]*href="\/events"|<a [^>]*href="\/events"[^>]*aria-label="Remove filter: gives credit for Service"/,
    );
    for (const gone of [">Today<", "Previous", "Next", ">Filter", "Month"]) {
      expect(html).not.toContain(gone);
    }
    expect(html).not.toContain("Showing 0 of 1");
    expect(html).toContain("Beach cleanup");
    // Only the one with no spot left.
    expect(count(html, ">Full<")).toBe(1);
    expect(html.indexOf(">Full<")).toBeGreaterThan(html.indexOf("Food bank"));
  });

  it("says when there's nothing to sign up for, and how else to get the credit", () => {
    const byHand =
      "An officer can also add credit for service outside the chapter, up to 5h this term.";
    const none = "No events to sign up for give Service credit right now.";
    const html = draw({ credit: { name: "Service", byHand } });
    expect(html).toContain(none);
    expect(html).toContain(byHand);
    expect(html).toContain("Show all events");
    expect(draw({})).toContain(none);
    expect(draw({})).not.toContain("An officer can also");
  });
});

describe("The hours in Day and Week", () => {
  it.each(["day", "week"] as const)(
    "have a name for screen readers, since they take focus, in %s",
    (view) => {
      const days =
        view === "day"
          ? ["2027-02-10"]
          : [7, 8, 9, 10, 11, 12, 13].map(
              (d) => `2027-02-${String(d).padStart(2, "0")}`,
            );
      const html = renderToStaticMarkup(
        createElement(
          SummaryProvider,
          { hidden: true } as ComponentProps<typeof SummaryProvider>,
          createElement(EventsCalendar, {
            view,
            chooseView: null,
            credit: null,
            months: true,
            reading: true,
            date: "2027-02-10",
            today: "2027-02-10",
            now: "2027-02-10T12:00",
            show: "all",
            period: { title: "February 2027", days },
            entries: [],
            lists: { signedUp: [], fits: null },
            fitsFirst: null,
            askFirstHint: null,
            calendars: [],
            google: "ok",
            googleCalendars: [],
            counts: { signedUp: 0, fits: null },
          } satisfies ComponentProps<typeof EventsCalendar>),
        ),
      );
      const scrollers = html.match(/<div[^>]*data-scrolls-first[^>]*>/g) ?? [];
      expect(scrollers.length).toBeGreaterThan(0);
      for (const tag of scrollers) {
        expect(tag).toContain('tabindex="0"');
        expect(tag).toContain('role="group"');
        expect(tag).toContain('aria-label="Hours"');
      }
    },
  );
});

describe("Fits your free time without the member's Google Calendar", () => {
  const cantTell =
    "The app can't tell what fits until it can read your Google Calendar.";
  const connect = "Connect Google Calendar to see events that fit";
  type Props = ComponentProps<typeof EventsCalendar>;
  const draw = (google: Props["google"], view: Props["view"]) => {
    const props: Props = {
      view,
      chooseView: null,
      credit: null,
      months: true,
      reading: true,
      date: "2027-02-10",
      today: "2027-02-10",
      now: "2027-02-10T12:00",
      show: "fits",
      period: { title: "February 2027", days: ["2027-02-10"] },
      entries: [],
      lists: { signedUp: [], fits: null },
      fitsFirst: null,
      askFirstHint: null,
      calendars: [],
      google,
      googleCalendars: [],
      counts: { signedUp: 0, fits: null },
    };
    return text(
      renderToStaticMarkup(
        createElement(
          SummaryProvider,
          { hidden: false } as ComponentProps<typeof SummaryProvider>,
          createElement(EventsCalendar, props),
        ),
      ),
    );
  };

  // Once in the view and once in desktop's box.
  it.each([
    ["failed", "list"],
    ["failed", "month"],
    ["access-ended", "list"],
    ["access-ended", "month"],
  ] as const)(
    "says the app can't tell while it's %s, in %s",
    (google, view) => {
      const html = draw(google, view);
      expect(count(html, cantTell)).toBe(2);
      expect(html).not.toContain("Connect Google Calendar");
    },
  );

  it.each(["list", "month"] as const)(
    "invites a member who never connected, in %s",
    (view) => {
      const html = draw("not-connected", view);
      expect(count(html, connect)).toBe(2);
      expect(html).not.toContain(cantTell);
    },
  );
});
