import { describe, expect, it } from "vitest";
import { rowLine } from "../../app/(app)/(shell)/tasks/[id]/transition.tsx";
import type { Transition } from "@/server/transitions.ts";

// What each person reads after the due date on a hand-over's Tasks row.

const person = (id: string, name: string) => {
  const [firstName, lastName] = name.split(" ");
  const initials = `${firstName[0]}${lastName[0]}`;
  return { id, name, firstName, lastName, pronouns: null, initials };
};
const maya = person("maya", "Maya Chen");
const ethan = person("ethan", "Ethan Nguyen");
const grace = person("grace", "Grace Liu");
const keeper = person("keeper", "Sam Ortiz");
const term = { id: "t", name: "Fall 2027", startsOn: "", endsOn: "" };
const at = new Date("2027-03-21T12:00:00Z");

function handOver(
  steps: Transition["steps"] = {},
  accountEmail: string | null = "treasurer@aposdsu.org",
): Transition {
  return {
    id: "h",
    taskId: "task",
    position: { id: "p", name: "Treasurer", groupId: "g", accountEmail },
    from: term,
    to: term,
    people: { outgoing: [maya, ethan], incoming: [grace], staying: [keeper] },
    outgoingSide: [maya, ethan],
    steps,
    completedAt: null,
    completedBy: null,
    state: "in-progress",
  };
}

describe("a hand-over's row line", () => {
  it("tells someone holding it in both terms they keep it", () => {
    expect(rowLine(handOver(), "keeper")).toBe(
      "You keep Treasurer in both terms",
    );
  });

  it("shows the incoming holder the account steps first", () => {
    expect(rowLine(handOver(), "grace")).toBe("Start with the account steps");
    const two = handOver({
      "backup-phone": { by: grace, at },
      password: { by: grace, at },
    });
    expect(rowLine(two, "grace")).toBe("2 of 4 account steps done");
    expect(rowLine(handOver({}, null), "grace")).toBe("Tick off your part");
  });

  it("asks the outgoing holders to tick off from the start", () => {
    expect(rowLine(handOver(), "maya")).toBe("Tick off your part");
  });

  it("names who's left once a side has ticked off, by anyone on it", () => {
    const outgoingDone = handOver({ outgoing: { by: ethan, at } });
    expect(rowLine(outgoingDone, "maya")).toBe("Waiting for Grace Liu");
    const incomingDone = handOver({ incoming: { by: grace, at } });
    expect(rowLine(incomingDone, "grace")).toBe(
      "Waiting for Maya Chen or Ethan Nguyen",
    );
  });
});
