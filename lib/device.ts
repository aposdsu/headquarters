/**
 * Whether the browser says it's on a phone. One that doesn't still might be, so
 * this only decides what's worth loading early, never how a page looks.
 */
export const saysPhone = (userAgent: string) => /Mobi/.test(userAgent);

// "iPhone, Safari": the device and browser a bug report names, read from the
// user agent. Order matters: most browsers also claim to be Safari or Chrome.
const DEVICES: [RegExp, string][] = [
  [/iPhone/, "iPhone"],
  [/iPad/, "iPad"],
  [/Android/, "Android"],
  [/CrOS/, "Chromebook"],
  [/Windows/, "Windows"],
  [/Macintosh/, "Mac"],
  [/Linux/, "Linux"],
];

const BROWSERS: [RegExp, string][] = [
  [/Edg(A|iOS)?\//, "Edge"],
  [/SamsungBrowser\//, "Samsung Internet"],
  [/Firefox\/|FxiOS\//, "Firefox"],
  [/Chrome\/|CriOS\//, "Chrome"],
  [/Safari\//, "Safari"],
];

export function deviceName(userAgent: string): string {
  const match = (list: [RegExp, string][]) =>
    list.find(([pattern]) => pattern.test(userAgent))?.[1];
  return [
    match(DEVICES) ?? "Unknown device",
    match(BROWSERS) ?? "unknown browser",
  ].join(", ");
}
