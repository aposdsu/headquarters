import {
  callNamed,
  callPath,
  readAnswer,
  status,
  type CallAnswer,
  type CallBody,
  type CallName,
} from "../../lib/messages/contract.ts";
import { signCall, type Secrets } from "../../lib/messages/sign.ts";
import { now } from "../clock.ts";
import { Waiting } from "../jobs/outbox.ts";
import { messagesAddress } from "./address.ts";

// The messages service: a program of its own that holds the messages and every
// open connection. HQ tells it who's in each chat and what each member may do,
// in signed calls. Neither side ever logs what's in them.

export type MessagesService = { address: string; secrets: Secrets };

/**
 * Where the service is and the secret shared with it, or null where this copy
 * of HQ has none. HQ then tells it nothing and gives nobody a token.
 */
export function messagesService(
  env: Record<string, string | undefined> = process.env,
): MessagesService | null {
  const { MESSAGES_SECRET, MESSAGES_SECRET_NEXT } = env;
  const address = messagesAddress(env);
  if (!address || !MESSAGES_SECRET) return null;
  return {
    address,
    secrets: {
      current: MESSAGES_SECRET,
      next: MESSAGES_SECRET_NEXT || undefined,
    },
  };
}

const TIMEOUT_MS = 10_000;

/** The service didn't answer, or not as the contract says. */
export class ServiceUnavailable extends Error {}

/**
 * The service has reached its limit for the day. Work for it waits until then
 * without counting as failed, or it would be left until the next morning.
 */
export class MessagesPaused extends Waiting {
  readonly until: Date;

  constructor(until: Date) {
    super(`The messages service is paused until ${until.toISOString()}.`);
    this.until = until;
  }
}

/** Until when a refused call says messages are paused, or null. */
async function pausedUntil(response: Response): Promise<number | null> {
  if (response.status !== 503) return null;
  const said = status.safeParse(await response.json().catch(() => null));
  return said.success ? said.data.pausedUntil : null;
}

/**
 * One signed call. Throws `ServiceUnavailable` when it isn't answered as the
 * contract says, and `MessagesPaused` while the service is paused.
 */
export async function callMessages<N extends CallName>(
  service: MessagesService,
  name: N,
  {
    about,
    body,
    timeoutMs = TIMEOUT_MS,
  }: { about?: string; body: CallBody<N>; timeoutMs?: number },
): Promise<CallAnswer<N>> {
  const { method, key } = callNamed(name);
  const path = callPath(name, about);
  const text = body === null ? undefined : JSON.stringify(body);
  const response = await fetch(`${service.address}${path}`, {
    method,
    body: text,
    redirect: "error",
    signal: AbortSignal.timeout(timeoutMs),
    headers: {
      ...(await signCall(
        service.secrets,
        { method, path, body: text },
        now().getTime(),
        key,
      )),
      "Content-Type": "application/json",
      // Cloudflare refuses the names some libraries send by default.
      "User-Agent": "app-hq",
    },
  }).catch((cause: unknown) => {
    throw new ServiceUnavailable(
      `The messages service didn't answer "${name}".`,
      { cause },
    );
  });
  if (!response.ok) {
    const until = await pausedUntil(response);
    if (until !== null) throw new MessagesPaused(new Date(until));
    throw new ServiceUnavailable(
      `The messages service answered "${name}" with ${response.status}.`,
    );
  }
  const answer = readAnswer(name, await response.text());
  if (!answer.ok) {
    throw new ServiceUnavailable(
      `The messages service's answer to "${name}" doesn't fit: ${answer.reason}`,
    );
  }
  return answer.value;
}
