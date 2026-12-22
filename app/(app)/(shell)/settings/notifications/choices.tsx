"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { useOnline } from "@/components/use-online";
import { cn, saved } from "@/lib/utils";
import {
  CHANNELS,
  SETTING_GROUPS,
  SETTING_KINDS,
  settingFor,
  type Channel,
  type Choices,
  type SettingKind,
} from "@/server/notifications/kinds";
import type { PushSetup } from "@/server/notifications/push-setup";
import { chooseNotification } from "./actions";
import { PushDevice } from "./push-device";

// Settings › You › Notifications: one table of every kind, with a push and an
// email checkbox each that save as they change. There is no in-app column,
// since every notification always shows in HQ.

const CHANNEL_LABELS: Record<Channel, string> = {
  push: "Push",
  email: "Email",
};

const SAVED_TOAST = "notification-choice";

const HEADER =
  "sticky top-14 z-10 border-b border-border-default bg-canvas-subtle py-2 font-semibold text-fg-muted lg:top-0 [@media(max-height:499px)]:top-0";
const CHANNEL_COLUMN = "w-13 text-center lg:w-18";

export function NotificationChoices({
  choices: stored,
  kinds,
  opened,
  push,
}: {
  choices: Choices;
  /** The rows this member sees. */
  kinds: SettingKind[];
  /** A notification's kind, when its row menu sent them here. */
  opened?: string;
  /** Null leaves out turning on push for this device. */
  push: PushSetup | null;
}) {
  const [choices, setChoices] = useState(stored);
  const online = useOnline();
  // A toast that changes its length restarts its time, so changes in a row
  // keep the one "Saved." up.
  const saves = useRef(0);
  const openedRow = opened ? settingFor(opened)?.id : undefined;

  useEffect(() => {
    if (!openedRow) return;
    document
      .getElementById(`notification-${openedRow}`)
      ?.scrollIntoView({ block: "center" });
  }, [openedRow]);

  const set = (kind: SettingKind, channel: Channel, on: boolean) =>
    setChoices((all) => ({
      ...all,
      [kind]: { ...all[kind], [channel]: on },
    }));

  async function change(kind: SettingKind, channel: Channel, on: boolean) {
    set(kind, channel, on);
    if (await saved(chooseNotification({ kind, channel, on }))) {
      toast.success("Saved.", {
        id: SAVED_TOAST,
        duration: 4000 + (saves.current++ % 2),
      });
    } else {
      set(kind, channel, !on);
      toast.error("Couldn't save. Try again.");
    }
  }

  // Clipped rather than hidden, so the header row can still stick.
  const table = (
    <div className="overflow-clip rounded-md border border-border-default bg-canvas max-[359px]:overflow-x-auto">
      <table className="w-full min-w-[326px] border-separate border-spacing-0 text-left">
        <thead className={TYPE.small}>
          <tr>
            <th scope="col" className={HEADER}>
              <span className="sr-only">Notification</span>
            </th>
            {CHANNELS.map((channel) => (
              <th
                key={channel}
                scope="col"
                className={cn(HEADER, CHANNEL_COLUMN)}
              >
                {CHANNEL_LABELS[channel]}
              </th>
            ))}
          </tr>
        </thead>
        {SETTING_GROUPS.map((group) => {
          const rows = SETTING_KINDS.filter(
            (k) => k.group === group.id && kinds.includes(k.id),
          );
          if (!rows.length) return null;
          return (
            <tbody key={group.id}>
              <tr>
                <th
                  scope="rowgroup"
                  colSpan={3}
                  className={cn(
                    "border-b border-border-muted bg-canvas-subtle px-4 py-1.5 font-semibold text-fg-muted",
                    TYPE.small,
                  )}
                >
                  {group.label}
                </th>
              </tr>
              {rows.map((row) => (
                <tr
                  key={row.id}
                  id={`notification-${row.id}`}
                  className="*:border-b *:border-border-muted [tbody:last-child>&:last-child>*]:border-b-0"
                >
                  <th
                    scope="row"
                    className="bg-canvas px-4 py-3 font-normal max-[359px]:sticky max-[359px]:left-0"
                  >
                    {row.label}
                    {row.detail && (
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {row.detail}
                      </span>
                    )}
                  </th>
                  {CHANNELS.map((channel) => (
                    <td key={channel} className={CHANNEL_COLUMN}>
                      {/* Reached from below, it stops clear of the header row. */}
                      <span className="flex justify-center *:scroll-mt-10">
                        {channel === "push" && "emailOnly" in row ? (
                          <span
                            aria-label="Not available"
                            className="text-fg-muted"
                          >
                            –
                          </span>
                        ) : (
                          <Checkbox
                            label={`${row.label}, ${CHANNEL_LABELS[channel]}`}
                            checked={choices[row.id][channel]}
                            disabled={!online}
                            onCheckedChange={(on) =>
                              void change(row.id, channel, on)
                            }
                          />
                        )}
                      </span>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          );
        })}
      </table>
    </div>
  );

  return (
    <div className="flex flex-col gap-4">
      {!online && (
        <Flash variant="attention">
          You&apos;re offline. Changes won&apos;t save until you reconnect.
        </Flash>
      )}
      <p className={cn("text-fg-muted", TYPE.small)}>
        Everything shows in HQ. Choose where else it reaches you.
      </p>
      {push ? (
        <PushDevice setup={push} online={online}>
          {table}
        </PushDevice>
      ) : (
        table
      )}
    </div>
  );
}
