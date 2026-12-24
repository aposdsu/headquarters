import { connection } from "next/server";
import { z } from "zod";
import { loadMocks } from "@/server/mocks/load";

// The mock's file picker: the script a page loads in place of Google's two, and
// what its windows ask. Only where mocks are on.

const LISTS = ["DOCS", "DOCUMENTS", "FOLDERS"] as const;

const Asked = z.discriminatedUnion("what", [
  z.object({
    what: z.literal("sign-in"),
    clientId: z.string(),
    scope: z.string(),
    email: z.string(),
  }),
  z.object({
    what: z.literal("list"),
    token: z.string(),
    lists: z.enum(LISTS),
  }),
  z.object({
    what: z.literal("pick"),
    token: z.string(),
    appId: z.string(),
    id: z.string(),
  }),
]);

const notFound = () => new Response("Not found", { status: 404 });

export async function GET() {
  await connection();
  const mocks = await loadMocks();
  if (!mocks) return notFound();
  return new Response(mocks.drive.picker.script, {
    headers: { "content-type": "text/javascript; charset=utf-8" },
  });
}

export async function POST(request: Request) {
  const mocks = await loadMocks();
  if (!mocks) return notFound();
  const asked = Asked.safeParse(await request.json().catch(() => null));
  if (!asked.success)
    return new Response("The picker doesn't ask that.", { status: 400 });
  const { picker } = mocks.drive;
  try {
    switch (asked.data.what) {
      case "sign-in":
        return Response.json(await picker.signIn(asked.data));
      case "list":
        return Response.json(await picker.list(asked.data));
      case "pick":
        return Response.json(await picker.pick(asked.data));
    }
  } catch (error) {
    // Its window shows why, such as an address that isn't made up.
    return new Response((error as Error).message, { status: 400 });
  }
}
