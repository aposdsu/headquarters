import { describe, expect, it } from "vitest";
import {
  completeWords,
  rowLine,
  signInLines,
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
    someoneLeft: false,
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

  it("name nobody to get the password from when nobody holds it this term", () => {
    const h = joining();
    h.people.staying = [];
    expect(stepWords(h, "get-password").title).toBe("Get the password");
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

  it("say nothing about who stays when nobody does, and who to ask for the password", () => {
    const h = joining();
    h.someoneLeft = true;
    const signIn = "Do these signed in to treasurer@example.test.";
    expect(signInLines(h)).toEqual([signIn]);
    h.people.staying = [];
    expect(signInLines(h)).toEqual([
      signIn,
      "If nobody can give you its password, ask an admin for a new one.",
    ]);
    expect(stepWords(h, "two-step").description).toBe(
      "Remove the phone of anyone who no longer holds Treasurer.",
    );
    expect(stepWords(h, "password").description).toBe(
      "Then anyone who no longer holds Treasurer can't sign in.",
    );
  });

  it("come first on the row of someone joining", () => {
    expect(rowLine(joining(), "grace")).toBe("Get the position account first");
    const got = { by: grace, at };
    expect(rowLine(joining({ "get-password": got }), "grace")).toBe(
      "Tick off your part",
    );
  });

  it("stay as they were when someone who held it has gone, for whoever doesn't hold it now", () => {
    const h = joining({ password: { by: grace, at } });
    h.someoneLeft = true;
    h.people.staying = [ethan, maya];
    expect(rowLine(h, "grace")).toBe("1 of 4 account steps done");
    const says = (step: Parameters<typeof stepWords>[1]) =>
      stepWords(h, step).description;
    expect(says("backup-email")).toBe("Use your own email.");
    expect(says("two-step")).toBe(
      "Remove the phone of anyone who no longer holds Treasurer, and leave Ethan Nguyen's and Maya Chen's.",
    );
    expect(says("password")).toBe(
      "Then anyone who no longer holds Treasurer can't sign in. Give the new one to Ethan Nguyen and Maya Chen, in person.",
    );
    const words = completeWords(h);
    expect(words.title).toBe("Complete the hand-over without Grace Liu?");
    expect(words.warning).toBe(
      "The account steps aren't all done, so someone who no longer holds Treasurer may still be able to sign in to treasurer@example.test.",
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
