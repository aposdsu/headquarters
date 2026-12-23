import { gunzipSync, inflateSync, zstdDecompressSync } from "node:zlib";
import { DrizzleQueryError } from "drizzle-orm/errors";
import { PostHog } from "posthog-node";
import { expect, it, vi } from "vitest";
import { createErrorClient, withoutQueryValues } from "@/server/errors.ts";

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

/** What HQ does with PostHog's answer to one error, sent as the live site does. */
async function answered(
  status: number,
  body: (uuid: string) => object = () => ({}),
) {
  const urls: string[] = [];
  let noted = 0;
  const client = createErrorClient(
    { VERCEL_ENV: "production", NEXT_PUBLIC_POSTHOG_KEY: "phc_test" },
    {
      noteRefused: async () => void noted++,
      fetch: async (url, options) => {
        urls.push(url);
        const unpack = {
          gzip: gunzipSync,
          deflate: inflateSync,
          zstd: zstdDecompressSync,
        }[options.headers["Content-Encoding"] ?? ""];
        const sent = unpack
          ? unpack(options.body as Uint8Array).toString()
          : String(options.body);
        const uuid = JSON.parse(sent).batch[0].uuid as string;
        return new Response(JSON.stringify(body(uuid)), { status });
      },
    },
  );
  client.captureException(new Error("Something broke"));
  await (client as PostHog).shutdown();
  return { urls, noted };
}

it("notes an error PostHog threw away for being over the month's amount, and no other failure", async () => {
  const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    // Nothing left to keep is a 402, on the address the package uses now.
    const refused = await answered(402);
    expect(refused.urls[0]).toMatch(/\/i\/v1\/analytics\/events/);
    expect(refused.noted).toBe(1);

    const result = (result: string, details?: string) => (uuid: string) => ({
      results: { [uuid]: { result, details } },
    });
    const over = result("drop", "exceptions_over_quota");
    expect((await answered(200, over)).noted).toBe(1);

    expect((await answered(200, result("ok"))).noted).toBe(0);
    expect((await answered(200, result("drop", "too_old"))).noted).toBe(0);
    expect((await answered(400)).noted).toBe(0);
  } finally {
    quiet.mockRestore();
  }
});
