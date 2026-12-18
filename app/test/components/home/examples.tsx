import { Box, MutedRow } from "@/app/(app)/(shell)/groups/parts";
import { EventRow } from "@/app/(app)/(shell)/home/event-blocks";
import { HomeBlocks } from "@/app/(app)/(shell)/home/home-blocks";
import type { HomeEvent } from "@/server/home-events";
import type { HomeBlock } from "@/server/home-blocks";

const TIME_ZONE = "America/New_York";

const event = (over: Partial<HomeEvent>): HomeEvent => ({
  id: "1",
  title: "Trivia night",
  starts: new Date("2027-03-18T23:00:00Z"),
  ends: new Date("2027-03-19T01:00:00Z"),
  allDay: false,
  place: "Student Union",
  spotsTaken: 14,
  attendanceLimit: 20,
  credit: "Fellowship 1",
  ...over,
});

const BLOCKS: HomeBlock[] = [
  { id: "my-progress", name: "My progress", shown: true },
  { id: "announcements", name: "Announcements", shown: true },
  { id: "what-i-owe", name: "What I owe", shown: false },
  { id: "upcoming-events", name: "My upcoming events", shown: true },
  { id: "events-to-sign-up", name: "Events you can sign up for", shown: true },
];

/** Home's term line and blocks with Customize home, and the event rows. */
export function HomeExamples() {
  const open = [
    event({}),
    event({
      id: "2",
      title: "Park cleanup",
      allDay: true,
      place: null,
      attendanceLimit: null,
      credit: "Service 3h",
    }),
  ];
  return (
    <>
      <section data-testid="home-blocks" aria-label="Home with its blocks">
        <HomeBlocks
          blocks={BLOCKS}
          startingOrder={BLOCKS.map((b) => ({ ...b, shown: true }))}
          customizable
          term={
            <>
              <span className="font-semibold text-fg-default">Spring 2027</span>
              {" · Week 7 of 16"}
            </>
          }
          slots={{
            "my-progress": (
              <Box title="My progress">
                <MutedRow>
                  You don&rsquo;t owe any requirements this term.
                </MutedRow>
              </Box>
            ),
            announcements: (
              <Box title="Announcements">
                <MutedRow>No announcements.</MutedRow>
              </Box>
            ),
            "upcoming-events": (
              <Box title="My upcoming events">
                <EventRow
                  event={event({})}
                  timeZone={TIME_ZONE}
                  withSpots={false}
                />
              </Box>
            ),
            "events-to-sign-up": (
              <Box title="Events you can sign up for">
                {open.map((e) => (
                  <EventRow
                    key={e.id}
                    event={e}
                    timeZone={TIME_ZONE}
                    withSpots
                  />
                ))}
              </Box>
            ),
          }}
        />
      </section>
    </>
  );
}
