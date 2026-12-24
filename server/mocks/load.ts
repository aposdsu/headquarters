import { mocksAreOn } from "./on.ts";
import type { Mocks } from "./index.ts";

// The only way to the mocks. The build knows the answer to the APP_STAND_IN
// condition (next.config.ts), so a live build leaves out the import and
// everything behind them.

/** HQ's mocks, or null where they're off and always on the live site. */
export async function loadMocks(): Promise<Mocks | null> {
  if (process.env.APP_STAND_IN === "1") {
    if (mocksAreOn()) return (await import("./here.ts")).hqMocks();
  }
  return null;
}
