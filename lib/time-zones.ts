// The time zone choices on Chapter settings › General: the US
// zones first, then every other zone by its city.

export const US_TIME_ZONES = [
  { value: "America/Los_Angeles", label: "Pacific time (Los Angeles)" },
  { value: "America/Denver", label: "Mountain time (Denver)" },
  {
    value: "America/Phoenix",
    label: "Mountain time, no daylight saving (Phoenix)",
  },
  { value: "America/Chicago", label: "Central time (Chicago)" },
  { value: "America/New_York", label: "Eastern time (New York)" },
  { value: "America/Anchorage", label: "Alaska time" },
  { value: "Pacific/Honolulu", label: "Hawaii time" },
] as const;

/** "Asia/Ho_Chi_Minh" → "Ho Chi Minh". */
const city = (zone: string) =>
  (zone.split("/").pop() ?? zone).replaceAll("_", " ");

/** Every other zone the device knows, by its city, plus the current one. */
export function otherTimeZones(
  current: string,
): { value: string; label: string }[] {
  const us = new Set<string>(US_TIME_ZONES.map((z) => z.value));
  const zones = new Set(Intl.supportedValuesOf("timeZone"));
  zones.add("UTC");
  zones.add(current);
  return [...zones]
    .filter((z) => !us.has(z))
    .map((value) => ({ value, label: city(value) }))
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** A zone's name as Chapter settings › General lists it. */
export const timeZoneLabel = (zone: string): string =>
  US_TIME_ZONES.find((z) => z.value === zone)?.label ?? city(zone);

/** A zone's short name for summaries: "Pacific time", or its city. */
export function timeZoneSummary(zone: string): string {
  const us = US_TIME_ZONES.find((z) => z.value === zone);
  return us ? us.label.split(/ \(|,/)[0] : city(zone);
}

/** "Pacific time." or "Lisbon time.", from a zone's short name. */
export const timeSentence = (summary: string): string =>
  summary.endsWith(" time") ? `${summary}.` : `${summary} time.`;
