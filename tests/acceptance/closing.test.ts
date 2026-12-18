// Acceptance tests for the one rule on who can close an event. Vitest, no database:
// both functions are pure.
//
// The interface these tests build to (written before any code):
//   server/closing.ts
//     canCloseEvent(access, { organiserId: string | null, chairIds: string[] }) -> boolean
//       the organiser, one of the event's chairs, or anyone with "close-events"
//     canApproveClose(access, { organiserId: string | null, closedById: string | null }) -> boolean
//       the organiser or anyone with "close-events", and never closedById
//   server/check-in.ts  canRunCheckIn gives the same answers as canCloseEvent
import { describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  return import(/* @vite-ignore */ "../../" + specifier);
}

// An Access as loadAccess builds it, without the database.
function access(memberId: string, ...permissions: string[]) {
  return {
    memberId,
    isAdmin: false,
    groupIds: [],
    positionIds: [],
    accountTypeId: null,
    accountTypeIds: [],
    permissions: new Map(permissions.map((p) => [p, [{ kind: "member" }]])),
    takenAway: new Map(),
    roleIds: [] as string[],
    editsCalendarIds: new Set<string>(),
    chairsCanEdit: false,
  };
}

const organiser = access("organiser");
const chair = access("chair"); // a chair without "Close events"
const closer = access("holder", "close-events");
const other = access("other");
const holder2 = access("holder2", "close-events");

const answers = (
  fn: (a: ReturnType<typeof access>) => boolean,
  who: ReturnType<typeof access>[],
) => who.map(fn);

describe("who can close an event", () => {
  const event = { organiserId: "organiser", chairIds: ["chair"] };

  it("Confirm canCloseEvent says yes to the organiser, a chair and a Close events holder, and no to anyone else", async () => {
    const { canCloseEvent } = await load("server/closing.ts");
    expect(
      answers(
        (a) => canCloseEvent(a, event),
        [organiser, chair, closer, other],
      ),
    ).toEqual([true, true, true, false]);
  });

  it("Confirm canCloseEvent says no to everyone but a Close events holder when the event has no organiser or chairs", async () => {
    const { canCloseEvent } = await load("server/closing.ts");
    const bare = { organiserId: null, chairIds: [] };
    expect(
      answers((a) => canCloseEvent(a, bare), [organiser, chair, closer, other]),
    ).toEqual([false, false, true, false]);
  });

  it("Confirm canApproveClose, for an event closed by someone else, says yes to the organiser, no to a chair without Close events, yes to a Close events holder, and no to the closer and anyone else", async () => {
    const { canApproveClose } = await load("server/closing.ts");
    const closedByHolder = { organiserId: "organiser", closedById: "holder" };
    expect(
      answers(
        (a) => canApproveClose(a, closedByHolder),
        [
          organiser,
          chair,
          holder2,
          closer, // the closer, even holding "Close events"
          other,
        ],
      ),
    ).toEqual([true, false, true, false, false]);
  });

  it("Confirm canApproveClose, for an event closed by its organiser, says no to the organiser and yes to a Close events holder", async () => {
    const { canApproveClose } = await load("server/closing.ts");
    const closedByOrganiser = {
      organiserId: "organiser",
      closedById: "organiser",
    };
    expect(
      answers(
        (a) => canApproveClose(a, closedByOrganiser),
        [organiser, closer],
      ),
    ).toEqual([false, true]);
  });

  it("Confirm check-in's canRunCheckIn gives the same answers as canCloseEvent", async () => {
    const { canCloseEvent } = await load("server/closing.ts");
    const { canRunCheckIn } = await load("server/check-in.ts");
    const everyone = [organiser, chair, closer, other];
    for (const event of [
      { organiserId: "organiser", chairIds: ["chair"] },
      { organiserId: null, chairIds: [] },
    ]) {
      expect(answers((a) => canRunCheckIn(a, event), everyone)).toEqual(
        answers((a) => canCloseEvent(a, event), everyone),
      );
    }
  });

  // Reading of "a removed member": HQ signs a removed member out and strips their
  // positions (so they are no longer one of the event's chairs and, with no access,
  // hold nothing), and never lets them act. So (1) a removed chair, with the chair
  // position gone and no permissions, is answered no, and (2) a removed closer,
  // whose id still sits in closedById, doesn't stop the organiser or a Close events
  // holder from approving, while nobody who is removed can be given a yes.
  it("Confirm a removed member who lost their chair position and permissions can neither close nor approve", async () => {
    const { canCloseEvent, canApproveClose } = await load("server/closing.ts");
    const removed = access("removed-chair");
    expect(
      canCloseEvent(removed, { organiserId: "organiser", chairIds: ["chair"] }),
    ).toBe(false);
    expect(
      canApproveClose(removed, {
        organiserId: "organiser",
        closedById: "holder",
      }),
    ).toBe(false);
  });

  it("Confirm a removed member who closed the event doesn't stop the organiser or a Close events holder approving", async () => {
    const { canApproveClose } = await load("server/closing.ts");
    const event = { organiserId: "organiser", closedById: "removed-closer" };
    expect(
      answers((a) => canApproveClose(a, event), [organiser, closer, other]),
    ).toEqual([true, true, false]);
  });
});
