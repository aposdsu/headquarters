// The columns that hold a suggested event's state, checked by what the
// database keeps, refuses and does when a member is deleted.
import { beforeEach, describe, expect, it } from "vitest";
import {
  CHECK,
  freshDb,
  insert,
  make,
  one,
  tryInsert,
  type Client,
} from "../acceptance/schema-helpers.ts";

let c: Client;
beforeEach(async () => {
  c = await freshDb();
});

const event = (extra: Record<string, unknown> = {}) => ({
  title: "Movie night on the lawn",
  starts_at: "2100-01-01T10:00:00Z",
  ends_at: "2100-01-01T11:00:00Z",
  ...extra,
});

describe("Suggested events", () => {
  it("an event is a normal one unless it says otherwise", async () => {
    expect(await insert(c, "events", event())).toMatchObject({
      suggested_by_member_id: null,
      suggestion_state: null,
      suggestion_decided_by_member_id: null,
      suggestion_decided_at: null,
      suggestion_decline_reason: null,
    });
  });

  it("a suggestion is waiting or declined, and nothing else", async () => {
    for (const state of ["waiting", "declined"]) {
      expect(
        await tryInsert(c, "events", event({ suggestion_state: state })),
      ).toBeNull();
    }
    expect(
      await tryInsert(c, "events", event({ suggestion_state: "approved" })),
    ).toBe(CHECK);
  });

  it("deleting the suggester or the decider keeps the event", async () => {
    const suggester = await make.member(c);
    const decider = await make.member(c);
    const { id } = await insert(
      c,
      "events",
      event({
        suggested_by_member_id: suggester,
        suggestion_state: "declined",
        suggestion_decided_by_member_id: decider,
        suggestion_decided_at: "2099-12-01T10:00:00Z",
      }),
    );
    await c.query("delete from members where id in ($1, $2)", [
      suggester,
      decider,
    ]);
    expect(
      await one(c, "select * from events where id = $1", [id]),
    ).toMatchObject({
      suggested_by_member_id: null,
      suggestion_state: "declined",
      suggestion_decided_by_member_id: null,
    });
  });
});
