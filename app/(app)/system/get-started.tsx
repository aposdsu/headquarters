import {
  ChevronRight,
  CircleCheck,
  Image as ImageIcon,
  KeyRound,
  Shield,
  ToggleRight,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { TYPE } from "@/components/ui/type";
import { timeSentence, timeZoneSummary } from "@/lib/time-zones";
import { cn } from "@/lib/utils";
import type { Database } from "@/server/db";
import { readGetStarted } from "@/server/get-started";
import { Box } from "../(shell)/groups/parts";

type Step = {
  done: boolean;
  name: string;
  line: string;
  href: string;
  Icon: LucideIcon;
};

/**
 * "Get started", for a new copy of the app: the four things to do first, in
 * order, each opening the page that does it. It goes once all four are done.
 */
export async function GetStarted({ db }: { db: Database }) {
  const s = await readGetStarted(db);
  const steps: Step[] = [
    {
      done: s.nameAndLogo,
      name: "Give the app its name and logo",
      line: "Members see it in the menu, on the sign-in page and in emails.",
      href: "/system/settings/name-and-logo",
      Icon: ImageIcon,
    },
    {
      done: s.features,
      name: "Turn features on",
      line: s.features
        ? `${s.switchesOn} of ${s.switches} are on.`
        : `All ${s.switches} are off in a new copy, so members see nothing yet. Start with Invitations and Roles and grants, so the first admin can join.`,
      href: "/system/feature-switches",
      Icon: ToggleRight,
    },
    // An invitation sent before these are on would reach someone who can't
    // accept it, so until then the step points at the switches.
    s.admitsAdmins
      ? {
          done: s.firstAdmin,
          name: "Invite the first admin",
          line: "An admin sets up the chapter: its terms, members and permissions.",
          href: "/system/admins",
          Icon: Shield,
        }
      : {
          done: s.firstAdmin,
          name: "Invite the first admin",
          line: "Turn on Invitations and Roles and grants first. Until then, an invitation can't be accepted.",
          href: "/system/feature-switches",
          Icon: Shield,
        },
    {
      done: s.secondSystemAdmin,
      name: "Add a second system admin",
      line: "So someone else can sign in if you can't.",
      href: "/system/system-admins",
      Icon: KeyRound,
    },
  ];
  const done = steps.filter((step) => step.done).length;
  if (done === steps.length) return null;
  return (
    <Box title="Get started" aside={`${done} of ${steps.length} done`}>
      {steps.map(({ done, name, line, href, Icon }, i) => (
        <li key={name} className="border-t border-border-muted first:border-0">
          <Link
            href={href}
            className="flex items-start gap-3 px-4 py-3 focus-inside hover:bg-control-hover"
          >
            {/* Level with the name's line. */}
            <span className="flex h-5 shrink-0 items-center text-fg-muted md:h-5.5 lg:h-5">
              {done ? (
                <CircleCheck
                  aria-label="Done"
                  className="size-4 text-success-fg"
                />
              ) : (
                <Icon aria-hidden className="size-4" />
              )}
            </span>
            <span className="min-w-0 flex-1">
              <span
                className={cn("block", TYPE.itemTitle, done && "text-fg-muted")}
              >
                {`${i + 1}. ${name}`}
              </span>
              <span className={cn("block text-fg-muted", TYPE.small)}>
                {line}
              </span>
            </span>
            <ChevronRight
              aria-hidden
              className="size-4 shrink-0 self-center text-fg-muted"
            />
          </Link>
        </li>
      ))}
      {/* Placeholder copy: the design doesn't word this line yet. */}
      <li
        className={cn(
          "border-t border-border-muted px-4 py-3 text-fg-muted",
          TYPE.small,
        )}
      >
        {`Times are in ${timeSentence(timeZoneSummary(s.timeZone))} An admin can change it in Settings › General.`}
      </li>
    </Box>
  );
}
