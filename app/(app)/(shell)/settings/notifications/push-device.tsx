"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { currentSubscription } from "@/lib/push-device";
import { cn, saved, within15s } from "@/lib/utils";
import type { PushSetup } from "@/server/notifications/push-setup";
import { turnOffPush, turnOnPush } from "./actions";

// Push for the device the member is on. Only its browser knows whether it can
// get push, is subscribed or is blocked, so nothing shows until it answers.

type DeviceState =
  | "unsupported" // No push in this browser: nothing to offer.
  | "needs-home-screen"
  | "blocked"
  | "off"
  | "stopped" // Turned on with another push key than HQ's now.
  | "on";

/** Safari on an iPhone or iPad gives push only to apps on the Home Screen. */
function needsHomeScreen(): boolean {
  const apple =
    /iPhone|iPad|iPod/.test(navigator.userAgent) ||
    // An iPad says it's a Mac, but no Mac has a touch screen.
    (navigator.userAgent.includes("Macintosh") && navigator.maxTouchPoints > 1);
  return apple && !matchMedia("(display-mode: standalone)").matches;
}

async function readDevice(
  endpoints: string[],
  stopped: string[],
): Promise<DeviceState> {
  if (needsHomeScreen()) return "needs-home-screen";
  if (
    !("serviceWorker" in navigator) ||
    !("PushManager" in window) ||
    !("Notification" in window)
  ) {
    return "unsupported";
  }
  if (Notification.permission === "denied") return "blocked";
  const current = await currentSubscription();
  if (current && endpoints.includes(current.endpoint)) return "on";
  if (current && stopped.includes(current.endpoint)) return "stopped";
  // One that isn't theirs is from someone else who used this device.
  return "off";
}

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

/** What subscribing needs, which takes a moment to get. */
async function prepare() {
  const { pushManager } = await within15s(navigator.serviceWorker.ready);
  return { pushManager, before: await pushManager.getSubscription() };
}

async function subscribe(
  publicKey: string,
  { pushManager, before }: Awaited<ReturnType<typeof prepare>>,
): Promise<boolean> {
  // One left by another member, or made with an older key, can't be reused.
  await before?.unsubscribe();
  const made = await pushManager.subscribe({
    userVisibleOnly: true,
    applicationServerKey: publicKey,
  });
  const { endpoint, keys } = made.toJSON();
  const replaces = before?.endpoint;
  if (await saved(turnOnPush({ endpoint, keys, publicKey, replaces }))) {
    return true;
  }
  await made.unsubscribe();
  return false;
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
  setup: { publicKey, endpoints, stopped },
  online,
  children,
}: {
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
            HQ&apos;s setup for push changed. Turn it on again to keep getting
            it here.
          </span>
        </Flash>
      )}
      {state === "blocked" && (
        <Flash variant="attention">
          This browser blocks notifications from HQ.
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
              How to add HQ
            </Link>
          }
        >
          To get push on an iPhone or iPad, add HQ to your Home Screen and open
          it from there.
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
