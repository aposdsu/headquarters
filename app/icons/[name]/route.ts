import { connection } from "next/server";
import {
  appLook,
  drawIcon,
  ICONS,
  isIconName,
  logoUrl,
} from "@/server/app-icons";

// The app's icons, made from chapter settings (DESIGN.md › Logo mark and app
// icon). Each address carries the look's version (?v=), so a new logo or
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
  // ponytail: the monochrome icon is always the monogram. Cutting the logo's
  // shape out of its transparent background needs image decoding; add it
  // when a chapter with a logo asks for themed icons.
  const logo =
    look.logoFileKey && ICONS[name].kind !== "monochrome"
      ? await logoUrl(look.logoFileKey)
      : null;
  return drawIcon(name, look.color, logo);
}
