import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { APP_NAME_ENDING } from "@/lib/app-name";
import { THEME_COLOR } from "@/lib/theme-color";
import { appLook } from "@/server/app-icons";

// The web app manifest, built from chapter settings. Built when asked for, not at
// deploy, since building needs no database; appLook keeps it out of the database.
export default async function manifest(): Promise<MetadataRoute.Manifest> {
  await connection();
  const { name, color, logoFileKey, version } = await appLook();
  const icon = (
    file: string,
    size: number,
    purpose: "any" | "maskable" | "monochrome",
  ) => ({
    src: `/icons/${file}?v=${version}`,
    sizes: `${size}x${size}`,
    type: "image/png",
    purpose,
  });
  return {
    name,
    short_name: name.length <= 12 ? name : APP_NAME_ENDING,
    display: "standalone",
    start_url: "/",
    // The opening screen matches the icon.
    background_color: logoFileKey ? "#FFFFFF" : color,
    theme_color: THEME_COLOR.light,
    icons: [
      icon("any-512.png", 512, "any"),
      icon("any-192.png", 192, "any"),
      icon("maskable-512.png", 512, "maskable"),
      icon("maskable-192.png", 192, "maskable"),
      icon("monochrome-512.png", 512, "monochrome"),
    ],
  };
}
