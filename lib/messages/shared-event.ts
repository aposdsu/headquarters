// What HQ tells a member's browser about an event shared in a chat. A message
// holds only which event it is, so this is read when its card is on screen.

/** The most events one request may ask about. */
export const EVENTS_AT_ONCE = 10;

/** An event's chat, for someone who's in it or may join it. */
export type EventChat = {
  id: string;
  /** Whether they're in it now. */
  isIn: boolean;
};

export type SharedEvent = {
  id: string;
  title: string;
  /** "Thu, Mar 18 · 2:00–5:00 PM" */
  when: string;
  /** Its first place, and "+1 more" when there are others. */
  place: string | null;
  spots: { taken: number; limit: number | null };
  /** "Service · 3 hours" */
  counts: string | null;
  /** The one thing to say about where the member stands. */
  standing:
    | {
        is:
          | "cancelled"
          | "over"
          | "signed-up"
          | "locked"
          | "held"
          | "can-sign-up";
      }
    /** `inLine` is there when they keep a place on the waiting list. */
    | { is: "not-for-you"; inLine?: true }
    /** `opens` is "Tue, Mar 16 at 5:00 PM". */
    | { is: "not-open"; opens: string }
    /** `room` is there when they could sign up now, and `opens` before anyone can. */
    | { is: "waiting"; place: number; room?: true; opens?: string }
    | { is: "full"; hasWaitlist: boolean };
  /** Left out when it has none, or none that's theirs to join. */
  chat?: EventChat;
};

/** One that can be shared, as "Share an event" lists it. */
export type UpcomingEvent = Pick<
  SharedEvent,
  "id" | "title" | "when" | "place"
>;

/**
 * An answer about events comes in lines, each one JSON. The first has the events
 * the member may see. The second, only for someone who connected Google
 * Calendar, has what each one overlaps there, which can take Google a while.
 */
export type SharedEventsLine =
  { events: SharedEvent[] } | { overlaps: Record<string, string> };

/** What signing up says, for someone whose setting put them in the event's chat too. */
export const signedUpSays = (inChat: boolean) =>
  inChat ? "Signed up. You're in its chat too." : "Signed up.";
