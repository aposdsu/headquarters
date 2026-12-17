// Who an event's audience reaches, shared by the server's checks and the
// event form. An audience is any mix of account types, groups and positions;
// each is a "reach key": "account-type:id", "group:id" or "position:id".

export type Audience = {
  accountTypeIds: string[];
  groupIds: string[];
  positionIds: string[];
};

/** Who each reach key covers today, and each position's group. */
export type Reach = {
  members: Map<string, Set<string>>;
  groupOf: Map<string, string>;
};

/** The audience's choices as reach keys. */
export const audienceKeys = (a: Audience) => [
  ...a.accountTypeIds.map((id) => `account-type:${id}`),
  ...a.groupIds.map((id) => `group:${id}`),
  ...a.positionIds.map((id) => `position:${id}`),
];

/** Everyone an audience reaches today. */
export function reached(reach: Reach, audience: Audience): Set<string> {
  return new Set(
    audienceKeys(audience).flatMap((k) => [...(reach.members.get(k) ?? [])]),
  );
}

/**
 * The sign-up choices that reach people who can't see the event, as reach
 * keys. A choice is inside when it's chosen for who can see it too, when it's
 * a position in a group chosen there, or when everyone it reaches today can
 * see it. One that reaches nobody yet is outside unless it's chosen there.
 */
export function outsideWhoCanSee(
  reach: Reach,
  whoCanSee: "everyone" | Audience,
  whoCanSignUp: "everyone-who-can-see" | Audience,
): string[] {
  if (whoCanSee === "everyone" || whoCanSignUp === "everyone-who-can-see") {
    return [];
  }
  const seeKeys = new Set(audienceKeys(whoCanSee));
  const seers = reached(reach, whoCanSee);
  return audienceKeys(whoCanSignUp).filter((k) => {
    if (seeKeys.has(k)) return false;
    const [kind, id] = k.split(":") as [string, string];
    const group = kind === "position" ? reach.groupOf.get(id) : undefined;
    if (group && seeKeys.has(`group:${group}`)) return false;
    const people = [...(reach.members.get(k) ?? [])];
    return people.length === 0 || people.some((m) => !seers.has(m));
  });
}
