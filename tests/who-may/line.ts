import type { Permission } from "../../server/permissions/list.ts";
import type { People, World } from "./world.ts";

// What an area's file says about something the code alone doesn't: who may do
// it, and the people it's tried as. Each try starts from the same world and is
// undone, so no line sees what another changed.

/**
 * Someone in the made-up chapter, one permission's only holder, someone with
 * every other one, nobody signed in, or the system admin, who is no member.
 */
export type Person =
  | keyof People
  | `only:${Permission}`
  | `all-but:${Permission}`
  | "signed-out"
  | "system-admin";

/** Someone, or someone with something else to send or to set up first. */
export type Try =
  | Person
  | {
      as: Person;
      input?: (w: World) => unknown;
      given?: (w: World) => Promise<unknown>;
    };

/** What a route is asked with. */
export type Ask = {
  params?: Record<string, string>;
  query?: Record<string, string>;
  body?: unknown;
  headers?: Record<string, string>;
};

export type Line = {
  /**
   * As the table says it: "everyone" for everyone signed in, "no sign-in" for
   * anyone at all, or words such as "the event's chairs". For something with a
   * permission, only what the permission doesn't say, if anything.
   */
  who?: string;
  /** What it's sent. Left out, it's the smallest its schema takes. */
  input?: (w: World) => unknown;
  /** What to add to the smallest, where a rule in code wants something in it. */
  add?: Record<string, unknown>;
  /** What has to be there first. */
  given?: (w: World) => Promise<unknown>;
  /**
   * People it works for, and people it's refused for the same input. "everyone"
   * needs neither: any member gets as far as its work, and nobody does signed out.
   */
  allowed?: Try[];
  refused?: Try[];
  /** For one that isn't exported, or takes something else than one input. */
  call?: (
    w: World,
    asker: { memberId: string } | null,
    input: unknown,
  ) => unknown;
  /**
   * The people it works for are still told the input can't be used, after they've
   * been let in: a Google Doc no test can reach, say.
   */
  stopsLater?: true;
  /** Its answer comes from Better Auth, which reads a real session's cookie. */
  realSession?: true;
  /** Whether an answer that isn't an action's own says yes. */
  saysYes?: (answer: unknown) => boolean | Promise<boolean>;
};

export type Area = Record<string, Line>;
