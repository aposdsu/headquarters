import { ChevronRight, Circle } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { ChecklistProgress } from "@/components/checklist-row";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { appName, getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { getRequestAccess } from "@/server/request";
import { setupFinished, setupProgress } from "@/server/setup";
import { Box } from "../groups/parts";
import { FINISH_HINT, requiredSteps, STEPS } from "./steps";

/** The first box on an admin's home page until setup is finished; nothing for anyone else. */
export async function SetupBox() {
  const access = await getRequestAccess();
  if (!access?.isAdmin) return null;
  const db = getDb();
  if (!(await isOn(db, "chapter-setup", access))) return null;
  if (await setupFinished(db)) return null;
  const [{ steps }, settings] = await Promise.all([
    setupProgress(db),
    getChapterSettings(db),
  ]);
  const { total, done, next } = requiredSteps(steps);

  return (
    <div className="mb-4">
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
              Next: {next ? STEPS[next.key].title : "Finish setup"}
            </span>
            <span className={cn("block text-fg-muted", TYPE.small)}>
              {next ? STEPS[next.key].description : FINISH_HINT}
            </span>
          </span>
        </LinkRow>
        <LinkRow href="/setup">
          <span className="flex-1">See all steps</span>
        </LinkRow>
      </Box>
    </div>
  );
}

function LinkRow({ href, children }: { href: string; children: ReactNode }) {
  return (
    <li className="border-t border-border-muted">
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
