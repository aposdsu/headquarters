const FEET_PER_METER = 3.28084;
const FEET_PER_MILE = 5280;

/**
 * A distance as people in the US give it: "850 feet", to the nearest 50 up to
 * 1,000 feet, then "1.5 miles".
 */
export function distanceWords(meters: number): string {
  const feet = meters * FEET_PER_METER;
  return feet <= 1000
    ? `${(Math.round(feet / 50) * 50).toLocaleString("en-US")} feet`
    : `${(feet / FEET_PER_MILE).toFixed(1)} miles`;
}
