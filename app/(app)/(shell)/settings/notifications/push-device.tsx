"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { currentSubscription } from "@/lib/push-device";
import { cn, saved } from "@/lib/utils";
import type { PushSetup } from "@/server/notifications/push-setup";
import { turnOffPush } from "./actions";
import { prepare, readDevice, subscribe, type DeviceState } from "./device";

// Push for the device the member is on. Only its browser knows whether it can
// get push, is subscribed or is blocked, so nothing shows until it answers.

/** Null until the browser has answered. */
function useDeviceState(endpoints: string[], stopped: string[] = []) {
  const [state, setState] = useState<DeviceState | null>(null);
  // Text, so a new array of the same devices doesn't ask the browser again.
  const known = endpoints.join("\n");
  const knownStopped = stopped.join("\n");
  useEffect(() => {
    let current = true;
    readDevice(known.split("\n"), knownStopped.split("\n")).then(
      (read) => current && setState(read),
      () => current && setState("unsupported"),
    );
    return () => {
      current = false;
    };
  }, [known, knownStopped]);
  return [state, setState] as const;
}

async function unsubscribe(): Promise<boolean> {
  const current = await currentSubscription();
  if (!current) return true;
  if (!(await saved(turnOffPush({ endpoint: current.endpoint })))) return false;
  // HQ sends it nothing from here on, whether or not the browser lets go.
  await current.unsubscribe().catch(() => {});
  return true;
}

/** The flash above the table and the line under it, for this device. */
export function PushDevice({
  appName,
  setup: { publicKey, endpoints, stopped },
  online,
  children,
}: {
  appName: string;
  setup: PushSetup;
  online: boolean;
  children: ReactNode;
}) {
  const [state, setState] = useDeviceState(endpoints, stopped);
  const [busy, setBusy] = useState(false);
  // Safari wants the browser's question and the subscription straight from the
  // press, so what subscribing needs is ready before it.
  const ready = useRef<ReturnType<typeof prepare>>(undefined);
  useEffect(() => {
    if (state !== "off" && state !== "stopped") return;
    ready.current = prepare();
    // The press tries again, and says so if that fails too.
    ready.current.catch(() => {});
  }, [state]);

  /** One change at a time; a failure says so and leaves things as they were. */
  async function run(change: () => Promise<boolean>) {
    setBusy(true);
    const done = await change().catch(() => false);
    setBusy(false);
    if (!done) toast.error("Couldn't save. Try again.");
  }

  const turnOn = async () => {
    const answer = await Notification.requestPermission();
    if (answer === "denied") setState("blocked");
    // Closing the browser's question without an answer changes nothing.
    if (answer !== "granted") return true;
    const prepared = await (ready.current ?? prepare()).catch(prepare);
    if (!(await subscribe(publicKey, prepared))) return false;
    setState("on");
    toast.success("Push is on for this device.");
    return true;
  };

  const turnOff = async () => {
    if (!(await unsubscribe())) return false;
    setState("off");
    return true;
  };

  const turnOnButton = (
    <Button
      size="small"
      busy={busy}
      disabled={!online}
      onClick={() => void run(turnOn)}
    >
      Turn on push for this device
    </Button>
  );

  return (
    <>
      {state === "off" && (
        <Flash variant="info" action={turnOnButton}>
          Push goes to devices where you turn it on.
        </Flash>
      )}
      {state === "stopped" && (
        <Flash variant="attention" action={turnOnButton}>
          Push stopped on this device.
          <span className="block">
            The app&apos;s setup for push changed. Turn it on again to keep
            getting it here.
          </span>
        </Flash>
      )}
      {state === "blocked" && (
        <Flash variant="attention">
          This browser blocks notifications from {appName}.
          <span className="block">
            Allow them in the browser&apos;s site settings to get push here.
          </span>
        </Flash>
      )}
      {state === "needs-home-screen" && (
        <Flash
          variant="info"
          action={
            <Link href="/help#home-screen" className="text-link">
              How to add {appName}
            </Link>
          }
        >
          To get push on an iPhone or iPad, add {appName} to your Home Screen
          and open it from there.
        </Flash>
      )}
      {children}
      {state === "on" && (
        <p className={cn("-mt-2 text-fg-muted", TYPE.small)}>
          Push is on for this device.{" "}
          <button
            type="button"
            className="text-link disabled:opacity-50"
            disabled={busy || !online}
            onClick={() => void run(turnOff)}
          >
            Turn it off
          </button>
        </p>
      )}
    </>
  );
}

/** The line under Notifications in the list of settings. */
export function PushSummary({ endpoints }: { endpoints: string[] }) {
  const [state] = useDeviceState(endpoints);
  return `Push is ${state === "on" ? "on" : "off"} for this device`;
}
