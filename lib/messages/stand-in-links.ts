import type { EventOf } from "./contract.ts";

// What the stand-in service finds behind a few links, one for each kind of card.
// It visits no site: the pages are made up, and so are their pictures, which are
// in their own addresses.

type LinkCard = NonNullable<EventOf<"link">["card"]>;

const picture = (width: number, height: number, sky: string, land: string) => ({
  width,
  height,
  address: `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><path fill="${sky}" d="M0 0h${width}v${height}H0z"/><path fill="${land}" d="M0 ${height * 0.7}Q${width / 2} ${height / 2} ${width} ${height * 0.7}V${height}H0z"/></svg>`,
  )}`,
  // It's in the address, so it never ends.
  until: Number.MAX_SAFE_INTEGER,
});

const PAGES: readonly Omit<LinkCard, "kind">[] = [
  {
    address: "https://sandiego.gov/mission-bay",
    site: "sandiego.gov",
    title: "Mission Bay Park",
    video: false,
    picture: picture(1200, 630, "#8ec5e8", "#3d7f6b"),
  },
  {
    address: "https://instagram.com/p/beachday",
    site: "instagram.com",
    title: "Beach cleanup photos",
    video: false,
    picture: picture(1080, 1080, "#f3c892", "#c98b4b"),
  },
  {
    address: "https://youtu.be/missionbay",
    site: "youtu.be",
    title: "Mission Bay from above",
    video: true,
    picture: picture(1280, 720, "#a9b8d9", "#46618c"),
  },
  {
    address: "https://sunsetcoffee.example/menu",
    site: "sunsetcoffee.example",
    title: "Menu | Sunset Coffee",
    video: false,
    picture: null,
  },
];

/** What this address's page gives, or null for a plain link. */
export function madeUpCard(address: string | undefined): LinkCard | null {
  const page = PAGES.find((one) => one.address === address);
  return page ? { kind: "link", ...page } : null;
}
