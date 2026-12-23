/**
 * The stand-in messages service, or null on the live site. This is the only way
 * a screen may reach it: the build knows the answer to the condition, so on the
 * live site it leaves out the import and everything behind it.
 */
export async function loadStandIn() {
  if (process.env.APP_STAND_IN === "1") {
    return import("./stand-in.ts");
  }
  return null;
}
