import { redirect } from "next/navigation";
import { getDb } from "@/server/db";
import { pageTerms } from "../data";

// Terms are assigned on Groups and positions: the next term in its own mode,
// and any other on each position.
export async function GET(request: Request) {
  const term = new URL(request.url).searchParams.get("term");
  const { next } = await pageTerms(getDb());
  redirect(next && term === next.id ? `/groups?assign=${next.id}` : "/groups");
}
