import { z } from "zod";
import {
  EVENTS_AT_ONCE,
  type SharedEventsLine,
} from "@/lib/messages/shared-event";
import { getDb } from "@/server/db";
import { isOn } from "@/server/features/check";
import { MEMBER_WAIT_MS } from "@/server/google/member-copies";
import { whoIsIn } from "@/server/messages/chats";
import {
  everyoneSees,
  eventsToShare,
  overlapsOf,
  sharedEvents,
} from "@/server/messages/event-cards";
import type { Access } from "@/server/permissions/check";
import { getRequestAccess } from "@/server/request";
import { isSameOrigin } from "@/server/same-origin";

// Events shared in a chat, for the signed-in member. `?ids=` answers what their
// cards show, leaving out the ones they may not see without saying which, and
// `?upcoming=1` lists the ones they could share. A POST says whether everyone in
// a chat may see one. Only someone in the chat is answered, about the people HQ
// has in it, so nobody can ask what a member of their choosing may see.

const headers = { "Cache-Control": "private, no-store" };
const id = z.uuid();

const Sharing = z.object({ event: id, chat: id });

/** The member, or why there's no answer. */
async function whoAsks(): Promise<Access | Response> {
  const access = await getRequestAccess();
  if (!access) return new Response("Not signed in", { status: 401 });
  if (!(await isOn(getDb(), "messages", access)))
    return new Response("Not found", { status: 404 });
  return access;
}

export async function GET(request: Request) {
  const access = await whoAsks();
  if (access instanceof Response) return access;
  const db = getDb();
  const params = new URL(request.url).searchParams;
  if (params.has("upcoming")) {
    return Response.json(
      { events: await eventsToShare(db, access) },
      { headers },
    );
  }
  const asked = [...new Set((params.get("ids") ?? "").split(","))];
  if (asked.length > EVENTS_AT_ONCE) {
    return new Response(`Ask about up to ${EVENTS_AT_ONCE} events at once.`, {
      status: 400,
    });
  }
  const { events, toCompare } = await sharedEvents(
    db,
    access,
    // A made-up address is answered like an event they may not see.
    asked.filter((one) => id.safeParse(one).success),
  );
  const line = (one: SharedEventsLine) =>
    new TextEncoder().encode(`${JSON.stringify(one)}\n`);
  // The cards go at once; what they overlap follows when Google has answered.
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      controller.enqueue(line({ events }));
      const overlaps = await overlapsOf(db, access, toCompare, {
        timeoutMs: MEMBER_WAIT_MS,
      }).catch(() => ({}));
      if (Object.keys(overlaps).length > 0)
        controller.enqueue(line({ overlaps }));
      controller.close();
    },
  });
  return new Response(body, {
    headers: { ...headers, "Content-Type": "application/x-ndjson" },
  });
}

export async function POST(request: Request) {
  if (!isSameOrigin(request)) return new Response("Forbidden", { status: 403 });
  const access = await whoAsks();
  if (access instanceof Response) return access;
  const asked = Sharing.safeParse(await request.json().catch(() => null));
  if (!asked.success) return new Response("Bad request", { status: 400 });
  const { event, chat } = asked.data;
  const db = getDb();
  const people = await whoIsIn(db, chat, access.memberId);
  if (!people) return new Response("Not found", { status: 404 });
  return Response.json(
    { everyone: await everyoneSees(db, access, event, people) },
    { headers },
  );
}
