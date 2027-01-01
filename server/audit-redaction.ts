import { eq, or, sql } from "drizzle-orm";
import { recordAudit } from "./audit-record.ts";
import type { Database } from "./db/index.ts";
import { auditLog, chapterSettings } from "./db/schema.ts";

// Redacts the advisor's email address from audit entries written while the log
// still spelled it out. The addresses come from the database, so nobody types
// one: the one alerts go to now, and any an older entry says it was changed to.

const REPLACEMENT = "withheld";
const ADVISOR_ACTION = "system.advisor-email";
const CHANGED_TO = /^Changed the advisor's email address to (\S+@\S+)$/;

/** Every column of an entry that holds free text. */
const TEXT_COLUMNS = {
  actor_name: "actorName",
  summary: "summary",
  record_id: "recordId",
  record_name: "recordName",
  field: "field",
  before: "before",
  after: "after",
} as const;

type Column = keyof typeof TEXT_COLUMNS;
type Property = (typeof TEXT_COLUMNS)[Column];
type Redaction = { id: string; set: Partial<Record<Property, string>> };

export type RedactionResult = {
  /** How many addresses were looked for. */
  addresses: number;
  /** Entries holding one. */
  entries: number;
  /** For each column, how many of those entries hold one there. */
  columns: Partial<Record<Column, number>>;
  /** Entries rewritten; none on a dry run. */
  changed: number;
};

const literal = (words: string) =>
  words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The address itself in any letter case, and never part of a longer one. A dot
 * or quote belongs to a longer address only with more of the address beyond it,
 * so one that ends a sentence or wraps the address doesn't count.
 */
function matcher(addresses: string[]): RegExp {
  const longestFirst = [...addresses].sort((a, b) => b.length - a.length);
  return new RegExp(
    `(?<![\\p{L}\\p{N}_%+-])(?<![\\p{L}\\p{N}_%+'-][.'])(?:${longestFirst.map(literal).join("|")})(?![\\p{L}\\p{N}_-]|\\.[\\p{L}\\p{N}])`,
    "giu",
  );
}

async function advisorAddresses(db: Database): Promise<string[]> {
  const current = await db
    .select({ value: chapterSettings.value })
    .from(chapterSettings)
    .where(eq(chapterSettings.name, "advisorEmail"));
  const older = await db
    .select({ summary: auditLog.summary })
    .from(auditLog)
    .where(eq(auditLog.action, ADVISOR_ACTION));
  const found = [
    ...current.map((row) => row.value),
    ...older.map((row) => CHANGED_TO.exec(row.summary)?.[1]),
  ];
  return [
    ...new Set(
      found.flatMap((address) =>
        address?.includes("@") ? [address.toLowerCase()] : [],
      ),
    ),
  ];
}

async function redactionsFor(
  db: Database,
  addresses: string[],
): Promise<Redaction[]> {
  if (!addresses.length) return [];
  // Narrows to the entries that may hold one; the matcher decides.
  const mayHold = or(
    ...addresses.flatMap((address) =>
      Object.values(TEXT_COLUMNS).map(
        (property) => sql`strpos(lower(${auditLog[property]}), ${address}) > 0`,
      ),
    ),
  );
  const rows = await db.select().from(auditLog).where(mayHold).for("update");
  const pattern = matcher(addresses);
  return rows.flatMap((row) => {
    const set: Redaction["set"] = {};
    for (const property of Object.values(TEXT_COLUMNS)) {
      const value = row[property];
      if (value === null) continue;
      const redacted = value.replace(pattern, REPLACEMENT);
      if (redacted !== value) set[property] = redacted;
    }
    return Object.keys(set).length ? [{ id: row.id, set }] : [];
  });
}

/**
 * In one transaction: finds the entries and, with `goAhead`, rewrites them and
 * adds an entry saying so. Without it, nothing is written.
 */
export async function redactAdvisorEmail(
  db: Database,
  { goAhead }: { goAhead: boolean },
): Promise<RedactionResult> {
  return db.transaction(async (tx) => {
    const addresses = await advisorAddresses(tx);
    const redactions = await redactionsFor(tx, addresses);
    const columns: RedactionResult["columns"] = {};
    for (const [column, property] of Object.entries(TEXT_COLUMNS)) {
      const n = redactions.filter((r) => property in r.set).length;
      if (n) columns[column as Column] = n;
    }
    const result = {
      addresses: addresses.length,
      entries: redactions.length,
      columns,
      changed: 0,
    };
    if (!goAhead || !redactions.length) return result;

    for (const { id, set } of redactions) {
      const rewritten = await tx
        .update(auditLog)
        .set(set)
        .where(eq(auditLog.id, id))
        .returning({ id: auditLog.id });
      result.changed += rewritten.length;
    }
    if (result.changed !== result.entries) {
      throw new Error("Not every entry was rewritten.");
    }
    await recordAudit(tx, "developer", {
      action: "audit-log.redact-advisor-email",
      summary: "Redacted the advisor's email address in older entries",
      recordType: "alert-settings",
      recordId: "advisorEmail",
      recordName: "The advisor",
    });
    return result;
  });
}
