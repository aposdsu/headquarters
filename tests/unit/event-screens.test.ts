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

describe("Fits your free time without the member's Google Calendar", () => {
  const cantTell =
    "HQ can't tell what fits until it can read your Google Calendar.";
  const connect = "Connect Google Calendar to see events that fit";
  type Props = ComponentProps<typeof EventsCalendar>;
  const draw = (google: Props["google"], view: Props["view"]) => {
    const props: Props = {
      view,
      chooseView: null,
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
  ] as const)("says HQ can't tell while it's %s, in %s", (google, view) => {
    const html = draw(google, view);
    expect(count(html, cantTell)).toBe(2);
    expect(html).not.toContain("Connect Google Calendar");
  });

  it.each(["list", "month"] as const)(
    "invites a member who never connected, in %s",
    (view) => {
      const html = draw("not-connected", view);
      expect(count(html, connect)).toBe(2);
      expect(html).not.toContain(cantTell);
    },
  );
});
