import type { Feature } from "../../server/features/list.ts";

/**
 * Whether the switch is on for the app server this run tests, which takes its
 * switches from E2E_SWITCHES: unset or "on" is every switch, and
 * "on except a,b" is every switch but those. A spec asks this when what it
 * expects depends on a switch a run may leave off.
 */
export function switchOn(feature: Feature): boolean {
  const setting = process.env.E2E_SWITCHES;
  if (!setting || setting === "on") return true;
  if (!setting.startsWith("on except ")) {
    throw new Error(
      `E2E_SWITCHES must be "on" or "on except <names>", not "${setting}".`,
    );
  }
  return !setting.slice("on except ".length).split(",").includes(feature);
}
