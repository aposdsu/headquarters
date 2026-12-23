import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { removeMember } from "@/server/actions/members.ts";
import { startChat } from "@/server/actions/messages.ts";
import { accounts, admins, chats, members } from "@/server/db/schema.ts";
import { clearSwitchCache } from "@/server/features/check.ts";
import { createPostgresDb, describeOnPostgres } from "../support/postgres.ts";

// Starting a chat with someone while they're being removed, on a real Postgres:
// both need that member's row and the lock on who's in chats, so they have to
// take them in one order or each waits for the other for good.

const CHAT_PEOPLE = {
  text: "select pg_advisory_xact_lock(hashtext('chat-people'))",
};

describeOnPostgres("Overlapping changes to a chat's people", () => {
  let t: Awaited<ReturnType<typeof createPostgresDb>>;
  beforeEach(async () => {
    vi.stubEnv("APP_SWITCHES", "on");
    vi.stubEnv("MESSAGES_URL", undefined);
    clearSwitchCache();
    t = await createPostgresDb();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    clearSwitchCache();
    await t.close();
  });

  async function person(name: string) {
    await t.db
      .insert(accounts)
      .values({ id: name, name, email: `${name}@example.test` });
    const [member] = await t.db
      .insert(members)
      .values({ firstName: name, lastName: "Rivera", accountId: name })
      .returning({ id: members.id });
    return member!.id;
  }
  async function people() {
    const [officer, a, b] = [
      await person("olive"),
      await person("ana"),
      await person("ben"),
    ];
    await t.db.insert(admins).values({ memberId: officer });
    return {
      start: () =>
        startChat(
          t.db,
          { memberId: a },
          { id: crypto.randomUUID(), memberIds: [b] },
        ),
      remove: () => removeMember(t.db, { memberId: officer }, { memberId: b }),
    };
  }

  it("saves a chat that was started first, then removes the member", async () => {
    const { start, remove } = await people();
    const release = await t.hold(CHAT_PEOPLE);
    const started = start();
    await t.heldUp(1);
    const removed = remove();
    await t.heldUp(2);
    await release();
    expect(await started).toMatchObject({ ok: true });
    expect(await removed).toMatchObject({ ok: true });
    expect(await t.db.$count(chats)).toBe(1);
  });

  it("refuses a chat with someone whose removal came first", async () => {
    const { start, remove } = await people();
    const release = await t.hold(CHAT_PEOPLE);
    const removed = remove();
    await t.heldUp(1);
    const started = start();
    await t.heldUp(2);
    await release();
    expect(await removed).toMatchObject({ ok: true });
    expect(await started).toMatchObject({
      ok: false,
      error: "invalid-input",
    });
    expect(await t.db.$count(chats)).toBe(0);
  });
});
