import { loadMocks } from "@/server/mocks/load";

// What a browser sends straight to a service, such as a file it uploads, where
// a mock takes that service's place. Only where mocks are on.

async function handle(request: Request) {
  const mocks = await loadMocks();
  if (!mocks) return new Response("Not found", { status: 404 });
  return mocks.fromBrowser(request);
}

export { handle as GET, handle as HEAD, handle as PUT };
