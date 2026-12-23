import type { Database } from "@/server/db";
import { listMoneyTerms } from "@/server/dues";
import { termForToday } from "@/server/terms";

/** The terms a report can show, and the one asked for by its slug, else today's. */
export async function reportTerm(db: Database, asked: string | undefined) {
  const [terms, today] = await Promise.all([
    listMoneyTerms(db),
    termForToday(db),
  ]);
  const term =
    terms.find((t) => t.slug === asked) ??
    terms.find((t) => t.id === today?.id) ??
    terms.at(-1);
  return { terms, term };
}
