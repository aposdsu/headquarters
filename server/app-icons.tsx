import { createHash } from "node:crypto";
import { cacheLife, cacheTag } from "next/cache";
import { ImageResponse } from "next/og";
import {
  appName,
  CHAPTER_SETTING_DEFAULTS,
  getChapterSettings,
  onChapterColor,
} from "./chapter-settings.ts";
import { getDb } from "./db/index.ts";
import { getFile, getStorage } from "./storage/client.ts";
import { markLetter } from "../lib/app-name.ts";

// The installed app's name, colors and icons, all made from chapter settings.

/**
 * The cache tag of appLook. Whatever saves chapter settings expires it once
 * the change has saved (the settings page's Server Action).
 */
export const APP_LOOK_TAG = "app-look";

export type AppLook = {
  name: string;
  color: string;
  logoFileKey: string | null;
  /** Changes with the name's letter, color, logo or drawing, so icon addresses change too. */
  version: string;
};

/**
 * The look, read from the database once and kept in the shared cache, so the
 * manifest and icons, which browsers fetch from the static sign-in page,
 * never wake the database and use up Neon's free hours. Read again only after a deploy or
 * when a setting is saved.
 */
export async function appLook(): Promise<AppLook> {
  "use cache: remote";
  cacheTag(APP_LOOK_TAG);
  cacheLife("max");
  const settings = await getChapterSettings(getDb());
  // Only ever a #RRGGBB color, since it's written into the icons' styles.
  const color = /^#[0-9a-f]{6}$/i.test(settings.color)
    ? settings.color
    : CHAPTER_SETTING_DEFAULTS.color;
  const name = appName(settings);
  return {
    name,
    color,
    logoFileKey: settings.logoFileKey,
    version: createHash("sha256")
      .update(settings.logoFileKey ?? "")
      .update(markLetter(name))
      .update(color)
      // drawIcon's own code, so a change to how an icon is drawn reaches
      // phones too.
      .update(drawIcon.toString())
      .update(letterStyle.toString())
      .digest("hex")
      .slice(0, 10),
  };
}

export const ICONS = {
  "any-512.png": { size: 512, kind: "any" },
  "any-192.png": { size: 192, kind: "any" },
  "maskable-512.png": { size: 512, kind: "maskable" },
  "maskable-192.png": { size: 192, kind: "maskable" },
  "monochrome-512.png": { size: 512, kind: "monochrome" },
  "apple-touch-icon.png": { size: 180, kind: "apple" },
  "favicon-32.png": { size: 32, kind: "favicon" },
  "favicon-16.png": { size: 16, kind: "favicon" },
  // The 48px mark on pages made in advance (sign-in, reading pages), which
  // can't read the name or logo themselves; drawn at twice the size for sharp
  // screens. Square: the page rounds it as it rounds every mark.
  "mark-96.png": { size: 96, kind: "mark" },
} as const;

export type IconName = keyof typeof ICONS;
type Kind = (typeof ICONS)[IconName]["kind"];

export const isIconName = (name: string): name is IconName => name in ICONS;

/** The corner radius in pixels: 20% on the plain app icons, a small radius on favicons, none on the rest (the phone rounds those itself). */
function cornerRadius(kind: Kind, size: number): number {
  if (kind === "any") return size * 0.2;
  if (kind === "favicon") return size === 16 ? 3 : (size * 6) / 28;
  return 0;
}

/**
 * The letter mark as an icon: the app name's first letter on the chapter
 * color, at half the icon's height (56% on the 32px favicon and the page's
 * mark, as in the app, and 11px bold at 16px so it stays sharp). The monochrome icon is the letter in white on
 * nothing.
 */
export function letterStyle(name: IconName, color: string) {
  const { size, kind } = ICONS[name];
  const mono = kind === "monochrome";
  return {
    background: mono ? "transparent" : color,
    color: mono ? "#FFFFFF" : onChapterColor(color),
    borderRadius: cornerRadius(kind, size),
    fontSize:
      size === 16
        ? 11
        : kind === "favicon" || kind === "mark"
          ? size * 0.56
          : size * 0.5,
    fontWeight: size === 16 ? 700 : 600,
  } as const;
}

/**
 * The icon as a PNG: the letter mark, or, given a link to the chapter's
 * uploaded logo, the logo fitted on the chapter color.
 */
export function drawIcon(
  name: IconName,
  look: { color: string; letter: string },
  logoSrc: string | null,
): ImageResponse {
  const { size, kind } = ICONS[name];
  const box = Math.round(
    size *
      (kind === "mark"
        ? 1
        : kind === "maskable"
          ? 0.56
          : kind === "favicon"
            ? 0.86
            : 0.7),
  );
  const square = {
    display: "flex",
    width: size,
    height: size,
    alignItems: "center",
    justifyContent: "center",
  } as const;
  /* eslint-disable @next/next/no-img-element -- drawn by ImageResponse, not the browser */
  const art = logoSrc ? (
    <div
      style={{
        ...square,
        background: look.color,
        borderRadius: cornerRadius(kind, size),
      }}
    >
      <img
        alt=""
        src={logoSrc}
        width={box}
        height={box}
        style={{ objectFit: "contain" }}
      />
    </div>
  ) : (
    // The image library's own font, so the app carries no font of its own.
    <div style={{ ...square, ...letterStyle(name, look.color), lineHeight: 1 }}>
      {look.letter}
    </div>
  );
  /* eslint-enable @next/next/no-img-element */
  return new ImageResponse(art, {
    width: size,
    height: size,
    headers: {
      // Each look has its own address, so an icon never changes at one.
      "Cache-Control": "public, max-age=31536000, s-maxage=31536000, immutable",
    },
  });
}

/** The chapter's uploaded logo as a data URL, for drawIcon. */
export async function logoData(key: string): Promise<string> {
  const logo = await getFile(getStorage().bucket, key);
  if (!logo) throw new Error("The logo's file is missing.");
  const bytes = Buffer.from(logo.bytes).toString("base64");
  return `data:${logo.type ?? "image/png"};base64,${bytes}`;
}
