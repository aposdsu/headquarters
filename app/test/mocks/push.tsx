import { Button } from "@/components/ui/button";
import type { Mocks } from "@/server/mocks/index";
import { Act } from "./act";
import { changeDevice, turnPushOn } from "./actions";

// The made-up devices push is on for, what their owners do to them, and the
// pushes HQ sent, as the device shows them.

const DEVICE = {
  on: "on",
  off: "off, so pushes wait",
  gone: "push removed there",
} as const;

const CHANGES = {
  on: "Turn it on",
  off: "Turn it off",
  gone: "Remove push there",
} as const;

const PUSH = {
  shown: "shown",
  waiting: "waiting for the device",
  replaced: "replaced by a newer one before the device got it",
  "ran-out": "never shown: its time ran out",
} as const;

export async function Push({
  mock,
  at,
}: {
  mock: Mocks["push"];
  at: (time: Date) => string;
}) {
  const [devices, pushes] = await Promise.all([mock.devices(), mock.pushes()]);
  const nameOf = (endpoint: string) => endpoint.slice(-6);
  return (
    <>
      <form action={turnPushOn} className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1">
          Member&apos;s email
          <input
            name="email"
            type="email"
            defaultValue="riley.nguyen@example.test"
            className="h-9 rounded-md border border-border-default px-2"
          />
        </label>
        <label className="flex flex-col gap-1">
          Browser maker
          <select
            name="maker"
            className="h-9 rounded-md border border-border-default px-2"
          >
            {mock.makers.map((maker) => (
              <option key={maker}>{maker}</option>
            ))}
          </select>
        </label>
        <Button type="submit">Turn push on for them</Button>
      </form>
      <h3 className="font-semibold">Devices</h3>
      <p>
        A real browser that turns push on here gets none: HQ is told that its
        subscription ended.
      </p>
      {devices.length === 0 && <p>None yet.</p>}
      <ul aria-label="Devices" className="flex flex-col gap-2">
        {devices.map((device) => (
          <li
            key={device.endpoint}
            className="flex flex-wrap items-center gap-3"
          >
            <span>
              {device.maker} {nameOf(device.endpoint)}: {DEVICE[device.state]}.{" "}
              Signed tokens in the last hour: {device.tokens}
            </span>
            {(["on", "off", "gone"] as const)
              .filter((state) => state !== device.state)
              .map((state) => (
                <Act
                  key={state}
                  action={changeDevice}
                  fields={{ endpoint: device.endpoint, state }}
                  aria-label={`${CHANGES[state]}: ${device.maker} ${nameOf(device.endpoint)}`}
                >
                  {CHANGES[state]}
                </Act>
              ))}
          </li>
        ))}
      </ul>
      <h3 className="font-semibold">Pushes HQ sent</h3>
      {pushes.length === 0 && <p>None yet.</p>}
      <ul aria-label="Pushes HQ sent" className="flex flex-col gap-2">
        {pushes.map((push) => (
          <li key={push.id}>
            <strong>{push.title}</strong>: {push.text}{" "}
            {push.address && (
              <a href={push.address} className="underline">
                {push.address}
              </a>
            )}{" "}
            <span className="text-fg-muted">
              {push.maker} {nameOf(push.endpoint)}, {PUSH[push.state]},{" "}
              {at(push.at)} UTC, {push.urgency} urgency, kept {push.ttl} seconds
              {push.topic && `, topic ${push.topic}`}
            </span>
          </li>
        ))}
      </ul>
    </>
  );
}
