import { expect, it } from "vitest";
import { insideAnotherApp } from "../../lib/in-app-browser.ts";

// Whether HQ is open in another app's own window, where Google may refuse to
// sign anyone in. A real browser and the installed app are never taken for one.

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 15; Pixel 9 Build/AP4A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/142.0.0.0 Mobile Safari/537.36";

const page = (userAgent: string, installed?: "display" | "safari") => ({
  matchMedia: () => ({ matches: installed === "display" }),
  navigator: { userAgent, standalone: installed === "safari" },
});
const inside = (...args: Parameters<typeof page>) =>
  insideAnotherApp(page(...args) as unknown as Window);

const APPS = {
  Instagram: `${IPHONE} Mobile/15E148 Instagram 400.0.0.30.75 (iPhone17,1; iOS 18_7)`,
  Facebook: `${IPHONE} Mobile/15E148 [FBAN/FBIOS;FBAV/530.0.0.40.76;FBDV/iPhone17,1]`,
  Messenger: `${IPHONE} Mobile/15E148 [FBAN/MessengerForiOS;FBAV/530.0.0.40.76]`,
  Snapchat: `${IPHONE} Version/18.7 Mobile/15E148 Snapchat/13.60.0.41 (like Safari/604.1)`,
  TikTok: `${IPHONE} Mobile/15E148 musical_ly_40.0.0 BytedanceWebview/d8a21c6`,
  LINE: `${IPHONE} Mobile/15E148 Safari Line/15.0.0`,
  "an Android app's window": ANDROID,
};

it.each(Object.entries(APPS))("tells it's inside %s", (_app, userAgent) => {
  expect(inside(userAgent)).toBe(true);
});

it.each(Object.entries(APPS))(
  "never says so in the installed app, even if it looked like %s",
  (_app, userAgent) => {
    expect(inside(userAgent, "display")).toBe(false);
    expect(inside(userAgent, "safari")).toBe(false);
  },
);

it.each([
  `${IPHONE} Version/18.7 Mobile/15E148 Safari/604.1`,
  `${IPHONE} CriOS/142.0.7444.77 Mobile/15E148 Safari/604.1`,
  `${IPHONE} FxiOS/145.0 Mobile/15E148 Safari/605.1.15`,
  // Says nothing about which app it's in, so nothing is claimed.
  `${IPHONE} Mobile/15E148`,
  ANDROID.replace("; wv", "").replace("Version/4.0 ", ""),
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.7 Safari/605.1.15",
])("says nothing in %s", (userAgent) => {
  expect(inside(userAgent)).toBe(false);
});
