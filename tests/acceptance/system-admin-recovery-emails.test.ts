// What the other system admins and the one reset are told when the recovery
// command resets a system admin's login. Vitest integration tests (PGlite).
// The command isn't a person, so the emails say someone with access to the
// app's servers did it, and none carries a setup link or a password.
import { afterEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = { db: any; close: () => Promise<void> }; // eslint-disable-line @typescript-eslint/no-explicit-any
const open: Opened[] = [];
afterEach(async () => {
  while (open.length) await open.pop()!.close();
});

async function world() {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const { recoverSystemAdmin } = await load("@root/server/recovery.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  const db = t.db;
  const now = new Date();
  async function admin(email: string, first: string, last: string) {
    const id = `sa-${email}`;
    await db.insert(s.systemAdmins).values({
      id,
      name: email,
      firstName: first,
      lastName: last,
      email,
      emailVerified: true,
      twoFactorEnabled: true,
      createdAt: now,
      updatedAt: now,
    });
    await db.insert(s.systemAdminTwoFactors).values({
      id: `tf-${id}`,
      secret: "enc-secret",
      backupCodes: "enc-codes",
      userId: id,
    });
    return id;
  }
  const { sendSystemAdminSignInEmail } = await load(
    "@root/server/email/system-admin-sign-in.ts",
  );
  /**
   * Every queued email as it would be sent: the subject and lines the app's
   * own email writer makes from each row, with who it is for.
   */
  const sent = async () => {
    const out: { to: string; text: string }[] = [];
    for (const row of await db.select().from(s.outbox)) {
      await sendSystemAdminSignInEmail(
        async ({
          emails,
        }: {
          emails: { to: { address: string }; subject: string; text: string }[];
        }) => {
          for (const e of emails)
            out.push({ to: e.to.address, text: `${e.subject}\n${e.text}` });
        },
      )({ payload: row.payload, db, step: undefined });
    }
    return out;
  };
  const to = async (address: string) =>
    (await sent()).filter((m) => m.to === address).map((m) => m.text);
  const mail = async () => (await sent()).map((m) => m.text);
  return { db, s, admin, recover: recoverSystemAdmin, mail, to };
}

describe("The recovery command's emails", () => {
  it("Confirm resetting a system admin tells the one reset and every other system admin, saying someone with access to the app's servers did it, with no setup link and no password", async () => {
    const w = await world();
    await w.admin("sam@example.test", "Sam", "Okafor");
    await w.admin("kim@example.test", "Kim", "Lee");
    await w.admin("alex@example.test", "Alex", "Ng");
    const r = await w.recover(w.db, {
      reset: true,
      email: "sam@example.test",
    });

    const forSam = await w.to("sam@example.test");
    expect(forSam.length, "an email to the one reset").toBeGreaterThan(0);
    expect(forSam.join(" ")).toContain(
      "Someone with access to the app's servers",
    );
    expect(forSam.join(" ")).toContain(
      "reset your password and two-step sign-in",
    );

    for (const other of ["kim@example.test", "alex@example.test"]) {
      const got = await w.to(other);
      expect(got, `an email to ${other}`).toHaveLength(1);
      expect(got[0]).toContain("Someone with access to the app's servers");
      expect(got[0]).toContain("Sam Okafor");
      expect(got[0]).toContain("sign-in");
    }

    for (const m of await w.mail()) {
      expect(m).not.toContain("/set-up/");
      expect(m).not.toContain(r.password);
    }
  });

  it("Confirm the recovery command's reset is in the audit log as the command's doing, without a password", async () => {
    const w = await world();
    await w.admin("sam@example.test", "Sam", "Okafor");
    await w.admin("kim@example.test", "Kim", "Lee");
    const r = await w.recover(w.db, { reset: true, email: "sam@example.test" });
    const rows = await w.db.select().from(w.s.auditLog);
    expect(rows).toHaveLength(1);
    expect(rows[0].actorKind).toBe("developer");
    expect(rows[0].recordId).toBe("sa-sam@example.test");
    expect(JSON.stringify(rows[0])).not.toContain(r.password);
  });
});
