import { ChevronRight, Circle, CircleAlert } from "lucide-react";
import Link from "next/link";
import { cookies } from "next/headers";
import { Suspense, type ReactNode } from "react";
import { ChecklistProgress } from "@/components/checklist-row";
import { SkeletonRows } from "@/components/ui/skeleton";
import { TYPE } from "@/components/ui/type";
import { monthDay } from "@/lib/term-changes";
import { cn } from "@/lib/utils";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { getDb, type Database } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getRequestAccess } from "@/server/request";
import { can, type Access } from "@/server/permissions/check";
import { setupFinished, setupProgress, termsToReady } from "@/server/setup";
import { Box } from "../groups/parts";
import { HEIGHT_COOKIE, keptHeight } from "./kept-height";
import { KeepPlace } from "./keep-place";
import { FINISH_HINT, readyRows, requiredSteps, stepWords } from "./steps";

/**
 * First on an admin's home page until setup is finished. After that, in its
 * place, what would stop a term's officers from working. It loads by itself,
 * so the blocks never wait for it. Most days it has nothing to say, so while
 * it loads it takes the height it had last time in this browser, often none:
 * nothing moves unless there's something new to show.
 */
export async function SetupBox() {
  const access = await getRequestAccess();
  // Most members can't fix anything here, and cost no read. Admins can.
  if (
    !access ||
    !(
      can(access, "change-permissions") ||
      can(access, "manage-groups-and-positions")
    )
  ) {
    return null;
  }
  const height = keptHeight((await cookies()).get(HEIGHT_COOKIE)?.value);
  return (
    <Suspense
      fallback={
        height > 0 && (
          <div
            data-testid="home-setup"
            aria-busy
            style={{ height }}
            className="overflow-hidden rounded-md border border-border-default bg-canvas"
          >
            <SkeletonRows />
          </div>
        )
      }
    >
      <KeepPlace>
        <SetupOrTerms access={access} />
      </KeepPlace>
    </Suspense>
  );
}

async function SetupOrTerms({ access }: { access: Access }) {
  const db = getDb();
  if (!(await isOn(db, "chapter-setup", access))) return null;
  if (await setupFinished(db)) return <GetTermsReady db={db} access={access} />;
  if (!access.isAdmin) return null;
  const [{ steps }, settings] = await Promise.all([
    setupProgress(db),
    getChapterSettings(db),
  ]);
  const { total, done, next } = requiredSteps(steps);

  return (
    <Box
      title={`Set up ${appName(settings)}`}
      aside={`${done} of ${total} done`}
    >
      <li className="px-4 py-3">
        <ChecklistProgress
          done={done}
          total={total}
          label="Required steps done"
        />
      </li>
      <LinkRow href="/setup">
        <Circle aria-hidden className="size-5 shrink-0 text-fg-muted" />
        <span className="min-w-0 flex-1">
          <span className={cn("block", TYPE.itemTitle)}>
            Next: {next ? stepWords(next).title : "Finish setup"}
          </span>
          <span className={cn("block text-fg-muted", TYPE.small)}>
            {next ? stepWords(next).description : FINISH_HINT}
          </span>
        </span>
      </LinkRow>
      <LinkRow href="/setup">
        <span className="flex-1">See all steps</span>
      </LinkRow>
    </Box>
  );
}

/**
 * "Get Spring 2027 ready", a box for each term, for people who can fix
 * something in it.
 */
async function GetTermsReady({ db, access }: { db: Database; access: Access }) {
  const may = {
    roles:
      can(access, "change-permissions") &&
      (await isOn(db, "roles-and-grants", access)),
    positions:
      can(access, "manage-groups-and-positions") &&
      (await isOn(db, "groups-and-positions", access)),
  };
  if (!may.roles && !may.positions) return null;
  return (await termsToReady(db)).map((term) => {
    const rows = readyRows(term, may);
    if (!rows.length) return null;
    return (
      <Box
        key={term.id}
        title={`Get ${term.name} ready`}
        aside={`${term.started ? "Started" : "Starts"} ${monthDay(term.startsOn)}`}
      >
        {rows.map((row) => (
          <LinkRow key={row.title} href={row.href}>
            <CircleAlert
              aria-hidden
              className="size-5 shrink-0 text-attention-fg"
            />
            <span className="min-w-0 flex-1">
              <span className={cn("block", TYPE.itemTitle)}>{row.title}</span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {row.detail}
              </span>
            </span>
          </LinkRow>
        ))}
      </Box>
    );
  });
}

function LinkRow({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li className="border-t border-border-muted first:border-0">
      <Link
        href={href}
        prefetch={false}
        className="flex min-h-11 items-center gap-3 py-3 pr-3 pl-4 hover:bg-control-hover"
      >
        {children}
        <ChevronRight aria-hidden className="size-4 shrink-0 text-fg-muted" />
      </Link>
    </li>
  );
}
