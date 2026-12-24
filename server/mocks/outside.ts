import { loadMocks } from "./load.ts";

/**
 * `fetch` for a call to an outside service. Where mocks are on they answer it
 * here, in the same process: over the network, the dev site's own address would
 * ask for a sign-in at Vercel. A service with no mock is refused there, so
 * nothing ever reaches the real one.
 */
export const outsideFetch: typeof fetch = async (input, init) => {
  const mocks = await loadMocks();
  return mocks ? mocks.fetch(input, init) : fetch(input, init);
};
