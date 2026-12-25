import { connection } from "next/server";
import { markLetter } from "@/lib/app-name";
import {
  appLook,
  drawIcon,
  ICONS,
  isIconName,
  logoData,
} from "@/server/app-icons";

// The app's icons, made from chapter settings: the chapter's logo, or the
// letter mark (the app name's first letter on the chapter color) without one. Each address carries the look's version (?v=), so a new logo or
// color gets new addresses and phones fetch it instead of keeping the old one.
// An address without the current version sends the browser to the one with it.
export async function GET(
  request: Request,
  { params }: RouteContext<"/icons/[name]">,
) {
  await connection();
  const { name } = await params;
  if (!isIconName(name)) return new Response(null, { status: 404 });
  const look = await appLook();
  const url = new URL(request.url);
  if (url.searchParams.get("v") !== look.version) {
    return new Response(null, {
      status: 307,
      headers: {
        Location: `${url.pathname}?v=${look.version}`,
        "Cache-Control": "no-cache",
      },
    });
  }
  // ponytail: the monochrome icon is always the letter. ImageResponse can't
  // yet cut a logo's shape out reliably (its CSS mask lands misplaced).
  const logo =
    look.logoFileKey && ICONS[name].kind !== "monochrome"
      ? await logoData(look.logoFileKey)
      : null;
  return drawIcon(
    name,
    { color: look.color, letter: markLetter(look.name) },
    logo,
  );
}
