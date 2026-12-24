import { checkNoRealKeys } from "../features/startup.ts";
import { mocksAreOn } from "./on.ts";

type Env = Record<string, string | undefined>;

/**
 * Gives this server the made-up keys the mocks take, in place of any real
 * ones, before it handles anything. A live build leaves them out, as load.ts
 * does the mocks. Kept apart from them: a server starts with this, and it needs
 * nothing else of theirs.
 */
export async function setUpMocks(env: Env = process.env): Promise<void> {
  if (process.env.APP_STAND_IN === "1") {
    if (!mocksAreOn(env)) return;
    const { checkDatabase, mockSettings } = await import("./settings.ts");
    checkDatabase(env);
    Object.assign(env, mockSettings(env));
    // The keys of services with no mock yet are still the real ones.
    checkNoRealKeys(env);
  }
}
