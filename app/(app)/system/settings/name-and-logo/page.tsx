import { connection } from "next/server";
import { chapterLogoUrl } from "@/app/(app)/_shell/load";
import { getChapterSettings } from "@/server/chapter-settings";
import { getDb } from "@/server/db";
import { requireSystemPage } from "@/server/system-page-access";
import { NameAndLogoForm } from "./name-and-logo-form";

// The app's name, logo and color: the same saved values as the chapter's
// Settings › General, so a new copy can be named before anyone else signs in.
export const instant = false;
export default async function NameAndLogoPage() {
  await requireSystemPage("/system/settings/name-and-logo");
  await connection();
  const settings = await getChapterSettings(getDb());
  return (
    <NameAndLogoForm
      saved={{ appName: settings.appName, color: settings.color }}
      logoUrl={await chapterLogoUrl(settings.logoFileKey)}
    />
  );
}
