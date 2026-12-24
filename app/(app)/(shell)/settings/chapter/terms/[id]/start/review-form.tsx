"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { startsAfresh } from "@/components/starts-afresh";
import { useAskBeforeLeaving } from "@/components/ask-before-leaving";
import { refusalOf } from "@/components/refusal";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { useRefusedField } from "@/components/use-refused-field";
import { cn, within15s } from "@/lib/utils";
import type { CarryOver } from "@/server/term-review";
import { FormButtons } from "../../../../../members/form-buttons";
import { saveReview } from "../../../../actions";
import { KeptNotice, useKeptPage } from "@/components/kept-page";
import {
  GrantsBox,
  holderKey,
  PositionsBox,
  RequirementsBox,
  StatusesBox,
  type Ticks,
} from "./boxes";

const LIST = "/settings/chapter/terms";

type Refusal =
  { why: "saved-first" | "not-theirs"; message: string } | { why: "started" };

/** Which parts this officer can choose. */
export type Can = {
  positions: boolean;
  grants: boolean;
  requirements: boolean;
};

/**
 * What carries over to a term that hasn't started, with a checkbox for each
 * thing an officer can choose. Saving without a change counts as a review.
 */
export const ReviewForm = startsAfresh(OpenReviewForm);

function OpenReviewForm({
  carryOver,
  can,
  intro,
  startDay,
  moved,
  savedToast,
}: {
  carryOver: CarryOver;
  can: Can;
  intro: string;
  /** Asks for the day requirements start, until it's chosen. */
  startDay: ReactNode;
  /** When the requirements went ahead, in place of their instructions. */
  moved: string | null;
  savedToast: string;
}) {
  const router = useRouter();
  const { keep, showLatest, refused: notSaved, notice } = useKeptPage();
  const { term } = carryOver;
  // Only what they've changed, so the rest follows what the page was sent.
  const [changed, setChanged] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState<Refusal | null>(null);
  const focusRefused = useRefusedField();
  const over = refused?.why === "started";

  const isTicked = (key: string, carry: boolean) => changed[key] ?? carry;
  const ticks = (editable: boolean): Ticks => ({
    isTicked,
    ...(editable &&
      !over && {
        onTick: (key: string, ticked: boolean) =>
          setChanged({ ...changed, [key]: ticked }),
      }),
  });

  /** Everything they can choose, as it stands on the page or with other ticks. */
  const choices = (ticked = changed) => [
    ...(can.positions
      ? carryOver.groups.flatMap((g) =>
          g.rows.flatMap((r) =>
            r.kind === "holder"
              ? {
                  positionId: r.positionId,
                  memberId: r.memberId,
                  carry: ticked[holderKey(r.positionId, r.memberId)] ?? r.carry,
                }
              : [],
          ),
        )
      : []),
    ...(can.grants
      ? carryOver.grants
          .filter((g) => !g.already)
          .map(({ grantId, carry }) => ({
            grantId,
            carry: ticked[grantId] ?? carry,
          }))
      : []),
    ...(can.requirements && !moved
      ? carryOver.requirements.map(({ requirementId, carry }) => ({
          requirementId,
          carry: ticked[requirementId] ?? carry,
        }))
      : []),
  ];

  // The page can be kept for going back to, so its ticks go with leaving it.
  function letGo() {
    setChanged({});
    setRefused(null);
    showLatest();
  }
  const unsaved = JSON.stringify(choices()) !== JSON.stringify(choices({}));
  const leaving = useAskBeforeLeaving({
    changed: unsaved && !over,
    showsSaved: true,
    saving,
    onLeave: letGo,
  });

  function refuse(refusal: Refusal) {
    setRefused(refusal);
    focusRefused("refused");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    keep();
    try {
      const result = await within15s(
        saveReview({
          termId: term.id,
          seenReviewedAt: carryOver.saved?.at.toISOString() ?? null,
          fromTermId: carryOver.from.id,
          choices: choices(),
        }),
      );
      if (result.ok) {
        toast.success(savedToast);
        leaving.saved();
        letGo();
        router.push(LIST);
      } else if (
        result.error === "invalid-input" &&
        result.fieldErrors.seenReviewedAt
      ) {
        refuse({
          why: "saved-first",
          message: result.fieldErrors.seenReviewedAt[0]!,
        });
      } else if (
        result.error === "invalid-input" &&
        result.fieldErrors.fromTermId
      ) {
        refuse({
          why: "saved-first",
          message: result.fieldErrors.fromTermId[0]!,
        });
      } else if (refusalOf(result)) {
        refuse({ why: "not-theirs", message: refusalOf(result)! });
      } else if (result.error === "closed") {
        refuse({ why: "started" });
      } else if (!notSaved(result.error)) {
        throw new Error(result.error);
      }
    } catch {
      toast.error("Couldn't save. Try again.");
    } finally {
      setSaving(false);
    }
  }

  const note = (editable: boolean, permission: string, own: ReactNode) =>
    editable ? own : `People who can ${permission} choose these.`;

  return (
    <form onSubmit={submit} noValidate>
      {leaving.question}
      <h3 className="text-base leading-6 font-semibold">
        {`What carries over to ${term.name}`}
      </h3>
      {!over && <p className={cn("text-fg-muted", TYPE.small)}>{intro}</p>}
      {startDay}
      {/* When it has only changed, the refusal below says who saved it. */}
      {notice !== "changed" && (
        <KeptNotice thing="term" busy={saving} className="mt-4" />
      )}
      {carryOver.reviewedFrom && !refused && (
        <Flash variant="attention" className="mt-4">
          {`This was reviewed with what ${carryOver.reviewedFrom} had. ${term.name} carries over from ${carryOver.from.name} now, so review it again.`}
        </Flash>
      )}
      {refused && (
        <Flash
          id="refused"
          tabIndex={-1}
          variant="danger"
          className="mt-4 whitespace-pre-line"
          action={
            refused.why !== "not-theirs" && (
              <Button
                size="small"
                onClick={() => {
                  showLatest();
                  router.refresh();
                }}
              >
                {over ? "See what carried over" : "Load the latest"}
              </Button>
            )
          }
        >
          {refused.why === "started"
            ? `${term.name} has started, so this can't change anymore.`
            : refused.message}
        </Flash>
      )}
      <div className="mt-4 flex flex-col gap-4">
        <PositionsBox
          carryOver={carryOver}
          ticks={ticks(can.positions)}
          note={note(
            can.positions,
            "manage groups and positions",
            <>
              Untick anyone who&apos;s leaving. To put someone new in, name them
              in{" "}
              <Link
                href={`/groups/assign?term=${term.id}`}
                className="text-link underline"
              >
                Assign positions
              </Link>
              , and they replace whoever is here.
            </>,
          )}
        />
        <GrantsBox
          carryOver={carryOver}
          ticks={ticks(can.grants)}
          note={note(
            can.grants,
            "change permissions",
            `What each position, group and person can do beyond every member. They're added to any role already given for ${term.name}, so untick one that shouldn't carry over.`,
          )}
        />
        <RequirementsBox
          carryOver={carryOver}
          ticks={ticks(can.requirements && !moved)}
          note={
            moved ? (
              <>
                {moved} Change them in{" "}
                <Link
                  href={`/requirements?term=${term.id}`}
                  className="text-link underline"
                >
                  Manage requirements
                </Link>
                .
              </>
            ) : (
              note(
                can.requirements,
                "set requirements",
                "Their required amounts come with them. Adjustments for one member don't.",
              )
            )
          }
        />
        <StatusesBox carryOver={carryOver} />
      </div>
      <p className={cn("mt-4 text-fg-muted", TYPE.small)}>
        Dues, fees, budgets, tasks and credit don&apos;t carry over. What
        someone still owes stays on their account.
      </p>
      {!over && (
        <FormButtons
          submit="Save choices"
          busyLabel="Saving…"
          busy={saving}
          onCancel={() => {
            if (!unsaved) letGo();
            leaving.go(LIST);
          }}
        />
      )}
    </form>
  );
}
