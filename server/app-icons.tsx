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
import { signDownload, getStorage } from "./storage/client.ts";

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
  /** Changes with the color, logo or drawing, so icon addresses change too. */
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
  // Only ever a #RRGGBB color, since it's written into SVG.
  const color = /^#[0-9a-f]{6}$/i.test(settings.color)
    ? settings.color
    : CHAPTER_SETTING_DEFAULTS.color;
  // Until the chapter saves its own name, the CHAPTER_NAME environment
  // variable names the installed app, as it names the About page.
  const name =
    settings.name === CHAPTER_SETTING_DEFAULTS.name
      ? process.env.CHAPTER_NAME?.trim() || settings.name
      : settings.name;
  return {
    name: appName({ name }),
    color,
    logoFileKey: settings.logoFileKey,
    version: createHash("sha256")
      .update(settings.logoFileKey ?? "")
      // drawIcon's own code, so a change to how a logo is laid out reaches
      // phones too.
      .update(drawIcon.toString())
      .update(
        Object.keys(ICONS)
          .map((n) => monogramSvg(n as IconName, color))
          .join(""),
      )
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
} as const;

export type IconName = keyof typeof ICONS;
type Kind = (typeof ICONS)[IconName]["kind"];

export const isIconName = (name: string): name is IconName => name in ICONS;

const MONOGRAM = `<path d="M127 196H151V245H199V196H223V316H199V267H151V316H127Z"/><path fill-rule="evenodd" d="M249 256a63.5 63.5 0 1 0 127 0a63.5 63.5 0 1 0-127 0ZM274 256a38.5 38.5 0 1 0 77 0a38.5 38.5 0 1 0-77 0Z"/><path d="M334.8 271.2L382.8 319.2L365.2 336.8L317.2 288.8Z"/>`;
// The monogram drawn at 68% of the icon's width (136%) on icons 48px and under, so it stays legible when small.
const MONOGRAM_SMALL = `<g transform="translate(256 256) scale(1.36) translate(-256 -256)">${MONOGRAM}</g>`;
// The 16px favicon, drawn on the pixel grid.
const FAVICON_16 = `<path d="M2 4H4V7H6V4H8V12H6V9H4V12H2Z"/><path fill-rule="evenodd" d="M10 4H14V5H15V11H14V12H10V11H9V5H10ZM11 6V10H13V6Z"/><path d="M12 12H15V13H12Z"/>`;

/** Corner radius as a share of the icon's width: 20% on the plain app icons, a small radius on favicons, none on the rest (the phone rounds those itself). */
function cornerShare(kind: Kind, size: number): number {
  if (kind === "any") return 0.2;
  if (kind === "favicon") return size === 16 ? 3 / 16 : 6 / 28;
  return 0;
}

/** The icon as SVG: the monogram on the chapter color. */
export function monogramSvg(name: IconName, color: string): string {
  const { size, kind } = ICONS[name];
  const fg = kind === "monochrome" ? "#FFFFFF" : onChapterColor(color);
  if (size === 16) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" shape-rendering="crispEdges"><rect width="16" height="16" rx="3" fill="${color}" shape-rendering="geometricPrecision"/><g fill="${fg}">${FAVICON_16}</g></svg>`;
  }
  const bg =
    kind === "monochrome"
      ? ""
      : `<rect width="512" height="512" rx="${512 * cornerShare(kind, size)}" fill="${color}"/>`;
  const art = size <= 48 ? MONOGRAM_SMALL : MONOGRAM;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="${size}" height="${size}">${bg}<g fill="${fg}">${art}</g></svg>`;
}

/**
 * The icon as a PNG: the monogram on the chapter color, or, given a link to
 * the chapter's uploaded logo, the logo fitted on white.
 */
export function drawIcon(
  name: IconName,
  color: string,
  logoSrc: string | null,
): ImageResponse {
  const { size, kind } = ICONS[name];
  const box = Math.round(
    size * (kind === "maskable" ? 0.56 : kind === "favicon" ? 0.86 : 0.7),
  );
  const radius = size * cornerShare(kind, size);
  /* eslint-disable @next/next/no-img-element -- drawn by ImageResponse, not the browser */
  const art = logoSrc ? (
    <div
      style={{
        display: "flex",
        width: size,
        height: size,
        alignItems: "center",
        justifyContent: "center",
        background: "#FFFFFF",
        borderRadius: radius,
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
    <img
      alt=""
      width={size}
      height={size}
      src={`data:image/svg+xml;base64,${Buffer.from(monogramSvg(name, color)).toString("base64")}`}
    />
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
  const response = await fetch(await signDownload(getStorage().bucket, key), {
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`The logo answered ${response.status}.`);
  const type = response.headers.get("content-type") ?? "image/png";
  const bytes = Buffer.from(await response.arrayBuffer()).toString("base64");
  return `data:${type};base64,${bytes}`;
}
