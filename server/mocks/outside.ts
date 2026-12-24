import { loadMocks } from "./load.ts";
import { mocksAreOn } from "./on.ts";

/**
 * `fetch` for a call to an outside service. Where mocks are on they answer it
 * here, in the same process: over the network, the dev site's own address would
 * ask for a sign-in at Vercel. A service with no mock is refused there, and so
 * is every call when the build left the mocks out, so nothing ever reaches the
 * real one.
 */
export const outsideFetch: typeof fetch = async (input, init) => {
  const mocks = await loadMocks();
  if (mocks) return mocks.fetch(input, init);
  if (mocksAreOn())
    throw new Error(
      "Mocks are on, but this copy of HQ was built as the live site, which leaves them out, so it makes no call to an outside service. Build it again without VERCEL_ENV=production.",
    );
  return fetch(input, init);
};
