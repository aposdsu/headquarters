import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createModel } from "@/app/(app)/(shell)/messages/model";
import type {
  Command,
  Connection,
  MessagesEvent,
} from "@/lib/messages/contract";

// A list the service refused as too fast, and when the tab asks for it again.

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

const SECOND = 1_000;
const DAY = 24 * 60 * 60 * SECOND;

/** A connection that records what it's sent and refuses every list, as the service does until its limit ends. */
function quiet(until: (now: number) => number) {
  const sent: Command[] = [];
  const listeners = new Set<(event: MessagesEvent) => void>();
  const connection: Connection = {
    onEvent: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    onState: () => () => {},
    address: "",
    state: { is: "open" },
    send(command) {
      sent.push(command);
      if (command.type === "list") {
        const { requestId } = command;
        setTimeout(() => {
          for (const listener of listeners)
            listener({
              type: "refused",
              requestId,
              why: "too-fast",
              until: until(Date.now()),
            });
        }, 10);
      }
      return "sent";
    },
    retry: () => {},
    close: () => {},
  };
  const lists = () => sent.filter((command) => command.type === "list");
  return {
    connection,
    lists,
  };
}

function refusedWith(until: (now: number) => number) {
  const fixed = Date.now();
  const service = quiet(() => until(fixed));
  const model = createModel();
  model.start(service.connection, "maya");
  expect(service.lists()).toHaveLength(1);
  return service;
}

it("asks for a refused list again after about a minute when the limit's end is already past", async () => {
  const service = refusedWith((now) => now - 5 * SECOND);

  await vi.advanceTimersByTimeAsync(59 * SECOND);
  expect(service.lists().length - 1).toBeLessThanOrEqual(1);

  await vi.advanceTimersByTimeAsync(2 * SECOND);
  expect(service.lists().length - 1).toBeGreaterThanOrEqual(1);
});

it("asks for a refused list again only after the limit ends when that is a day ahead", async () => {
  const service = refusedWith((now) => now + DAY);

  await vi.advanceTimersByTimeAsync(DAY - 60 * SECOND);
  expect(service.lists()).toHaveLength(1);

  await vi.advanceTimersByTimeAsync(62 * SECOND);
  expect(service.lists()).toHaveLength(2);
});
