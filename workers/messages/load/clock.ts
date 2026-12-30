// A clock that can be moved forward, for a copy of the service that lives
// through a week in minutes. The service itself knows nothing of it.

const really = Date.now.bind(Date);

/** Each time it was moved: when that really was, and how far ahead it's been since. */
let moves = [{ since: 0, ahead: 0 }];

const ahead = () => moves.at(-1)!.ahead;

/** Moves the clock of everything that runs here, and only ever forward. */
export function setAhead(by: number): void {
  if (by < ahead()) throw new Error("The clock only goes forward.");
  if (by > ahead()) moves = [...moves, { since: really(), ahead: by }];
  Date.now = () => really() + ahead();
}

/**
 * Cloudflare keeps two times itself: when an alarm goes off, and when a
 * connection was last heard from. Both go by the real clock, so they're turned
 * into this one's on the way in and out.
 */
export function keepTimeBy(ctx: DurableObjectState): void {
  const { storage } = ctx;
  const { getAlarm, setAlarm } = storage;
  const { getWebSocketAutoResponseTimestamp: heard } = ctx;
  const change = (thing: object, name: string, value: unknown) =>
    Object.defineProperty(thing, name, { configurable: true, value });
  change(storage, "setAlarm", (at: number | Date) =>
    setAlarm.call(storage, Number(at) - ahead()),
  );
  change(storage, "getAlarm", async () => {
    const at = await getAlarm.call(storage);
    return at === null ? null : at + ahead();
  });
  change(ctx, "getWebSocketAutoResponseTimestamp", (connection: WebSocket) => {
    const at = heard.call(ctx, connection)?.getTime();
    if (at === undefined) return null;
    return new Date(at + moves.findLast(({ since }) => since <= at)!.ahead);
  });
}
