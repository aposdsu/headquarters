import { z } from "zod";
import { serviceAccounts } from "../db/schema.ts";
import { now } from "../clock.ts";
import { SERVICE_SLUGS, serviceFor } from "../services/list.ts";
import { defineSystemAction } from "./define.ts";

// Who signs in to an outside service, as a system admin records it at each
// handover. Emails only: the form has no place for a password, and nothing
// here keeps one.

const TOO_LONG = "Shorten it to 320 characters.";

export const saveServiceAccount = defineSystemAction({
  name: "system.service-account",
  input: z.object({
    service: z.enum(SERVICE_SLUGS),
    account: z.string().trim().max(320, TOO_LONG),
    others: z.string().trim().max(320, TOO_LONG),
  }),
  run: async ({ tx, input: { service, account, others } }) => {
    const row = { account, others, updatedAt: now() };
    await tx
      .insert(serviceAccounts)
      .values({ service, ...row })
      .onConflictDoUpdate({ target: serviceAccounts.service, set: row });
  },
  // What changed, never the addresses: the log keeps no one's contact details.
  audit: ({ service }) => {
    const { name } = serviceFor(service);
    return {
      summary: `Changed the account for ${name}`,
      recordType: "service-account",
      recordId: service,
      recordName: name,
    };
  },
});
