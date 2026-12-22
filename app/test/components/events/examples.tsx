"use client";

import { useState } from "react";
import {
  HeatMapPicker,
  PickerBox,
  type PickerData,
} from "@/components/heat-map-picker";
import { EmailAddressesField } from "@/components/email-addresses-field";
import { LocationField, type LocationValue } from "@/components/location-field";
import {
  MinutesBox,
  MinutesFailed,
  type MinutesLinking,
  type MinutesShown,
} from "@/app/(app)/(shell)/events/[id]/minutes";
import { CheckInFields } from "@/app/(app)/(shell)/events/check-in-fields";
import { RichTextEditor } from "@/components/rich-text-editor";
import { TimePicker } from "@/components/ui/time-picker";
import { TooltipProvider } from "@/components/ui/tooltip";

const LOCATIONS: LocationValue[] = [
  {
    key: "a",
    text: "De Anza Cove, 3000 N Mission Bay Dr, San Diego",
    note: "Meet at Drop-off 2",
  },
  { key: "b", text: "https://meet.google.com/abc-defg-hij", note: "" },
];

// 2:00 to 4:00 PM on a wall clock: only the times of day show.
const TIMES = {
  starts: new Date("2027-03-02T14:00:00Z"),
  ends: new Date("2027-03-02T16:00:00Z"),
};

const DESCRIPTION =
  "<h3>What to bring</h3><p>Water, a hat and <strong>closed-toe shoes</strong>. Gloves are <em>provided</em>.</p>" +
  '<ul><li>Sunscreen</li><li>A reusable bag</li></ul><p>Questions? <a href="https://example.com">Read the guide</a>.</p>' +
  "<table><thead><tr><th>Shift</th><th>Lead</th></tr></thead><tbody><tr><td>9:00 AM</td><td>Priya</td></tr></tbody></table>";

// A week of free time for 20 connected people: busiest at midday, with Sunday
// and the early hours quiet.
const WEEK: PickerData = {
  weekStart: "2027-03-07",
  connected: 20,
  cells: Array.from({ length: 7 * 32 }, (_, i) => {
    const day = Math.floor(i / 32);
    const slot = i % 32;
    const free = Math.max(0, 20 - Math.abs(slot - 12) - (day === 0 ? 12 : 0));
    return { free };
  }),
};

const MINUTES: MinutesShown = {
  url: "https://docs.google.com/document/d/example/edit",
  name: "Chapter meeting minutes, Mar 14",
  updated: { full: "Mon, Mar 15 at 9:40 AM", short: "Mar 15" },
  linkedBy: "Priya Shah",
  unavailable: false,
};
const LINKING: MinutesLinking = {
  eventId: "00000000-0000-4000-8000-000000000001",
  accounts: [],
  picker: null,
};

/** The event form's parts, and the event page's minutes, in their usual states. */
export function EventsExamples() {
  const [start, setStart] = useState<number | null>(14 * 60);
  const [locations, setLocations] = useState(LOCATIONS);
  const [email, setEmail] = useState("");
  const [emails, setEmails] = useState(["sam@example.com", "jordan@example"]);
  const [when, setWhen] = useState({
    start: { date: "2027-03-09", time: (19 * 60) as number | null },
    end: { date: "2027-03-09", time: (21 * 60) as number | null },
  });
  // The app's shell gives the editor's toolbar its tooltips; this page has none.
  return (
    <TooltipProvider>
      <section
        data-testid="time-picker"
        aria-label="Time picker"
        className="flex gap-2 p-4 pb-72"
      >
        <TimePicker
          label="Start time"
          value={start}
          onChange={setStart}
          className="w-[112px]"
        />
        <TimePicker
          label="Wrong time"
          value={null}
          onChange={() => {}}
          error
          className="w-[112px]"
        />
      </section>
      <section
        data-testid="check-in-fields"
        aria-label="Check-in fields"
        className="max-w-[640px] p-4"
      >
        <CheckInFields
          times={TIMES}
          opens="30-before-start"
          closes="halfway"
          onOpens={() => {}}
          onCloses={() => {}}
          typed={null}
          errors={{}}
        />
      </section>
      <section
        data-testid="check-in-fields-typed"
        aria-label="Check-in fields with the typed code choice"
        className="max-w-[640px] p-4"
      >
        <CheckInFields
          times={TIMES}
          opens="30-before-start"
          closes="halfway"
          onOpens={() => {}}
          onCloses={() => {}}
          typed={{
            checked: false,
            locations: [{ text: "https://zoom.us/j/123" }],
            onChange: () => {},
          }}
          errors={{}}
        />
      </section>
      <section
        data-testid="check-in-fields-error"
        aria-label="Check-in fields with an error"
        className="max-w-[640px] p-4"
      >
        <CheckInFields
          times={TIMES}
          opens="at-start"
          closes="10-after-start"
          onOpens={() => {}}
          onCloses={() => {}}
          typed={null}
          errors={{
            checkInCloses:
              "Check-in has to stay open for at least 30 minutes. Choose a later time.",
          }}
        />
      </section>
      <section
        data-testid="heat-map-picker"
        aria-label="Find a time"
        className="max-w-[640px] p-4"
      >
        <PickerBox
          title="When they're free"
          aside="20 of 34 connected"
          weekStart={WEEK.weekStart}
          firstWeek="2027-03-07"
          lastWeek="2027-05-02"
          onWeek={() => {}}
        >
          <HeatMapPicker
            data={WEEK}
            timeZone="America/Los_Angeles"
            busy={false}
            start={when.start}
            end={when.end}
            allDay={false}
            onPick={(start, end) => setWhen({ start, end })}
          />
        </PickerBox>
      </section>
      <section
        data-testid="location-field"
        aria-label="Location field"
        className="max-w-[640px] p-4"
      >
        <LocationField
          id="location"
          value={locations}
          onChange={setLocations}
        />
      </section>
      <section
        data-testid="email-addresses"
        aria-label="Several email addresses"
        className="max-w-[640px] p-4"
      >
        <EmailAddressesField
          label="Email addresses"
          hint="They can see all event details. Google emails them a link."
          text={email}
          onText={setEmail}
          addresses={emails}
          onAddresses={setEmails}
        />
      </section>
      <section
        data-testid="rich-text-editor"
        aria-label="Rich-text editor"
        className="max-w-[640px] p-4"
      >
        <RichTextEditor
          id="description"
          label="Description"
          initialHtml={DESCRIPTION}
          onChange={() => {}}
          placeholder="What to bring, where to meet, who to ask."
          uploadImage={async () => ({ ok: false, reason: "Not here." })}
        />
      </section>
      <section
        data-testid="rich-text-editor-empty"
        aria-label="Empty rich-text editor"
        className="max-w-[640px] p-4"
      >
        <RichTextEditor
          id="description-empty"
          label="Empty description"
          initialHtml=""
          onChange={() => {}}
          placeholder="What to bring, where to meet, who to ask."
          uploadImage={async () => ({ ok: false, reason: "Not here." })}
        />
      </section>
      <section
        data-testid="minutes"
        aria-label="Event minutes"
        className="flex max-w-[640px] flex-col gap-4 p-4"
      >
        <MinutesBox minutes={MINUTES} linking={null} />
        <MinutesBox minutes={MINUTES} linking={LINKING} />
        <MinutesBox
          minutes={{ ...MINUTES, unavailable: true }}
          linking={LINKING}
        />
        <MinutesFailed />
      </section>
    </TooltipProvider>
  );
}
