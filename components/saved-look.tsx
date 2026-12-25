import { connection } from "next/server";
import { Suspense } from "react";
import { LogoMark, PageMark } from "@/components/logo-mark";
import { markColors } from "@/lib/chapter-color";
import { staticAppName } from "@/lib/reading-page";
import { appLook } from "@/server/app-icons";

// The app's saved name and mark on a page made in advance, such as the
// sign-in page. The page never waits for them or wakes the database: they
// come from the look kept in the shared cache (appLook), read as the page is
// served, with the name from when the app was built until they arrive.

async function look() {
  await connection();
  return appLook();
}

/** The saved name. */
export function SavedAppName() {
  return (
    <span>
      <Suspense fallback={staticAppName()}>
        <Name />
      </Suspense>
    </span>
  );
}

async function Name() {
  return (await look()).name;
}

/** The browser tab's title, with the saved name in it. */
export function SavedTitle({ title }: { title: (name: string) => string }) {
  return (
    <Suspense fallback={<title>{title(staticAppName())}</title>}>
      <Title title={title} />
    </Suspense>
  );
}

async function Title({ title }: { title: (name: string) => string }) {
  return <title>{title((await look()).name)}</title>;
}

/** The mark: the letter mark from the saved name and color, or the saved logo. */
export function SavedMark({ className }: { className: string }) {
  return (
    <Suspense fallback={<PageMark className={className} />}>
      <Mark className={className} />
    </Suspense>
  );
}

async function Mark({ className }: { className: string }) {
  const { name, color, logoFileKey } = await look();
  // The server draws a logo (app/icons), since a link to the stored file
  // would need the database.
  if (logoFileKey) return <PageMark className={className} />;
  return (
    <span className="contents" style={markColors(color)}>
      <LogoMark className={className} name={name} />
    </span>
  );
}
