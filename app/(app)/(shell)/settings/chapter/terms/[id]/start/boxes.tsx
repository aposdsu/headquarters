import { Check, Minus, UserCheck } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { buttonClass } from "@/components/ui/button";
import { CheckboxRow } from "@/components/ui/checkbox";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { CarryOver, PositionRow } from "@/server/term-review";
import { Box } from "../../../../../groups/parts";
import {
  alreadyLine,
  alreadySetLines,
  amountsLine,
  emptyLine,
  grantLine,
  namedLine,
  withoutStatusLine,
} from "./words";

// The four boxes of what carries over to a term: with checkboxes while an
// officer can choose, or with a check or minus in place of each.

/** Whether a row is ticked, and a change to it; no change where they can't. */
export type Ticks = {
  isTicked: (key: string, carry: boolean) => boolean;
  onTick?: (key: string, ticked: boolean) => void;
};

export const holderKey = (positionId: string, memberId: string) =>
  `${positionId} ${memberId}`;

const small = cn("text-fg-muted", TYPE.small);

function Row({ children }: { children: ReactNode }) {
  return (
    <li className="border-border-muted px-4 py-2 not-first:border-t">
      {children}
    </li>
  );
}

/** A line under a box's header or at its end. */
function Note({ children }: { children: ReactNode }) {
  return (
    <li className="border-border-muted px-4 py-3 not-first:border-t">
      <p className={small}>{children}</p>
    </li>
  );
}

const Heading = ({ children }: { children: ReactNode }) => (
  <li className="border-border-muted bg-canvas-subtle px-4 py-2 not-first:border-t">
    <h4 className={cn("font-semibold", small)}>{children}</h4>
  </li>
);

function Lines({ title, detail }: { title: string; detail: string }) {
  return (
    <span className="min-w-0">
      <span className={cn("block", TYPE.itemTitle)}>{title}</span>{" "}
      <span className={cn("block", small)}>{detail}</span>
    </span>
  );
}

function IconRow({
  icon,
  title,
  detail,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
}) {
  return (
    <Row>
      <div className="flex min-h-11 items-start gap-2 py-1 lg:min-h-8">
        <span className="mt-1 shrink-0 text-fg-muted">{icon}</span>
        <Lines title={title} detail={detail} />
      </div>
    </Row>
  );
}

function TickRow({
  id,
  carry,
  ticks: { isTicked, onTick },
  title,
  detail,
}: {
  id: string;
  carry: boolean;
  ticks: Ticks;
  title: string;
  detail: string;
}) {
  const ticked = isTicked(id, carry);
  if (onTick) {
    return (
      <Row>
        <CheckboxRow
          checked={ticked}
          onCheckedChange={(next) => onTick(id, next)}
        >
          <Lines title={title} detail={detail} />
        </CheckboxRow>
      </Row>
    );
  }
  const Icon = ticked ? Check : Minus;
  return (
    <IconRow
      icon={
        <Icon
          role="img"
          aria-label={ticked ? "Carries over" : "Doesn't carry over"}
          className="size-4"
        />
      }
      title={title}
      detail={detail}
    />
  );
}

/** Once the term has started: what carried over, then what was left out. */
function byOutcome<T extends { carry: boolean }>(
  rows: T[],
  started: boolean,
  render: (rows: T[]) => ReactNode,
): ReactNode {
  if (!started) return render(rows);
  const out = rows.filter((r) => !r.carry);
  return (
    <>
      {render(rows.filter((r) => r.carry))}
      {out.length > 0 && <Heading>Left out</Heading>}
      {render(out)}
    </>
  );
}

export function PositionsBox({
  carryOver: { term, groups, empty, hasBoard, started },
  ticks,
  note,
}: {
  carryOver: CarryOver;
  ticks: Ticks;
  note?: ReactNode;
}) {
  const rows = groups.flatMap((g) =>
    g.rows.map((row) => ({
      ...row,
      group: g,
      carry:
        row.kind === "holder" &&
        ticks.isTicked(holderKey(row.positionId, row.memberId), row.carry),
    })),
  );
  const holders = rows.filter((r) => r.kind === "holder");
  const going = holders.filter((r) => r.carry).length;
  const boardGoesOn = rows.some(
    (r) => r.group.isExecutiveBoard && (r.kind === "named" || r.carry),
  );
  const inGroups = (list: typeof rows) =>
    groups.map((g) => {
      const own = list.filter((r) => r.group.id === g.id);
      return own.length > 0 ? (
        <PositionGroup
          key={g.id}
          name={g.name}
          rows={own}
          term={term.name}
          ticks={ticks}
        />
      ) : null;
    });
  return (
    <Box
      title="Positions"
      aside={
        holders.length > 0 &&
        `${going} of ${holders.length} ${started ? "carried on" : "carry on"}`
      }
    >
      {!started && hasBoard && !boardGoesOn && (
        <li className="p-4">
          <Flash variant="attention">
            {`Nobody on the executive board carries on, so ${term.name} starts with no officers.`}
          </Flash>
        </li>
      )}
      {note && <Note>{note}</Note>}
      {byOutcome(rows, started !== null, inGroups)}
      {empty.length > 0 && <Note>{emptyLine(empty)}</Note>}
    </Box>
  );
}

