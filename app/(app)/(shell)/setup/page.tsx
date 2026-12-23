import Link from "next/link";
import { ChecklistProgress, ChecklistRow } from "@/components/checklist-row";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { formatChapterTime } from "@/server/chapter-time";
import { getDb } from "@/server/db";
import { requireFeature } from "@/server/features/page";
import { hiddenPermissions } from "@/server/permissions/offered";
import { getRequestAccess } from "@/server/request";
import { leaders, setupProgress, startingGrants } from "@/server/setup";
import { Page } from "../../_shell/page-frame";
import { actionBar, Box, plural } from "../groups/parts";
import { NoPermission } from "../settings/frame";
import { FinishSetup, StartingGrants } from "./finish";
import {
  FINISH_HINT,
  gapLines,
  requiredSteps,
  startsLine,
  stepWords,
} from "./steps";

// The setup checklist: what a new chapter sets up, each step ticked once HQ
// sees it done, then Finish setup, which gives the starting permissions once.
export const instant = false;

export default async function SetupPage() {
  await requireFeature("chapter-setup");
  const access = await getRequestAccess();
  if (!access?.isAdmin) {
    return (
      <Page title="Setup checklist" width="list">
        <NoPermission />
      </Page>
    );
  }
  const db = getDb();
  const [{ steps, finished, startsLater, gaps }, chosen, settings, hidden] =
    await Promise.all([
      setupProgress(db),
      leaders(db),
      getChapterSettings(db),
      hiddenPermissions(db),
    ]);
  const name = appName(settings);
  const { total, done, next } = requiredSteps(steps);
  const left = total - done;
  const grants = startingGrants(chosen, hidden);
  const starts = startsLater && startsLine("These", startsLater);

  return (
    <Page
      title={`Set up ${name}`}
      width="list"
      sub={`Get ${name} ready before you invite members. You can come back to any step.`}
    >
      {finished && (
        <Flash variant="success" className="mb-4">
          <strong className="block font-semibold">Setup is finished.</strong>
          {/* The words for an unknown finisher are a placeholder, not yet worded by the designer. */}
          {finished.by ? `${finished.by} finished it on` : "It was finished on"}{" "}
          {formatChapterTime(finished.at, settings.timeZone, "EEE, MMM d")}.
          Starting permissions were given then.
          {startsLater && ` ${startsLine("They", startsLater)}`}
        </Flash>
      )}
      {gaps.map((gap) => (
        <Flash key={gap.id} variant="attention" className="mb-4">
          <span className="block">{gapLines(gap).join(" ")}</span>
          {gap.nobody.length > 0 && (
            <>
              Name someone in{" "}
              <Link
                href={`/groups/assign?term=${gap.id}`}
                className="text-link underline"
              >
                Assign positions
              </Link>
              .{" "}
            </>
          )}
          {gap.missing.length > 0 && (
            <>
              Give them roles in{" "}
              <Link
                href={`/permissions?tab=grants&term=${gap.id}`}
                className="text-link underline"
              >
                Permissions, under Grants
              </Link>
              .
            </>
          )}
        </Flash>
      ))}
      <div className="grid grid-cols-1 items-start gap-4 pb-24 lg:grid-cols-[minmax(0,1fr)_var(--side-column)] lg:gap-x-6 lg:pb-0 tablet-side:grid-cols-[minmax(0,1fr)_256px] tablet-side:gap-x-6">
        <div className="min-w-0">
          <p className={cn("mb-2 text-fg-muted", TYPE.small)}>
            <strong className="font-semibold text-fg-default">
              {done} of {total}
            </strong>{" "}
            required steps done
          </p>
          <div className="mb-4">
            <ChecklistProgress
              done={done}
              total={total}
              label="Required steps done"
            />
          </div>
          <Box title="Steps" aside={finished ? "All done" : undefined}>
            {steps.map((s) => {
              const words = stepWords(s);
              return (
                <ChecklistRow
                  key={s.key}
                  title={words.title}
                  done={s.done}
                  optional={s.optional}
                  description={s.summary ?? words.description}
                  note={s.note}
                  href={words.href}
                  button={
                    !finished && s.key === next?.key ? words.button : undefined
                  }
                  locked={
                    s.locked ? "Add groups and positions first." : undefined
                  }
                />
              );
            })}
          </Box>
          {finished ? (
            <p className={cn("mt-4 text-fg-muted", TYPE.small)}>
              Changing a step later doesn&apos;t change anyone&apos;s
              permissions, but the Treasurer and President decide who sees every
              budget. Change permissions in{" "}
              <Link href="/permissions" className="text-link underline">
                Permissions
              </Link>
              .
            </p>
          ) : (
            <section className="mt-6 md:hidden">
              <h2 className={TYPE.sectionTitle}>Finish setup</h2>
              <p className={cn("mt-1 text-fg-muted", TYPE.small)}>
                {FINISH_HINT}
                {left === 0 && " Roles and invitations can wait until after."}
                {starts && ` ${starts}`}
              </p>
            </section>
          )}
        </div>
        {!finished && (
          <aside className="flex flex-col gap-3">
            <div className="max-md:hidden">
              <Box title="Finishing gives">
                <StartingGrants grants={grants} />
              </Box>
              {starts && (
                <p className={cn("mt-2 text-fg-muted", TYPE.small)}>{starts}</p>
              )}
              {left === 0 && (
                <p className={cn("mt-2 text-fg-muted", TYPE.small)}>
                  Roles and invitations can wait until after.
                </p>
              )}
            </div>
            {/* The one Finish setup button: the sticky action bar on phones and tablets. */}
            <div
              data-bottom-bar
              className={cn(
                actionBar,
                "max-lg:gap-3 lg:flex lg:flex-col lg:gap-2",
              )}
            >
              {left > 0 && (
                <span
                  className={cn(
                    "text-fg-muted max-md:order-last lg:hidden",
                    TYPE.small,
                  )}
                >
                  {plural(left, "required step")} left
                </span>
              )}
              <FinishSetup ready={left === 0} grants={grants} starts={starts} />
              <p className={cn("text-fg-muted max-lg:hidden", TYPE.small)}>
                {left > 0 &&
                  `Finish the ${plural(left, "required step")} left first. `}
                You can change these permissions later in Permissions.
              </p>
            </div>
          </aside>
        )}
      </div>
    </Page>
  );
}
