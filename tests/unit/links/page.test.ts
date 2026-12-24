import { describe, expect, it } from "vitest";
import {
  choosePreview,
  noteLink,
  noteMeta,
  siteOf,
  type PageTags,
} from "../../../lib/links/page.ts";

type Attributes = Record<string, string>;

/** Notes tags as a reader does. A missing attribute is null, as `getAttribute` gives it. */
function page(
  meta: Attributes[],
  { title, links = [] }: { title?: string; links?: Attributes[] } = {},
): PageTags {
  const found: PageTags = { meta: {}, title };
  for (const tag of meta) noteMeta(found, (name) => tag[name] ?? null);
  for (const tag of links) noteLink(found, (name) => tag[name] ?? null);
  return found;
}
const og = (name: string, content: string) => ({
  property: `og:${name}`,
  content,
});
const named = (name: string, content: string) => ({ name, content });
const at = "https://www.example.org/news/1";

describe("choosing what a card says", () => {
  it("takes the share preview's title, then Twitter's, then the page's own", () => {
    const own = { title: "Own" };
    const twitter = named("twitter:title", "Twitter");
    expect(
      choosePreview(page([twitter, og("title", "Shared")], own), at)?.title,
    ).toBe("Shared");
    expect(choosePreview(page([twitter], own), at)?.title).toBe("Twitter");
    expect(choosePreview(page([], own), at)?.title).toBe("Own");
  });

  it("makes up no title", () => {
    expect(choosePreview(page([og("site_name", "News")]), at)).toBeNull();
    expect(choosePreview(page([], { title: " \n " }), at)).toBeNull();
    expect(
      choosePreview(page([og("title", "")], { title: "Own" }), at),
    ).toBeNull();
  });

  it("names the site as the page does, else by its address without www.", () => {
    const title = og("title", "A");
    expect(
      choosePreview(page([title, og("site_name", "The News")]), at)?.site,
    ).toBe("The News");
    expect(choosePreview(page([title]), at)?.site).toBe("example.org");
  });

  it("can say where a link goes by its own address, whatever the page calls itself", () => {
    const found = page([og("title", "A"), og("site_name", "Your Bank")]);
    expect(choosePreview(found, at)?.site).toBe("Your Bank");
    expect(siteOf(new URL(at))).toBe("example.org");
    expect(siteOf(new URL("https://www.other.example/x"))).toBe(
      "other.example",
    );
  });

  it("keeps the first of each tag, whatever the case of its name", () => {
    const found = page([
      { property: "OG:Title", content: "First" },
      og("title", "Second"),
      { property: "og:site_name" },
      og("site_name", "News"),
    ]);
    expect(choosePreview(found, at)).toMatchObject({
      title: "First",
      site: "News",
    });
  });

  it("shows words only: entities decoded once, no tags, one line, cut to fit", () => {
    const title = (content: string) =>
      choosePreview(page([og("title", content)]), at)?.title;
    expect(title("Tom &amp; Jerry&#39;s\n\t&#x201C;day&rdquo;")).toBe(
      "Tom & Jerry's “day”",
    );
    expect(title("A &amp;lt;b&amp;gt; tag")).toBe("A &lt;b&gt; tag");
    expect(title("Hi &lt;img src=x onerror=alert(1)&gt; there")).toBe(
      "Hi there",
    );
    expect(title("x".repeat(400))).toBe(`${"x".repeat(299)}…`);
  });

  it("takes out what turns text around or can't be seen, and gives no card when nothing is left", () => {
    const title = (content: string) =>
      choosePreview(page([og("title", content)]), at)?.title;
    expect(title("Invoice \u202Efdp.exe\u202C")).toBe("Invoice fdp.exe");
    expect(title("\u2067Pay\u2069\u200Bments&#x200E; to&#x202E; us")).toBe(
      "Payments to us",
    );
    for (const hidden of [
      "\u202E\u200B",
      "&#x3164;",
      "\u2800 \u2800",
      "\u200D\uFE0F",
      "\uFEFF",
    ])
      expect(title(hidden), JSON.stringify(hidden)).toBeUndefined();
  });

  it.each([
    "Família 👨‍👩‍👧 e ❤️",
    "Go England 🏴󠁧󠁢󠁥󠁮󠁧󠁿",
    "می‌خواهم",
    "שלום עולם",
    "क्‍ष",
    "Cafe\u0301",
  ])("leaves the words and emoji of any language as they are: %s", (words) => {
    expect(choosePreview(page([og("title", words)]), at)?.title).toBe(words);
  });
});

describe("choosing a card's picture", () => {
  const picture = (...meta: Attributes[]) =>
    choosePreview(page([og("title", "A"), ...meta]), at);

  it("takes the secure address first, and Twitter's last", () => {
    const twitter = named("twitter:image", "/twitter.png");
    const shared = og("image", "/shared.png");
    expect(
      picture(twitter, shared, og("image:secure_url", "/secure.png"))?.imageUrl,
    ).toBe("https://www.example.org/secure.png");
    expect(picture(twitter, shared)?.imageUrl).toBe(
      "https://www.example.org/shared.png",
    );
    expect(picture(twitter)?.imageUrl).toBe(
      "https://www.example.org/twitter.png",
    );
  });

  it.each([
    "javascript:alert(1)",
    "data:image/png;base64,AAAA",
    "https://example.org:8443/a.png",
    "https://me:secret@example.org/a.png",
    `https://example.org/${"a".repeat(2_048)}.png`,
  ])("drops an address that can't be read: %.40s", (address) => {
    expect(
      picture(og("image", address), og("image:width", "10")),
    ).toMatchObject({ title: "A", imageUrl: null, imageWidth: null });
  });

  it("keeps its size only when it makes sense", () => {
    const sized = (width: string, height: string) =>
      picture(
        og("image", "/a.png"),
        og("image:width", width),
        og("image:height", height),
      );
    expect(sized("1200", "630")).toMatchObject({
      imageWidth: 1200,
      imageHeight: 630,
    });
    expect(sized("-1", "wide")).toMatchObject({
      imageWidth: null,
      imageHeight: null,
    });
  });

  it("marks a video", () => {
    expect(picture(og("type", "video.other"))?.video).toBe(true);
    expect(picture(og("video:url", "/a.mp4"))?.video).toBe(true);
    expect(picture(og("type", "article"))?.video).toBe(false);
  });
});

it("takes the page's icon, then its touch icon, then the usual address", () => {
  const icon = (...links: Attributes[]) =>
    choosePreview(page([], { title: "A", links }), at)?.iconUrl;
  const touch = { rel: "apple-touch-icon", href: "/touch.png" };
  expect(icon(touch, { rel: "Shortcut Icon", href: "/i.png" })).toBe(
    "https://www.example.org/i.png",
  );
  expect(icon(touch, { rel: "icon" })).toBe(
    "https://www.example.org/touch.png",
  );
  expect(icon({ rel: "stylesheet", href: "/a.css" })).toBe(
    "https://www.example.org/favicon.ico",
  );
});
