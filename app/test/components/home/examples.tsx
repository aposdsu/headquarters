import { HomeFileRow } from "@/app/(app)/(shell)/files/home-row";
import { Box, MutedRow } from "@/app/(app)/(shell)/groups/parts";
import { EventRow } from "@/app/(app)/(shell)/home/event-blocks";
import { HomeBlocks } from "@/app/(app)/(shell)/home/home-blocks";
import { TaskItems } from "@/app/(app)/(shell)/tasks/task-list";
import type { HomeEvent } from "@/server/home-events";
import type { HomeBlock } from "@/server/home-blocks";
import type { SharedFileRow } from "@/server/shared-files/list";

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
  { id: "my-tasks", name: "My tasks", shown: true },
  { id: "what-i-owe", name: "What I owe", shown: false },
  { id: "upcoming-events", name: "My upcoming events", shown: true },
  { id: "events-to-sign-up", name: "Events you can sign up for", shown: true },
  { id: "shared-files", name: "Recently shared files", shown: true },
];

const file: SharedFileRow = {
  id: "1",
  slug: "rush-week-schedule",
  name: "Rush week schedule",
  title: "Rush week schedule",
  url: "https://example.org/rush",
  kind: "page",
  site: "example.org",
  addedById: "1",
  addedBy: "Priya Raman",
  addedByInitials: "PR",
  addedOn: "Mar 2",
  updatedOn: null,
  unavailable: false,
  driveFileId: null,
  resourceKey: null,
  hasPicture: false,
};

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
            "my-tasks": (
              <Box title="My tasks" count={2}>
                <TaskItems
                  rows={[
                    {
                      id: "1",
                      title: "Send your headshot",
                      meta: "Was due Fri, Mar 12 · Closes Fri, May 14",
                      state: "overdue",
                    },
                    {
                      id: "2",
                      title: "Pay Spring 2027 dues",
                      meta: "Due Fri, Mar 19 · Ticks off when your dues are paid",
                      state: "due-soon",
                      auto: true,
                    },
                  ]}
                />
              </Box>
            ),
            "shared-files": (
              <Box title="Recently shared files">
                <HomeFileRow file={file} href="/files" />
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
