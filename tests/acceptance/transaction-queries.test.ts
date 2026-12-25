// Acceptance tests for asking the database one thing at a time inside a
// transaction. A transaction has a single connection, and version 9 of `pg`
// stops allowing several queries at once on it. Vitest + PGlite, plus ESLint's
// Node API for the lint rule.
import { ESLint } from "eslint";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createTestDb } from "../support/db.ts";
import * as s from "@/server/db/schema.ts";
import { pinClock, unpinClock } from "@/server/clock.ts";
import { loadAccess } from "@/server/permissions/check.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));

async function lint(filePath: string, code: string) {
  const eslint = new ESLint({ cwd: ROOT });
  const [result] = await eslint.lintText(code, {
    filePath: path.join(ROOT, filePath),
  });
  return result.messages.filter((m) => m.severity === 2);
}

const concurrent = (code: string) => `
import type { Database } from "@/server/db/index.ts";
export async function run(db: Database) {
  return db.transaction(async (tx) => {
    ${code}
  });
}
`;

describe("lint on several queries at once inside a transaction", () => {
  it("Confirm lint fails Promise.all over queries on a transaction and says to await one after another", async () => {
    const errors = await lint(
      "server/example-concurrent.ts",
      concurrent(
        "const [a, b] = await Promise.all([tx.select().from(x), tx.select().from(y)]); return [a, b];",
      ),
    );
    const found = errors.filter((m) => m.ruleId === "no-restricted-syntax");
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].message).toMatch(
      /await .*(one after another|in turn)|one (thing at a time|after another)/i,
    );
  });

  it.each(["allSettled", "race", "any"])(
    "Confirm lint fails Promise.%s over queries on a transaction",
    async (method) => {
      const errors = await lint(
        "server/example-concurrent.ts",
        concurrent(
          `return await Promise.${method}([tx.select().from(x), tx.select().from(y)]);`,
        ),
      );
      expect(
        errors.some(
          (m) =>
            m.ruleId === "no-restricted-syntax" &&
            /await .*(one after another|in turn)|one (thing at a time|after another)/i.test(
              m.message,
            ),
        ),
      ).toBe(true);
    },
  );

  it("Confirm lint passes Promise.all that does not use the transaction", async () => {
    const errors = await lint(
      "server/example-concurrent.ts",
      concurrent(
        "const [a, b] = await Promise.all([fetchOne(), fetchTwo()]); return [a, b];",
      ),
    );
    expect(
      errors.filter(
        (m) =>
          m.ruleId === "no-restricted-syntax" &&
          /await .*(one after another|in turn)|one (thing at a time|after another)/i.test(
            m.message,
          ),
      ),
    ).toEqual([]);
  });

  it("Confirm lint passes queries on a transaction awaited one after another", async () => {
    const errors = await lint(
      "server/example-concurrent.ts",
      concurrent(
        "const a = await tx.select().from(x); const b = await tx.select().from(y); return [a, b];",
      ),
    );
    expect(
      errors.filter(
        (m) =>
          m.ruleId === "no-restricted-syntax" &&
          /await .*(one after another|in turn)|one (thing at a time|after another)/i.test(
            m.message,
          ),
      ),
    ).toEqual([]);
  });
});

describe("loadAccess inside a transaction", () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    unpinClock();
    while (closers.length) await closers.pop()!();
  });

  it("Confirm loadAccess never has two queries in flight on a transaction and still returns the right access", async () => {
    pinClock(new Date("2027-02-10T20:00:00Z"));
    const t = await createTestDb();
    closers.push(t.close);
    const { db, client } = t;
    const [term] = await db
      .insert(s.terms)
      .values({
        name: "Spring 2027",
        startsOn: "2027-01-19",
        endsOn: "2027-05-14",
        isCurrent: true,
      })
      .returning();
    const [member] = await db
      .insert(s.members)
      .values({
        firstName: "Gina",
        lastName: "Rivera",
        email: "g@example.test",
      })
      .returning();
    const [role] = await db
      .insert(s.roles)
      .values({ name: "Role for Gina" })
      .returning();
    await db
      .insert(s.rolePermissions)
      .values({ roleId: role.id, permission: "change-permissions" });
    await db
      .insert(s.grants)
      .values({ roleId: role.id, termId: term.id, memberId: member.id });

    // Count the queries sent on a transaction's connection that have not
    // finished. Each query is sent the moment it is asked for.
    let inFlight = 0;
    let widest = 0;
    let total = 0;
    const real = client.transaction.bind(client);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    (client as any).transaction = (callback: (tx: any) => Promise<unknown>) =>
      real((inner) => {
        // The driver's query and exec are overloaded, so a counting wrapper
        // can't be typed against them; treat them as plain async functions here.
        const wrapped = inner as unknown as Record<
          "query" | "exec",
          (...args: unknown[]) => Promise<unknown>
        >;
        for (const method of ["query", "exec"] as const) {
          const original = wrapped[method].bind(inner);
          wrapped[method] = async (...args: unknown[]) => {
            inFlight++;
            total++;
            widest = Math.max(widest, inFlight);
            try {
              return await original(...args);
            } finally {
              inFlight--;
            }
          };
        }
        return callback(inner);
      });

    const access = await db.transaction((tx) => loadAccess(tx, member.id));

    expect(total).toBeGreaterThan(0);
    expect(widest).toBe(1);
    expect(access.isAdmin).toBe(false);
    expect(access.permissions.has("change-permissions")).toBe(true);
    expect(access.roleIds).toEqual([role.id]);
  });
});
