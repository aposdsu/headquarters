import {
  describeCalendarAudienceChange,
  updateCalendar,
} from "@/server/actions/calendars.ts";

type Args = Parameters<typeof updateCalendar>;

/** Changes who can see a calendar as its form does: asks what that changes, then saves with the answer. */
export async function changeAudience(
  db: Args[0],
  actor: Args[1],
  input: { calendarId: string; audience: object },
) {
  const said = await describeCalendarAudienceChange(db, actor, input);
  if (!said.ok) return said;
  return updateCalendar(db, actor, {
    ...input,
    asked: {
      ...said.data,
      lose: said.data.lose.map((p) => p.memberId),
      signedUp: said.data.signedUp.map((p) => p.memberId),
    },
  });
}
