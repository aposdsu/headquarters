// Which switches Admins says it needs before an admin can be added, on the
// server (PGlite). The page showing it is in
// system-get-started.alone.switches-off.spec.ts, which has every switch off:
// the browser servers force every switch to one state, so one switch off alone
// is only reachable here.
//
// The interface these tests build to:
//   server/get-started.ts
//     adminsNeed(db)    -> ("invitations" | "roles-and-grants")[]: the switches
//         adding an admin needs that aren't on for everyone, in that order.
//     admitsAdmins(db)  -> boolean: true only when that list is empty.
import { afterEach, beforeEach, describe, expect, it } from "vitest";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function load(specifier: string): Promise<any> {
  const target = specifier.startsWith("@root/")
    ? "../../" + specifier.slice("@root/".length)
    : specifier;
  return import(/* @vite-ignore */ target);
}

type Opened = {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  db: any;
  close: () => Promise<void>;
};
const open: Opened[] = [];
let savedSwitches: string | undefined;
beforeEach(() => {
  savedSwitches = process.env.APP_SWITCHES;
  delete process.env.APP_SWITCHES;
});
afterEach(async () => {
  if (savedSwitches === undefined) delete process.env.APP_SWITCHES;
  else process.env.APP_SWITCHES = savedSwitches;
  try {
    (await load("@root/server/features/check.ts")).clearSwitchCache();
  } catch {
    /* the test itself reports the missing module */
  }
  while (open.length) await open.pop()!.close();
});

async function world(states: Record<string, string>) {
  const { createTestDb } = await load("@root/tests/support/db.ts");
  const s = await load("@root/server/db/schema.ts");
  const t: Opened = await createTestDb();
  open.push(t);
  for (const [name, state] of Object.entries(states)) {
    await t.db
      .insert(s.featureSwitches)
      .values({ name, state })
      .onConflictDoUpdate({ target: s.featureSwitches.name, set: { state } });
  }
  (await load("@root/server/features/check.ts")).clearSwitchCache();
  return load("@root/server/get-started.ts").then((m) => ({
    db: t.db,
    ...m,
  }));
}

describe("what adding an admin needs", () => {
  it("needs nothing when Invitations and Roles and grants are both on for everyone", async () => {
    const w = await world({
      invitations: "everyone",
      "roles-and-grants": "everyone",
    });
    expect(await w.adminsNeed(w.db)).toEqual([]);
    expect(await w.admitsAdmins(w.db)).toBe(true);
  });

  it("needs Invitations alone when only it is off", async () => {
    const w = await world({
      invitations: "off",
      "roles-and-grants": "everyone",
    });
    expect(await w.adminsNeed(w.db)).toEqual(["invitations"]);
    expect(await w.admitsAdmins(w.db)).toBe(false);
  });

  it("needs Roles and grants alone when only it is off", async () => {
    const w = await world({
      invitations: "everyone",
      "roles-and-grants": "off",
    });
    expect(await w.adminsNeed(w.db)).toEqual(["roles-and-grants"]);
    expect(await w.admitsAdmins(w.db)).toBe(false);
  });

  it("needs both when both are off", async () => {
    const w = await world({
      invitations: "off",
      "roles-and-grants": "off",
    });
    expect(await w.adminsNeed(w.db)).toEqual([
      "invitations",
      "roles-and-grants",
    ]);
  });

  it("still needs a switch that is on for some people only", async () => {
    const w = await world({
      invitations: "some",
      "roles-and-grants": "everyone",
    });
    expect(await w.adminsNeed(w.db)).toEqual(["invitations"]);
  });
});

describe("how many features are on", () => {
  it("counts every switch as on outside production when none has been saved, so the step is done and nothing says all are off", async () => {
    const w = await world({});
    const s = await w.readGetStarted(w.db);
    expect(s.switchesOn).toBe(s.switches);
    expect(s.features).toBe(true);
  });

  it("counts one switch on and the rest off as some on", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const states: Record<string, string> = {};
    for (const f of FEATURES) states[f.name] = "off";
    states[FEATURES[0].name] = "everyone";
    const w = await world(states);
    const s = await w.readGetStarted(w.db);
    expect(s.switchesOn).toBe(1);
    expect(s.features).toBe(true);
  });

  it("counts none on when every switch is off", async () => {
    const { FEATURES } = await load("@root/server/features/list.ts");
    const states: Record<string, string> = {};
    for (const f of FEATURES) states[f.name] = "off";
    const w = await world(states);
    const s = await w.readGetStarted(w.db);
    expect(s.switchesOn).toBe(0);
    expect(s.features).toBe(false);
  });
});
