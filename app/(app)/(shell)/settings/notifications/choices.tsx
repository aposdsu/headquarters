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
// email checkbox each that save as they change. Where the columns leave the
// words too little room, the checkboxes go under them instead. There is no in-app column,
// since every notification always shows in HQ.

const CHANNEL_LABELS: Record<Channel, string> = {
  push: "Push",
  email: "Email",
};

const SAVED_TOAST = "notification-choice";

const HEADER =
  "sticky top-(--app-bar) z-10 border-b border-border-default bg-canvas-subtle py-2 font-semibold text-fg-muted";
const CHANNEL_COLUMN = "w-13 text-center lg:w-18";

export function NotificationChoices({
  appName,
  choices: stored,
  kinds,
  opened,
  push,
}: {
  appName: string;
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
    <div className="@container overflow-clip rounded-md border border-border-default bg-canvas">
      <table className="w-full border-separate border-spacing-0 text-left @max-[20.375rem]:block">
        <thead className={cn("@max-[20.375rem]:hidden", TYPE.small)}>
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
            <tbody key={group.id} className="@max-[20.375rem]:block">
              <tr className="@max-[20.375rem]:block">
                <th
                  scope="rowgroup"
                  colSpan={3}
                  className={cn(
                    "border-b border-border-muted bg-canvas-subtle px-4 py-1.5 font-semibold text-fg-muted @max-[20.375rem]:block",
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
                  className="*:border-b *:border-border-muted @max-[20.375rem]:flex @max-[20.375rem]:flex-wrap @max-[20.375rem]:gap-x-[16px] @max-[20.375rem]:gap-y-2 @max-[20.375rem]:border-b @max-[20.375rem]:border-border-muted @max-[20.375rem]:px-4 @max-[20.375rem]:py-3 @max-[20.375rem]:*:border-b-0 [tbody:last-child>&:last-child]:border-b-0 [tbody:last-child>&:last-child>*]:border-b-0"
                >
                  <th
                    scope="row"
                    className="bg-canvas px-4 py-3 font-normal @max-[20.375rem]:w-full @max-[20.375rem]:p-0"
                  >
                    {row.label}
                    {row.detail && (
                      <span className={cn("block text-fg-muted", TYPE.small)}>
                        {row.detail}
                      </span>
                    )}
                  </th>
                  {CHANNELS.map((channel) => (
                    <td
                      key={channel}
                      className={cn(
                        CHANNEL_COLUMN,
                        "@max-[20.375rem]:w-auto",
                        // Above Email's tap area, which reaches over it.
                        channel === "push" &&
                          "@max-[20.375rem]:relative @max-[20.375rem]:z-1",
                      )}
                    >
                      {/* Reached from below, it stops clear of the header row. */}
                      <label className="flex items-center justify-center gap-[8px] *:scroll-mt-10">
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
                        <span
                          aria-hidden
                          className="hidden @max-[20.375rem]:inline"
                        >
                          {CHANNEL_LABELS[channel]}
                        </span>
                      </label>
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
        All notifications appear in the app. Choose where else to get them.
      </p>
      {push ? (
        <PushDevice appName={appName} setup={push} online={online}>
          {table}
        </PushDevice>
      ) : (
        table
      )}
    </div>
  );
}
