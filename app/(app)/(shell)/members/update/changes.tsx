import { MemberAvatar } from "@/components/ui/avatar";
import { StatusLabel } from "@/components/ui/status-label";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import type { HeldUntil } from "@/server/invitations";
import type { Detail, Plan } from "@/server/members/update-plan";
import { heldDay } from "../invitations-go-out";

// What an update would change: a row per member on phones, a row per changed
// detail from tablet up, each saying what else the change sets off.

export type ChangedMember = Plan["members"][number];

const note = cn("text-fg-muted", TYPE.small);

const EFFECT = {
  invitation: "Their invitation goes out",
  "new-invitation": "A new invitation goes to this address",
} as const;

/** What else a change sets off, and the flag on a new sign-in email. */
function SetsOff({
  name,
  detail,
  held,
}: {
  name: string;
  detail: Detail;
  held: HeldUntil;
}) {
  const first = name.split(" ")[0];
  return (
    <>
      {detail.effect && (
        <p className={note}>
          {EFFECT[detail.effect]}
          {held && ` on ${heldDay(held)}`}.
        </p>
      )}
      {detail.signsInWith && (
        <>
          <StatusLabel variant="attention" className="mt-1">
            Signs in with this
          </StatusLabel>
          <p className={cn("mt-1", note)}>
            {first} signs in with {detail.signsInWith}. The app emails a link to
            the new address, and the email changes once {first} opens it.
          </p>
        </>
      )}
    </>
  );
}

export function Changes({
  members,
  held,
}: {
  members: ChangedMember[];
  /** When the invitations go out, while they wait. */
  held: HeldUntil;
}) {
  return (
    <>
      <ul
        aria-label="Changes"
        className="mt-4 overflow-hidden rounded-md border border-border-default md:hidden"
      >
        {members.map((m) => (
          <li
            key={m.memberId}
            className="border-border-muted px-4 py-3 not-first:border-t"
          >
            <p className={cn("break-words", TYPE.itemTitle)}>{m.name}</p>
            {m.details.map((d) => (
              <div
                key={d.column}
                className={cn("mt-1 break-words", TYPE.small)}
              >
                <p>
                  {d.column}: {d.now}
                </p>
                <p className="text-fg-muted">Was {d.was || "none"}</p>
                <SetsOff name={m.name} detail={d} held={held} />
              </div>
            ))}
          </li>
        ))}
      </ul>
      <div
        role="region"
        aria-label="Changes"
        tabIndex={0}
        className="mt-4 hidden overflow-x-auto rounded-md border border-border-default md:block"
      >
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className={cn("bg-canvas-subtle text-fg-muted", TYPE.small)}>
              <th
                scope="col"
                className="sticky left-0 bg-canvas-subtle px-4 py-2 font-semibold"
              >
                Member
              </th>
              {["Detail", "Was", "Now"].map((h) => (
                <th key={h} scope="col" className="px-4 py-2 font-semibold">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          {members.map((m) => (
            <tbody key={m.memberId} className="border-t border-border-muted">
              {m.details.map((d, i) => (
                <tr key={d.column} className="align-top">
                  {i === 0 && (
                    <th
                      scope="rowgroup"
                      rowSpan={m.details.length}
                      className="sticky left-0 min-w-40 bg-canvas px-4 py-2 align-top font-semibold"
                    >
                      <span className="flex items-center gap-2">
                        <MemberAvatar
                          initials={m.initials}
                          photoUrl={m.photoUrl}
                          size={24}
                        />
                        {m.name}
                      </span>
                    </th>
                  )}
                  <td className="px-4 py-2 whitespace-nowrap">{d.column}</td>
                  <td className="px-4 py-2 text-fg-muted">{d.was || "None"}</td>
                  <td className="min-w-60 px-4 py-2">
                    {d.now}
                    <SetsOff name={m.name} detail={d} held={held} />
                  </td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
    </>
  );
}

/** The skipped rows, each with every reason it was skipped for. */
export const byRow = (skipped: Plan["skipped"]) => [
  ...Map.groupBy(skipped, (s) => s.row).values(),
];

/** Rows HQ won't use and columns it won't change, each with its reason. */
export function Skipped({
  skipped,
  leftOut,
}: {
  skipped: Plan["skipped"];
  leftOut: Plan["leftOut"];
}) {
  return (
    <>
      <ul
        aria-label="Skipped rows"
        className="mt-4 overflow-hidden rounded-md border border-border-default"
      >
        {skipped.length === 0 && (
          <li className="px-4 py-3 text-fg-muted">Nothing was skipped.</li>
        )}
        {byRow(skipped).map((problems) => (
          <li
            key={problems[0]!.row}
            className="border-border-muted px-4 py-3 not-first:border-t"
          >
            <p className={cn("break-words", TYPE.itemTitle)}>
              {problems[0]!.name || <span className="text-fg-muted">—</span>}
            </p>
            {problems.map((s, i) => (
              <div key={i} className="mt-1">
                <StatusLabel variant="danger">{s.label}</StatusLabel>
                <p className={cn("break-words", note)}>{s.reason}</p>
              </div>
            ))}
          </li>
        ))}
      </ul>
      {leftOut.length > 0 && (
        <section
          aria-labelledby="left-out"
          className="mt-4 overflow-hidden rounded-md border border-border-default"
        >
          <h2
            id="left-out"
            className={cn(
              "border-b border-border-default bg-canvas-subtle px-4 py-3",
              TYPE.sectionTitle,
            )}
          >
            Columns left out
          </h2>
          <ul>
            {leftOut.map((c, i) => (
              <li
                key={i}
                className="border-border-muted px-4 py-3 not-first:border-t"
              >
                <p className={cn("break-words", TYPE.itemTitle)}>{c.column}</p>
                <p className={note}>{c.reason}</p>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
