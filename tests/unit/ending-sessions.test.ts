import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";

// Only endSessions ends sessions, so what stops with a session always stops.
// Anywhere else is found by reading HQ's code for the ways there are to do it.

const ROOT = resolve(import.meta.dirname, "../..");
const HOME = "server/sessions.ts";
const ENDS = [
  // Drizzle: delete(sessions), delete(schema.sessions).
  /\bdelete\(\s*(?:\w+\.)?sessions\s*,?\s*\)/g,
  // Better Auth: deleteSession, deleteSessions, deleteUserSessions.
  /\bdelete(?:User)?Sessions?\b(?=\s*\()/g,
  // Better Auth's own endpoints, called from the server.
  /\brevoke(?:Other)?Sessions?\b(?=\s*\()/g,
  // The table's own name, in SQL written by hand.
  /\bdelete\s+from\s+(?:"?public"?\.)?"?session\b"?/gi,
];

const ways = (code: string) => ENDS.flatMap((way) => code.match(way) ?? []);

function* code(folder: string): Generator<string> {
  for (const entry of readdirSync(join(ROOT, folder), {
    withFileTypes: true,
  })) {
    const path = `${folder}/${entry.name}`;
    if (entry.isDirectory()) yield* code(path);
    else if (/\.tsx?$/.test(entry.name)) yield path;
  }
}

it("sessions are ended in one function only", () => {
  const found = ["app", "components", "lib", "scripts", "server"]
    .flatMap((folder) => [...code(folder)])
    .flatMap((file) =>
      ways(readFileSync(join(ROOT, file), "utf8")).map(
        (way) => `${file}: ${way}`,
      ),
    );
  expect(
    found.filter((f) => !f.startsWith(`${HOME}: `)),
    `End sessions with endSessions in ${HOME}, not here`,
  ).toEqual([
    // A sign-in refused because the password was reset meanwhile ends the
    // session it just started, before the browser has it. The reset itself
    // ended the others, with everything that stops with them.
    "server/forced-reset.ts: delete(sessions)",
    // Asking for a code after Google sign-in ends the session Google just
    // started before the browser has it, so nothing was opened with it.
    "server/two-step-auth.ts: deleteSession",
  ]);
  expect(found).toContain(`${HOME}: delete(sessions)`);
});

it("finds every way of ending sessions, and nothing else", () => {
  for (const line of [
    "await tx.delete(sessions).where(x)",
    "tx\n  .delete(\n    schema.sessions,\n  )",
    "ctx.context.internalAdapter.deleteSession(token)",
    "internalAdapter.deleteUserSessions(id)",
    "internalAdapter.deleteSessions(tokens)",
    "auth.api.revokeSession({ headers })",
    "auth.api.revokeOtherSessions({ headers })",
    'sql`delete from "session" where user_id = 1`',
  ]) {
    expect(ways(line), line).toHaveLength(1);
  }
  for (const line of [
    "deleteSessionCookie(ctx, true)",
    "endSessions(tx, id)",
    "revokeSessionsOnPasswordReset: true",
    "tx.delete(sessionNotes)",
    'sql`delete from "session_notes"`',
  ]) {
    expect(ways(line), line).toHaveLength(0);
  }
});
