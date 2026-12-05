import { readFile } from "node:fs/promises";
import path from "node:path";
import {
  contentType,
  designFilePath,
  guardDesignRequest,
  NOINDEX,
  rewriteIndexLinks,
} from "@/lib/design-access";

// Serves the design file straight from design-file/, so there is one copy of it.
// proxy.ts checks the password first; this checks again in case a matcher
// change ever lets a request past it.

const ROOT = path.join(process.cwd(), "design-file");

export async function GET(request: Request, ctx: RouteContext<"/design/[[...path]]">) {
  const denied = guardDesignRequest(
    request.headers.get("authorization"),
    process.env.DESIGN_PASSWORD,
  );
  if (denied) return denied;

  const { path: parts = [] } = await ctx.params;

  // /design/live opens the clickable demo, which the viewer shows at #demo.
  if (parts.length === 1 && parts[0] === "live") {
    return new Response(null, {
      status: 307,
      headers: { ...NOINDEX, Location: "/design#demo", "Cache-Control": "no-store" },
    });
  }

  const file = designFilePath(parts);
  if (!file) return new Response("Not found", { status: 404, headers: NOINDEX });

  let body: string;
  try {
    body = await readFile(path.join(ROOT, file), "utf8");
  } catch {
    return new Response("Not found", { status: 404, headers: NOINDEX });
  }
  if (file === "index.html") body = rewriteIndexLinks(body);

  return new Response(body, {
    headers: {
      ...NOINDEX,
      "Content-Type": contentType(file),
      // Behind a password, so never kept by Vercel's CDN or a shared cache.
      "Cache-Control": "private, no-store",
    },
  });
}
