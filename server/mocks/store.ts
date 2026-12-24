import { and, eq, gt, inArray, isNull, lt, or, sql } from "drizzle-orm";
import {
  integer,
  jsonb,
  pgSchema,
  primaryKey,
  text,
  timestamp,
} from "drizzle-orm/pg-core";
import { now } from "../clock.ts";
import type { Database } from "../db/index.ts";
import type { ServiceName } from "./failures.ts";

// Where the mocks keep what they've been told: the database, because the dev
// site's servers share no memory. The tables are made here on first use, in a
// schema of their own. No migration makes them, so no other database has them.

const mocks = pgSchema("mocks");

/** Everything a mock keeps, such as an email or a message: one table for all of them. */
export const kept = mocks.table(
  "kept",
  {
    /** The service, and the kind of thing where it has several. */
    kind: text("kind").notNull(),
    id: text("id").notNull(),
    at: timestamp("at", { withTimezone: true }).notNull(),
    data: jsonb("data").notNull(),
  },
  (t) => [primaryKey({ columns: [t.kind, t.id] })],
);

const failures = mocks.table("failures", {
  service: text("service").primaryKey(),
  failure: text("failure").notNull(),
  /** For how many more calls, or null until it's changed. */
  times: integer("times"),
});

const KEPT_DAYS = 30;
/** Any number that nothing else locks with, nor with the one after it. */
const LOCK = 7_301_552;

export type Store = ReturnType<typeof createStore>;

export function createStore(database: () => Database) {
  // For the database it last had: a test gives each try one of its own.
  let madeIn: Database | undefined;
  let made: Promise<void> | undefined;

  /** The database, once it has the mocks' tables. */
  async function tables(): Promise<Database> {
    const db = database();
    if (madeIn !== db) made = undefined;
    madeIn = db;
    made ??= makeTables(db).catch((error: unknown) => {
      made = undefined;
      throw error;
    });
    await made;
    return db;
  }

  return {
    tables,

    async setFailure(
      service: ServiceName,
      failure: string | null,
      times: number | null,
    ): Promise<void> {
      const db = await tables();
      if (failure === null) {
        await db.delete(failures).where(eq(failures.service, service));
        return;
      }
      await db
        .insert(failures)
        .values({ service, failure, times })
        .onConflictDoUpdate({
          target: failures.service,
          set: { failure, times },
        });
    },

    /** What a service is set to, or null for its normal answers. */
    async failure(service: ServiceName) {
      const db = await tables();
      const [row] = await db
        .select({ failure: failures.failure, times: failures.times })
        .from(failures)
        .where(and(eq(failures.service, service), left));
      return row ?? null;
    },

    /**
     * The failure this call gets, if it's one of `among`. It counts as one of
     * the times in the same statement, so two calls never share the last one.
     */
    async takeFailure<F extends string>(
      service: ServiceName,
      among: readonly F[],
    ): Promise<F | null> {
      const db = await tables();
      const [row] = await db
        .update(failures)
        .set({ times: sql`${failures.times} - 1` })
        .where(
          and(
            eq(failures.service, service),
            inArray(failures.failure, [...among]),
            left,
          ),
        )
        .returning({ failure: failures.failure });
      return (row?.failure as F | undefined) ?? null;
    },

    /** Keeps something, and lets go of its kind's that are older than `days`. */
    async keep(...what: Keeping) {
      await keepIn(await tables(), ...what);
    },

    /**
     * Does `work` while nothing else here does its own, so what it reads is
     * still so when it writes. Inside, use only the database it's given.
     */
    async alone<T>(work: (tx: Database) => Promise<T>): Promise<T> {
      const db = await tables();
      return db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(${LOCK + 1})`);
        return work(tx);
      });
    },
  };
}

type Keeping = [
  kind: string,
  id: string,
  at: Date,
  data: unknown,
  days?: number,
];

/** `keep`, for work that has the database already. */
export async function keepIn(
  db: Database,
  ...[kind, id, at, data, days = KEPT_DAYS]: Keeping
) {
  await db
    .insert(kept)
    .values({ kind, id, at, data })
    .onConflictDoUpdate({
      target: [kept.kind, kept.id],
      set: { at, data },
    });
  const old = new Date(now().getTime() - days * 24 * 60 * 60 * 1000);
  await db.delete(kept).where(and(eq(kept.kind, kind), lt(kept.at, old)));
}

const left = or(isNull(failures.times), gt(failures.times, 0));

async function makeTables(db: Database): Promise<void> {
  await db.transaction(async (tx) => {
    // Two servers that make them at once would fail, "if not exists" or not.
    await tx.execute(sql`select pg_advisory_xact_lock(${LOCK})`);
    await tx.execute(sql`create schema if not exists mocks`);
    await tx.execute(sql`create table if not exists mocks.kept (
      kind text not null,
      id text not null,
      at timestamptz not null,
      data jsonb not null,
      primary key (kind, id)
    )`);
    await tx.execute(sql`create table if not exists mocks.failures (
      service text primary key,
      failure text not null,
      times integer
    )`);
  });
}
