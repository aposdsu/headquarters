import { Banknote, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonClass } from "@/components/ui/button";
import { TYPE } from "@/components/ui/type";
import { money } from "@/lib/money";
import { dayDate } from "@/lib/term-dates";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { getLateFees, loadDuesAndFees, type MoneyTerm } from "@/server/dues";
import { FeeMenu } from "./dialogs";
import { MoneyBox, MoneyRow, MutedRow } from "./parts";
import { DuesTotalsBoxes, TotalsLayout } from "./totals";

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n} ${n === 1 ? one : many}`;

/** The Dues and fees tab: the term's dues per account type, and its one-off fees. */
export async function DuesAndFees({
  term,
  today,
}: {
  term: MoneyTerm;
  today: string;
}) {
  const db = getDb();
  const [{ dueOn, types, fees, totals }, late] = await Promise.all([
    loadDuesAndFees(db, term.id),
    getLateFees(db),
  ]);
  const setHref = `/money/dues/${term.slug}`;
  const anySet = dueOn !== null && types.some((t) => t.cents !== null);
  return (
    <TotalsLayout boxes={<DuesTotalsBoxes term={term.name} totals={totals} />}>
      <div className="flex flex-col gap-4 md:gap-6">
        <MoneyBox
          title={`${term.name} dues`}
          aside={
            anySet && (
              <>
                <span className={cn("text-fg-muted tabular-nums", TYPE.small)}>
                  Due {dayDate(dueOn)}
                </span>
                <Link
                  href={setHref}
                  className={buttonClass("default", "small")}
                >
                  Edit
                </Link>
              </>
            )
          }
        >
          {anySet ? (
            types.map((t) => (
              <MoneyRow
                key={t.id}
                title={t.name}
                meta={[
                  plural(t.members, "member"),
                  t.cents !== null && `${t.paidInFull} paid in full`,
                  t.changed > 0 && `${t.changed} with changed dues`,
                ]
                  .filter(Boolean)
                  .join(" · ")}
                amount={t.cents === null ? "No dues" : money(t.cents)}
                amountNote={t.from && `from ${t.from}`}
              />
            ))
          ) : (
            <li className="flex flex-col items-center gap-2 p-8 text-center">
              <Banknote aria-hidden className="size-6 text-fg-muted" />
              <p className="text-base leading-6 font-semibold">
                No dues for {term.name} yet
              </p>
              <p className="text-fg-muted">
                Set what each account type owes and when it&apos;s due.
              </p>
              <Link
                href={setHref}
                className={buttonClass("default", "control", "mt-2")}
              >
                Set dues
              </Link>
            </li>
          )}
        </MoneyBox>
        <section className="overflow-hidden rounded-md border border-border-default bg-canvas">
          <Link
            href="/money/late-fees"
            className="flex min-h-14 items-center gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
          >
            <span className="min-w-0 flex-1">
              <span className={cn("block", TYPE.itemTitle)}>Late fees</span>
              <span
                className={cn("block text-fg-muted tabular-nums", TYPE.small)}
              >
                {late.enabled && late.amountCents !== null
                  ? `${money(late.amountCents)}, added ${late.graceDays} ${late.graceDays === 1 ? "day" : "days"} after dues are due`
                  : "Off"}
              </span>
            </span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 text-fg-muted"
            />
          </Link>
        </section>
        <MoneyBox title="One-off fees" count={fees.length}>
          {fees.length === 0 && <MutedRow>No one-off fees this term.</MutedRow>}
          {fees.map((f) => (
            <MoneyRow
              key={f.id}
              title={f.name}
              meta={[
                `${money(f.cents)} each`,
                plural(f.members, "member"),
                f.dueOn && `Due ${dayDate(f.dueOn)}`,
              ]
                .filter(Boolean)
                .join(" · ")}
              amount=""
              menu={
                <FeeMenu
                  fee={{
                    id: f.id,
                    name: f.name,
                    amountCents: f.cents,
                    dueOn: f.dueOn,
                    members: f.members,
                    paid: f.paid,
                    deleted: f.deleted,
                    addedEarlier: f.addedOn < today,
                  }}
                />
              }
            />
          ))}
        </MoneyBox>
      </div>
    </TotalsLayout>
  );
}