function PositionGroup({
  name,
  rows,
  term,
  ticks,
}: {
  name: string;
  rows: PositionRow[];
  term: string;
  ticks: Ticks;
}) {
  return (
    <>
      <Heading>{name}</Heading>
      {rows.map((row) => {
        if (row.kind === "named") {
          return (
            <IconRow
              key={row.positionId}
              icon={<UserCheck aria-hidden className="size-4" />}
              title={row.position}
              detail={namedLine(row.names, term)}
            />
          );
        }
        if (row.kind === "handed-over") {
          return (
            <IconRow
              key={row.positionId}
              icon={<Minus aria-hidden className="size-4" />}
              title={row.position}
              detail={`Nobody. The hand-over to ${term} is done.`}
            />
          );
        }
        const key = holderKey(row.positionId, row.memberId);
        return (
          <TickRow
            key={key}
            id={key}
            carry={row.carry}
            ticks={ticks}
            title={row.position}
            detail={
              row.status ? `${row.name} · ${row.status} in ${term}` : row.name
            }
          />
        );
      })}
    </>
  );
}

export function GrantsBox({
  carryOver: { term, grants, started },
  ticks,
  note,
}: {
  carryOver: CarryOver;
  ticks: Ticks;
  note?: ReactNode;
}) {
  if (!grants.length) return null;
  return (
    <Box title="Roles given">
      {note && <Note>{note}</Note>}
      {byOutcome(grants, started !== null, (rows) =>
        rows.map((g) =>
          g.already ? (
            <IconRow
              key={g.grantId}
              icon={<UserCheck aria-hidden className="size-4" />}
              title={g.role}
              detail={alreadyLine(g, term.name)}
            />
          ) : (
            <TickRow
              key={g.grantId}
              id={g.grantId}
              carry={g.carry}
              ticks={ticks}
              title={g.role}
              detail={grantLine(g, started !== null)}
            />
          ),
        ),
      )}
    </Box>
  );
}

export function RequirementsBox({
  carryOver: { requirements, started },
  ticks,
  note,
}: {
  carryOver: CarryOver;
  ticks: Ticks;
  note?: ReactNode;
}) {
  if (!requirements.length) return null;
  return (
    <Box title="Requirements">
      {note && <Note>{note}</Note>}
      {byOutcome(requirements, started !== null, (rows) =>
        rows.map((r) => (
          <TickRow
            key={r.requirementId}
            id={r.requirementId}
            carry={r.carry}
            ticks={ticks}
            title={r.name}
            detail={amountsLine(r)}
          />
        )),
      )}
    </Box>
  );
}

export function StatusesBox({
  carryOver: { term, from, statuses, started },
}: {
  carryOver: CarryOver;
}) {
  const { types, alreadySet, without } = statuses;
  const total = types.reduce((n, t) => n + t.count, 0);
  const line =
    "flex min-h-11 flex-wrap items-center justify-between gap-2 lg:min-h-8";
  return (
    <Box title="Statuses" aside={`${total} member${total === 1 ? "" : "s"}`}>
      {without.length > 0 && (
        <li className="p-4">
          <Flash variant="attention">
            {withoutStatusLine(without.length, term.name, started !== null)}
          </Flash>
        </li>
      )}
      {without.map((m) => (
        <Row key={m.id}>
          <div className={line}>
            <span className={cn("min-w-20 flex-1", TYPE.itemTitle)}>
              {m.name}
            </span>
            <Link
              href={`/members/manage/${m.id}`}
              className={buttonClass("default", "small")}
            >
              Set status
            </Link>
          </div>
        </Row>
      ))}
      {!started && (
        <Note>
          {`Everyone keeps the status they have when ${from.name} ends. Starting a term doesn't graduate anyone.`}
        </Note>
      )}
      {types.map((t) => (
        <Row key={t.id}>
          <div className={line}>
            <span className={cn("min-w-20 flex-1", TYPE.itemTitle)}>
              {t.name}
            </span>
            <span className="text-fg-muted tabular-nums">{t.count}</span>
          </div>
        </Row>
      ))}
      {alreadySetLines(alreadySet, term.name).map((words) => (
        <Note key={words}>{words}</Note>
      ))}
    </Box>
  );
}
