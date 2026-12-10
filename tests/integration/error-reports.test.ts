import { DrizzleQueryError } from "drizzle-orm/errors";
import { PostHog } from "posthog-node";
import { expect, it } from "vitest";
import { withoutQueryValues } from "@/server/errors.ts";

it("drops a failed query's values from the error sent to PostHog", async () => {
  // Built at run time: posthog-node also sends the source lines around each
  // stack frame, and those must not contain the values being checked.
  const name = ["Quill", "andra"].join("");
  const email = [name.toLowerCase(), "example.org"].join("@");
  const sent: string[] = [];
  const client = new PostHog("phc_test", {
    host: "https://us.i.posthog.com",
    flushAt: 1,
    flushInterval: 0,
    disableCompression: true,
    beforeSend: withoutQueryValues,
    fetch: async (_url, options) => {
      sent.push(String(options.body));
      return { status: 200, text: async () => "{}", json: async () => ({}) };
    },
  });
  const cause = new Error(
    'duplicate key value violates unique constraint "members_email_unique"',
  );
  client.captureException(
    new DrizzleQueryError(
      'insert into "members" ("first_name", "email") values ($1, $2)',
      [name, email],
      cause as never,
    ),
  );
  await client.shutdown();

  const body = sent.join("\n");
  expect(body).toContain('insert into \\"members\\"');
  expect(body).toContain("members_email_unique");
  expect(body).not.toContain(email);
  expect(body).not.toContain(name);
});
