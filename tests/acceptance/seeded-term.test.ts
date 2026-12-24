// The made-up chapter's current term covers the day it was seeded on. No screen,
// so Vitest with PGlite.
//
// Contract: seed(db, { today }) takes the chapter's date and writes the terms
// seedTermsOn(today) returns; seed(db) alone writes seedTerms, whatever the day.
import { afterEach, describe, expect, it, vi } from "vitest";
import { seed, seedTerms, seedTermsOn } from "@/server/db/seed.ts";
import { createTestDb } from "../support/db.ts";

type Client = Awaited<ReturnType<typeof createTestDb>>["client"];

async function seeded<T>(
  today: string | undefined,
  read: (client: Client) => Promise<T>,
): Promise<T> {
  const t = await createTestDb();
  try {
    await seed(t.db, today ? { today } : undefined);
    return await read(t.client);
  } finally {
    await t.close();
  }
}

async function termRows(client: Client) {
  const result = await client.query<{
    id: string;
    name: string;
    startsOn: string;
    endsOn: string;
    isCurrent: boolean;
    requirementsStartOn: string | null;
  }>(
    `select id, name, starts_on::text as "startsOn", ends_on::text as "endsOn",
            is_current as "isCurrent",
            requirements_start_on::text as "requirementsStartOn"
     from terms order by starts_on`,
  );
  return result.rows;
}

async function everyRow(client: Client) {
  const tables = await client.query<{ name: string }>(
    `select table_name as name from information_schema.tables
     where table_schema = 'public' and table_type = 'BASE TABLE'
     order by table_name`,
  );
  const out: Record<string, string[]> = {};
  for (const { name } of tables.rows) {
    const rows = await client.query<{ r: string }>(
      `select to_jsonb(t)::text as r from public."${name}" t`,
    );
    out[name] = rows.rows.map((x) => x.r).sort();
  }
  return out;
}

/** Exactly one current term, holding `today`; no overlaps; next term after it. */
function expectCovers(
  rows: Awaited<ReturnType<typeof termRows>>,
  today: string,
) {
  const current = rows.filter((t) => t.isCurrent);
  expect(current, "one current term").toHaveLength(1);
  const [term] = current;
  expect(term).toMatchObject({
    id: seedTerms.fall2026.id,
    name: seedTerms.fall2026.name,
    startsOn: seedTerms.fall2026.startsOn,
  });
  expect(term.startsOn <= today, `starts by ${today}`).toBe(true);
  expect(term.endsOn >= today, `ends ${term.endsOn}, before ${today}`).toBe(
    true,
  );
  rows.slice(1).forEach((next, i) => {
    expect(next.startsOn > rows[i].endsOn, `${next.name} overlaps`).toBe(true);
  });
  const next = rows.find((t) => t.id === seedTerms.spring2027.id)!;
  expect(next.startsOn > term.endsOn, "next term is after this one").toBe(true);
  expect(next.endsOn >= next.startsOn, "next term ends after it starts").toBe(
    true,
  );
}

afterEach(() => {
  vi.useRealTimers();
  vi.doUnmock("@/server/db/index.ts");
});

describe("Seeded current term", () => {
  it.each([
    "2026-12-18",
    "2026-12-19",
    "2027-01-05",
    "2027-01-15",
    "2027-03-01",
    "2027-07-15",
    "2028-07-10",
  ])(
    "Confirm seeding on %s leaves exactly one current term, with that day inside it",
    async (today) => {
      const rows = await seeded(today, termRows);
      expectCovers(rows, today);
      const byStart = Object.values(seedTermsOn(today)).sort((a, b) =>
        a.startsOn.localeCompare(b.startsOn),
      );
      expect(rows).toEqual(byStart);
    },
  );

  it.each(["2026-09-15", "2026-12-17"])(
    "Confirm seeding on %s, before the term's last day, gives the usual chapter",
    async (today) => {
      expect(seedTermsOn(today)).toEqual(seedTerms);
      expect(await seeded(today, everyRow)).toEqual(
        await seeded(undefined, everyRow),
      );
    },
  );

  it("Confirm seeding twice for the same day gives identical data", async () => {
    expect(await seeded("2027-03-01", everyRow)).toEqual(
      await seeded("2027-03-01", everyRow),
    );
  });

  it("Confirm the seed command covers today's date in the chapter's time zone", async () => {
    const t = await createTestDb();
    try {
      vi.doMock("@/server/db/index.ts", () => ({
        getDb: () =>
          Object.assign(Object.create(t.db), {
            $client: { end: async () => {} },
          }),
      }));
      vi.useFakeTimers({ toFake: ["Date"] });
      // 9 pm on 1 March in California, already the 2nd in UTC.
      vi.setSystemTime(new Date("2027-03-02T05:00:00Z"));
      vi.spyOn(console, "log").mockImplementation(() => {});
      await import("../../scripts/seed.ts");

      const rows = await termRows(t.client);
      expectCovers(rows, "2027-03-01");
      expect(rows.find((r) => r.isCurrent)).toEqual(
        seedTermsOn("2027-03-01").fall2026,
      );
    } finally {
      vi.restoreAllMocks();
      await t.close();
    }
  });
});
