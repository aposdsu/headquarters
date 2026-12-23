import { describe, expect, it } from "vitest";
import {
  completeWords,
  rowLine,
  stepWords,
} from "../../app/(app)/(shell)/tasks/[id]/transition.tsx";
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
  accountEmail: string | null = "treasurer@example.test",
): Transition {
  return {
    id: "h",
    taskId: "task",
    position: { id: "p", name: "Treasurer", groupId: "g", accountEmail },
    from: term,
    to: term,
    people: { outgoing: [maya, ethan], incoming: [grace], staying: [keeper] },
    steps,
    completedAt: null,
    completedBy: null,
    state: "in-progress",
  };
}

describe("completing a hand-over for its holders", () => {
  it("warns that the outgoing holders may still get in to the account", () => {
    expect(completeWords(handOver()).warning).toContain("outgoing holders");
  });

  it("says nothing about outgoing holders when nobody is leaving", () => {
    const joining = handOver();
    joining.people.outgoing = [];
    const words = completeWords(joining);
    expect(JSON.stringify(words)).not.toMatch(/outgoing/i);
    expect(words.title).toBe("Complete the hand-over without Grace Liu?");
  });
});

describe("the position account's steps", () => {
  const joining = (steps: Transition["steps"] = {}) => {
    const h = handOver(steps);
    h.people.outgoing = [];
    return h;
  };

  it("get the password from whoever stays when nobody leaves, and change nothing", () => {
    expect(stepWords(joining(), "get-password")).toEqual({
      title: "Get the password from Sam Ortiz",
      description:
        "Then add your own phone to its 2-Step Verification, and leave the others as they are.",
    });
    const two = joining();
    two.people.staying = [keeper, ethan];
    expect(stepWords(two, "get-password").title).toBe(
      "Get the password from Sam Ortiz or Ethan Nguyen",
    );
  });

  it("say to share the new password when someone stays and someone leaves", () => {
    expect(stepWords(handOver(), "password").description).toBe(
      "Then the outgoing holders can't sign in. Give the new one to Sam Ortiz, in person.",
    );
    const all = handOver();
    all.people.staying = [];
    expect(stepWords(all, "password").description).toBe(
      "Then the outgoing holders can't sign in.",
    );
  });

  it("come first on the row of someone joining", () => {
    expect(rowLine(joining(), "grace")).toBe("Get the position account first");
    const got = { by: grace, at };
    expect(rowLine(joining({ "get-password": got }), "grace")).toBe(
      "Tick off your part",
    );
    // She changed it while someone was still leaving, so she has it.
    expect(rowLine(joining({ password: got }), "grace")).toBe(
      "Tick off your part",
    );
  });
});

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
