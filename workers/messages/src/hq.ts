import {
  callNamed,
  callPath,
  readAnswer,
  type CallAnswer,
  type CallBody,
  type CallName,
} from "../../../lib/messages/contract.ts";
import { signCall, type Secrets } from "../../../lib/messages/sign.ts";

/** HQ may be sending to hundreds of devices before it answers. */
const TIMEOUT_MS = 30_000;

/**
 * HQ's address and the app's name, or null where nothing is to be pushed. The
 * bypass is only a preview's: the live app never sends one.
 */
export function appOf(
  sql: SqlStorage,
): { url: string; name: string; bypass: string | null } | null {
  const [app] = sql.exec<{
    app_url: string | null;
    app_name: string | null;
    app_bypass: string | null;
  }>("SELECT app_url, app_name, app_bypass FROM settings");
  return app?.app_url
    ? { url: app.app_url, name: app.app_name ?? "", bypass: app.app_bypass }
    : null;
}

/** One signed call to HQ. Throws unless it's answered as the contract says. */
export async function askHq<N extends CallName>(
  sql: SqlStorage,
  secrets: Secrets,
  name: N,
  body: CallBody<N>,
): Promise<CallAnswer<N>> {
  const app = appOf(sql);
  if (!app) throw new Error("The app hasn't said where it is");
  const { method, key } = callNamed(name);
  const path = callPath(name);
  const text = JSON.stringify(body);
  // Not `AbortSignal.timeout`: its timer runs on after an answer, and the object
  // can't sleep while one does.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(`${app.url}${path}`, {
      method,
      body: text,
      redirect: "manual",
      signal: stop.signal,
      headers: {
        ...(await signCall(
          secrets,
          { method, path, body: text },
          Date.now(),
          key,
        )),
        "Content-Type": "application/json",
        ...(app.bypass && { "x-vercel-protection-bypass": app.bypass }),
      },
    });
    const answer = response.ok ? readAnswer(name, await response.text()) : null;
    if (!answer?.ok) throw new Error("The app didn't answer the call");
    return answer.value;
  } finally {
    clearTimeout(timer);
  }
}
