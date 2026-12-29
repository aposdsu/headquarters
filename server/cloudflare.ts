import { z } from "zod";
import { outsideFetch } from "./mocks/outside.ts";

// Cloudflare's own API, read for the Services pages: who changed what in the
// app's account, and the domain's registration. Its token can only read:
// "Audit Logs Read" and "Registrar Domains Read", nothing that changes either.
// Storage and the messages service's usage are read elsewhere.

type Env = Record<string, string | undefined>;

const TIMEOUT_MS = 8_000;

const apiUrl = (env: Env) =>
  env.APP_TEST_PAGES === "1" && env.CLOUDFLARE_TEST_URL
    ? env.CLOUDFLARE_TEST_URL.replace(/\/$/, "")
    : "https://api.cloudflare.com/client/v4";

export const cloudflareIsSetUp = (env: Env = process.env) =>
  Boolean(env.CLOUDFLARE_READ_TOKEN && env.R2_ACCOUNT_ID);

/** The account the domain is registered in, when it isn't the app's own. */
const domainAccount = (env: Env) =>
  env.CLOUDFLARE_DOMAIN_ACCOUNT_ID || env.R2_ACCOUNT_ID;

export const domainIsSetUp = (env: Env = process.env) =>
  Boolean(env.CLOUDFLARE_READ_TOKEN && domainAccount(env));

async function call(env: Env, path: string): Promise<unknown> {
  const test = env.APP_TEST_PAGES === "1" && env.CLOUDFLARE_TEST_URL;
  const response = await (test ? fetch : outsideFetch)(
    `${apiUrl(env)}${path}`,
    {
      headers: {
        authorization: `Bearer ${env.CLOUDFLARE_READ_TOKEN}`,
        accept: "application/json",
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    },
  );
  if (!response.ok) throw new Error(`Cloudflare answered ${response.status}.`);
  return response.json();
}

const AuditLogs = z.object({
  result: z.array(
    z.object({
      action: z.object({ type: z.string(), result: z.boolean().optional() }),
      actor: z.object({ email: z.string().optional() }).optional(),
      when: z.string(),
    }),
  ),
});

export type AccountChange = {
  action: string;
  by: string | null;
  at: Date;
  failed: boolean;
};

/** The newest changes in the app's Cloudflare account, from its audit log. */
export async function readAccountChanges(
  count: number,
  since: Date,
  env: Env = process.env,
): Promise<AccountChange[]> {
  const { result } = AuditLogs.parse(
    await call(
      env,
      `/accounts/${env.R2_ACCOUNT_ID}/audit_logs?since=${since.toISOString()}&per_page=${count}&direction=desc`,
    ),
  );
  return result.map((r) => ({
    action: r.action.type,
    by: r.actor?.email ?? null,
    at: new Date(r.when),
    failed: r.action.result === false,
  }));
}

const Registration = z.object({
  result: z.object({
    expires_at: z.string().nullish(),
    auto_renew: z.boolean().nullish(),
  }),
});

/** When the domain is paid until, and whether it renews by itself. */
export async function readDomain(
  domain: string,
  env: Env = process.env,
): Promise<{ paidUntil: Date | null; autoRenew: boolean | null }> {
  const { result } = Registration.parse(
    await call(
      env,
      `/accounts/${domainAccount(env)}/registrar/registrations/${encodeURIComponent(domain)}`,
    ),
  );
  return {
    paidUntil: result.expires_at ? new Date(result.expires_at) : null,
    autoRenew: result.auto_renew ?? null,
  };
}
