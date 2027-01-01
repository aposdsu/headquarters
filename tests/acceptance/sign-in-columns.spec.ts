import type { Page } from "@playwright/test";
import { test, expect } from "../support/test";
import { needsDatabase } from "./shell-helpers";

// The sign-in page's two columns on a computer, and the single centred column
// of the other pages in its layout.
//
// What the tests measure:
// - from 1024px up, "/" has the logo, heading and line in the left half and the
//   email, password and buttons in the right half; the halves are equal and the
//   grid is at most 1120px wide, so on a very wide screen they stay close;
// - under 1024px one column; under 768px it starts 48px from the top;
//   from 768px up it is centred across and up and down;
// - the footer ("About", "Privacy notice") is at the very bottom, in flow;
// - the page is at least the window's height and scrolls when it is taller.
// The window's size is set inside each test, so they are marked @desktop
// except the phone one, which runs at the phone project's 390px.
// "Content" below is every element with no children of its own, outside the
// footer, so what is measured is what a person sees, not the boxes around it.
needsDatabase();

test.beforeEach(async ({ context }) => {
  await context.setExtraHTTPHeaders({
    "x-forwarded-for": `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 256)).join(".")}`,
  });
});

type Span = { left: number; right: number; top: number; bottom: number };

/** The area the content (outside the footer) covers, optionally one side of the page's middle. */
async function content(
  page: Page,
  side?: "left" | "right",
): Promise<Span & { maxWidth: number }> {
  return page.evaluate((side) => {
    const mid = window.innerWidth / 2;
    let left = Infinity,
      right = -Infinity,
      top = Infinity,
      bottom = -Infinity,
      maxWidth = 0;
    const rects: DOMRect[] = [];
    for (const el of Array.from(document.body.querySelectorAll("*"))) {
      if (
        el.closest(
          "footer,[role=contentinfo],script,style,noscript,a[href='/about'],a[href='/privacy']",
        ) ||
        el.querySelector("a[href='/about']") ||
        getComputedStyle(el).visibility === "hidden"
      )
        continue;
      // What a person sees: an element with nothing inside it, and each run of text.
      if (!el.children.length) rects.push(el.getBoundingClientRect());
      for (const node of Array.from(el.childNodes)) {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim())
          continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        rects.push(range.getBoundingClientRect());
      }
    }
    for (const r of rects) {
      if (r.width < 4 || r.height < 4) continue;
      const cx = (r.left + r.right) / 2;
      if (side === "left" && cx >= mid) continue;
      if (side === "right" && cx < mid) continue;
      left = Math.min(left, r.left);
      right = Math.max(right, r.right);
      top = Math.min(top, r.top + window.scrollY);
      bottom = Math.max(bottom, r.bottom + window.scrollY);
      maxWidth = Math.max(maxWidth, r.width);
    }
    return { left, right, top, bottom, maxWidth };
  }, side);
}

const centreX = (s: Span) => (s.left + s.right) / 2;
const centreY = (s: Span) => (s.top + s.bottom) / 2;

async function open(page: Page, path: string, width: number, height: number) {
  await page.setViewportSize({ width, height });
  await page.goto(path);
  await expect(about(page)).toBeVisible();
}

// The footer is the two links, "About" · "Privacy notice", wherever they sit.
const about = (page: Page) =>
  page.getByRole("link", { name: "About", exact: true });
const privacy = (page: Page) =>
  page.getByRole("link", { name: "Privacy notice", exact: true });

/** The two links sit together in one element, so they read as one footer. */
async function expectLinksTogether(page: Page) {
  const together = await about(page).evaluate(
    (a) =>
      !!a.parentElement &&
      a.parentElement.contains(document.querySelector("a[href='/privacy']")),
  );
  expect(together).toBe(true);
}

const footerBox = async (page: Page) => {
  const a = (await about(page).boundingBox())!;
  const b = (await privacy(page).boundingBox())!;
  const y = Math.min(a.y, b.y);
  return { y, height: Math.max(a.y + a.height, b.y + b.height) - y };
};

/** The page doesn't scroll and the footer's links end at the window's bottom edge. */
async function expectFooterAtVeryBottom(page: Page, height: number) {
  await expectLinksTogether(page);
  const footer = await footerBox(page);
  expect(footer.y + footer.height).toBeGreaterThan(height - 40);
  expect(footer.y + footer.height).toBeLessThanOrEqual(height + 1);
  const scroll = await page.evaluate(() => ({
    h: document.documentElement.scrollHeight,
    w: window.innerHeight,
  }));
  expect(scroll.h).toBeLessThanOrEqual(scroll.w + 1);
  await expect(about(page)).toBeVisible();
  await expect(privacy(page)).toBeVisible();
}

/** Centred across the page, and up and down in the space above the footer. */
async function expectCentredColumn(page: Page) {
  const width = page.viewportSize()!.width;
  const c = await content(page);
  const footer = await footerBox(page);
  expect(Math.abs(centreX(c) - width / 2)).toBeLessThanOrEqual(3);
  expect(c.maxWidth).toBeLessThanOrEqual(342);
  expect(Math.abs(centreY(c) - footer.y / 2)).toBeLessThanOrEqual(32);
}

const HEADING = { level: 1 as const, name: "Sign in to APO App" };

for (const [width, height] of [
  [1280, 800],
  [2200, 1000],
] as const) {
  test(`Confirm at ${width}px wide the sign-in page has the logo and heading in the left half and the form in the right half, each centred, the halves equal and close together @desktop`, async ({
    page,
  }, testInfo) => {
    await open(page, "/", width, height);
    const heading = (await page.getByRole("heading", HEADING).boundingBox())!;
    const email = (await page.getByLabel("Email").boundingBox())!;
    const google = (await page
      .getByRole("button", { name: /Google/ })
      .boundingBox())!;
    // Left half holds the heading, right half the fields and buttons.
    expect(heading.x + heading.width).toBeLessThan(width / 2);
    expect(email.x).toBeGreaterThan(width / 2);
    expect(google.x).toBeGreaterThan(width / 2);

    const left = await content(page, "left");
    const right = await content(page, "right");
    const footer = await footerBox(page);
    // A gap of at least 64px between the halves.
    expect(right.left - left.right).toBeGreaterThanOrEqual(64);
    // Equal halves: the two groups sit the same distance either side of the middle.
    expect(
      Math.abs(width / 2 - centreX(left) - (centreX(right) - width / 2)),
    ).toBeLessThanOrEqual(3);
    // Close together: the grid is at most 1120px wide (two halves of 528px and
    // the 64px gap), so everything shown spans at most 1120px, and the two
    // columns' centres are at most 592px apart (a half plus the gap).
    expect(right.right - left.left).toBeLessThanOrEqual(1120);
    expect(centreX(right) - centreX(left)).toBeLessThanOrEqual(592 + 2);
    expect(centreX(right) - centreX(left)).toBeGreaterThan(300);
    // Each centred up and down above the footer.
    expect(Math.abs(centreY(left) - footer.y / 2)).toBeLessThanOrEqual(32);
    expect(Math.abs(centreY(right) - footer.y / 2)).toBeLessThanOrEqual(32);
    // The right half is the 340px column.
    expect(right.maxWidth).toBeLessThanOrEqual(342);
    await expectFooterAtVeryBottom(page, height);
    await page.screenshot({
      path: testInfo.outputPath(`columns-${width}.png`),
    });
  });
}

test("Confirm at 1023px wide the sign-in page is one centred column @desktop", async ({
  page,
}, testInfo) => {
  await open(page, "/", 1023, 768);
  const heading = (await page.getByRole("heading", HEADING).boundingBox())!;
  const email = (await page.getByLabel("Email").boundingBox())!;
  expect(email.y).toBeGreaterThan(heading.y + heading.height);
  await expectCentredColumn(page);
  await expectFooterAtVeryBottom(page, 768);
  await page.screenshot({ path: testInfo.outputPath("one-column-1023.png") });
});

test("Confirm at 1024px wide the sign-in page has two columns @desktop", async ({
  page,
}) => {
  await open(page, "/", 1024, 768);
  const heading = (await page.getByRole("heading", HEADING).boundingBox())!;
  const email = (await page.getByLabel("Email").boundingBox())!;
  expect(heading.x + heading.width).toBeLessThan(512);
  expect(email.x).toBeGreaterThan(512);
});

test("Confirm at 768px wide the sign-in page's column is centred up and down @desktop", async ({
  page,
}) => {
  await open(page, "/", 768, 1024);
  await expectCentredColumn(page);
  await expectFooterAtVeryBottom(page, 1024);
});

test("Confirm at 767px wide the sign-in page's column starts 48px from the top @desktop", async ({
  page,
}) => {
  await open(page, "/", 767, 1024);
  const c = await content(page);
  expect(Math.abs(c.top - 48)).toBeLessThanOrEqual(2);
  expect(Math.abs(centreX(c) - 767 / 2)).toBeLessThanOrEqual(3);
});

test("Confirm on a phone the sign-in page looks as it does now: the column starts 48px from the top, full width minus 32px", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await expect(page.getByRole("heading", HEADING)).toBeVisible();
  const c = await content(page);
  expect(Math.abs(c.top - 48)).toBeLessThanOrEqual(2);
  // The column is the full width minus 32px, up to its 340px maximum; the
  // Google button fills it.
  const width = page.viewportSize()!.width;
  const google = (await page
    .getByRole("button", { name: /Google/ })
    .boundingBox())!;
  expect(
    Math.abs(google.width - Math.min(340, width - 32)),
  ).toBeLessThanOrEqual(1);
  expect(Math.abs(google.x + google.width / 2 - width / 2)).toBeLessThanOrEqual(
    1,
  );
  await page.screenshot({ path: testInfo.outputPath("phone.png") });
});

for (const [name, path] of [
  ["sign-in page", "/"],
  ["Forgot password page", "/forgot-password"],
] as const) {
  test(`Confirm on a tall phone the ${name} footer sits 24px under the content, not at the bottom of the window`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 900 });
    await page.goto(path);
    await expect(about(page)).toBeVisible();
    await expectLinksTogether(page);
    // The content ends at the lowest border box of anything outside the footer
    // (line boxes, not the text's own glyph boxes, which differ by font).
    const bottom = await page.evaluate(() => {
      let lowest = 0;
      for (const el of Array.from(document.body.querySelectorAll("*"))) {
        if (
          el.closest(
            "footer,[role=contentinfo],script,style,noscript,a[href='/about'],a[href='/privacy']",
          ) ||
          el.querySelector("a[href='/about']") ||
          getComputedStyle(el).visibility === "hidden"
        )
          continue;
        const r = el.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        lowest = Math.max(lowest, r.bottom + window.scrollY);
      }
      return lowest;
    });
    const footer = await footerBox(page);
    expect(Math.abs(footer.y - bottom - 24)).toBeLessThanOrEqual(2);
    expect(footer.y + footer.height).toBeLessThan(900 - 100);
  });
}

test("Confirm About and Privacy notice are at the very bottom of the sign-in page at 768px, 1023px, 1280px and 2200px @desktop", async ({
  page,
}) => {
  for (const [w, h] of [
    [768, 1024],
    [1023, 768],
    [1280, 800],
    [2200, 1000],
  ] as const) {
    await open(page, "/", w, h);
    await expectFooterAtVeryBottom(page, h);
  }
});

test("Confirm a short window scrolls and the footer never covers anything on the sign-in page @desktop", async ({
  page,
}) => {
  await open(page, "/", 1280, 400);
  const scroll = await page.evaluate(() => ({
    h: document.documentElement.scrollHeight,
    w: window.innerHeight,
  }));
  expect(scroll.h).toBeGreaterThan(scroll.w);
  const c = await content(page);
  expect(c.top).toBeGreaterThanOrEqual(0);
  await about(page).scrollIntoViewIfNeeded();
  const footer = await about(page).evaluate(
    (el) => el.getBoundingClientRect().top + window.scrollY,
  );
  // The footer starts below the lowest content, and it can be reached.
  expect(footer).toBeGreaterThanOrEqual(c.bottom - 1);
  await privacy(page).click();
  await expect(page).toHaveURL(/privacy/);
});

test("Confirm an error message doesn't move the sign-in fields @desktop", async ({
  page,
}) => {
  for (const [w, h] of [
    [1280, 800],
    [1023, 768],
  ] as const) {
    await open(page, "/", w, h);
    const before = {
      email: await page.getByLabel("Email").boundingBox(),
      password: await page
        .getByLabel("Password", { exact: true })
        .boundingBox(),
      button: await page
        .getByRole("button", { name: "Sign in", exact: true })
        .boundingBox(),
    };
    await page.getByLabel("Email").fill("nobody@example.test");
    await page
      .getByLabel("Password", { exact: true })
      .fill("not-the-right-password-at-all");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page.getByText("Incorrect email or password.")).toBeVisible();
    const after = {
      email: await page.getByLabel("Email").boundingBox(),
      password: await page
        .getByLabel("Password", { exact: true })
        .boundingBox(),
      button: await page
        .getByRole("button", { name: "Sign in", exact: true })
        .boundingBox(),
    };
    for (const k of ["email", "password", "button"] as const) {
      expect(Math.abs(after[k]!.x - before[k]!.x)).toBeLessThanOrEqual(1);
      expect(Math.abs(after[k]!.y - before[k]!.y)).toBeLessThanOrEqual(1);
    }
  }
});

test("Confirm the sign-in page reads and tabs in the order heading, fields, buttons, footer @desktop", async ({
  page,
}) => {
  await open(page, "/", 1280, 800);
  // Reading order: each follows the one before in the document.
  const names = [
    () => page.getByRole("heading", HEADING),
    () => page.getByLabel("Email"),
    () => page.getByLabel("Password", { exact: true }),
    () => page.getByRole("button", { name: "Sign in", exact: true }),
    () => page.getByRole("button", { name: /Google/ }),
    () => about(page),
    () => privacy(page),
  ];
  for (let i = 1; i < names.length; i++) {
    const follows = await names[i]!().evaluate(
      (el, prevHandle) =>
        !!(
          prevHandle.compareDocumentPosition(el) &
          Node.DOCUMENT_POSITION_FOLLOWING
        ),
      await names[i - 1]!().elementHandle(),
    );
    expect(follows, `item ${i} follows item ${i - 1} in the document`).toBe(
      true,
    );
  }
  // Tab order: Email, Password, Forgot password?, Sign in, Google, About, Privacy notice.
  await page.getByLabel("Email").focus();
  const seen: string[] = ["Email"];
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press("Tab");
    seen.push(
      await page.evaluate(
        () =>
          (document.activeElement as HTMLElement).getAttribute("aria-label") ||
          (document.activeElement as HTMLElement).innerText ||
          (document.activeElement as HTMLInputElement).id,
      ),
    );
  }
  const rest = seen.slice(-4).map((s) => s.trim());
  expect(rest[0]).toMatch(/Sign in/);
  expect(rest[1]).toMatch(/Google/);
  expect(rest[2]).toBe("About");
  expect(rest[3]).toBe("Privacy notice");
});

const OTHER_PAGES: [string, string][] = [
  ["Forgot password", "/forgot-password"],
  ["Set a new password", "/reset-password"],
  ["the two-step code", "/two-step"],
  ["accepting an invitation", "/invite/not-a-real-invitation"],
  ["the system admin's sign-in", "/system/sign-in"],
  ["the system admin's Forgot password", "/system/forgot-password"],
  ["the system admin's Set a new password", "/system/reset-password"],
  ["the system admin's Set up your account", "/system/set-up/not-a-real-token"],
];

for (const [name, path] of OTHER_PAGES) {
  test(`Confirm ${name} keeps one centred column across and up and down on a computer, with the footer at the very bottom @desktop`, async ({
    page,
  }, testInfo) => {
    for (const [w, h] of [
      [1280, 800],
      [2200, 1000],
    ] as const) {
      await open(page, path, w, h);
      const c = await content(page);
      // One column: nothing wider than the 340px column, and the whole of it in the middle.
      expect(c.right - c.left).toBeLessThanOrEqual(342);
      await expectCentredColumn(page);
      await expectFooterAtVeryBottom(page, h);
    }
    await page.screenshot({
      path: testInfo.outputPath(`${path.replace(/\W+/g, "-")}.png`),
    });
  });
}

test("Confirm Forgot password starts 48px from the top on a phone", async ({
  page,
}) => {
  await page.goto("/forgot-password");
  await expect(about(page)).toBeVisible();
  const c = await content(page);
  expect(Math.abs(c.top - 48)).toBeLessThanOrEqual(2);
});

for (const [name, path] of [
  ["sign-in", "/system/sign-in"],
  ["Forgot password", "/system/forgot-password"],
  ["Set a new password", "/system/reset-password"],
  ["Set up your account", "/system/set-up/not-a-real-token"],
] as const) {
  test(`Confirm the system admin's ${name} page is one column starting 48px from the top on a phone`, async ({
    page,
  }) => {
    await page.goto(path);
    await expect(about(page)).toBeVisible();
    const c = await content(page);
    expect(Math.abs(c.top - 48)).toBeLessThanOrEqual(2);
    expect(c.right - c.left).toBeLessThanOrEqual(342);
  });
}

test("Confirm the system admin's sign-in and Forgot password pages say who they are for, with the main sign-in page as a link", async ({
  page,
}) => {
  await page.goto("/system/sign-in");
  await expect(
    page.getByRole("heading", { name: /^Sign in to/ }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "For system admins. Members and officers use the main sign-in page.",
    ),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "main sign-in page" }),
  ).toHaveAttribute("href", "/");
  await page.goto("/system/forgot-password");
  await expect(
    page.getByRole("heading", { name: "Reset your password" }),
  ).toBeVisible();
  await expect(page.getByText("For system admins of")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Email me a link" }),
  ).toBeVisible();
});

/** The heading's visible lines, top to bottom, found by where each character is drawn. */
async function headingLines(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const h = document.querySelector("h1")!;
    const walker = document.createTreeWalker(h, NodeFilter.SHOW_TEXT);
    const lines: { top: number; text: string }[] = [];
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent ?? "";
      for (let i = 0; i < text.length; i++) {
        const range = document.createRange();
        range.setStart(n, i);
        range.setEnd(n, i + 1);
        const rect = range.getClientRects()[0];
        if (!rect || rect.width === 0) continue;
        const line = lines.find((l) => Math.abs(l.top - rect.top) < 4);
        if (line) line.text += text[i];
        else lines.push({ top: rect.top, text: text[i]! });
      }
    }
    return lines.sort((a, b) => a.top - b.top).map((l) => l.text.trim());
  });
}

for (const [width, height] of [
  [1024, 768],
  [1280, 800],
  [2200, 1000],
] as const) {
  test(`Confirm at ${width}px wide the sign-in heading breaks after "Sign in to" with the app name on a second line, still one heading @desktop`, async ({
    page,
  }) => {
    await open(page, "/", width, height);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(
      page.getByRole("heading", { level: 1, name: /^Sign in to\s*\S/ }),
    ).toBeVisible();
    const lines = await headingLines(page);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe("Sign in to");
    expect(lines[1]).toMatch(/^APO( SDSU)? App$/);
  });
}

for (const [width, height] of [
  [1023, 768],
  [768, 1024],
] as const) {
  test(`Confirm at ${width}px wide the sign-in heading stays on one line @desktop`, async ({
    page,
  }) => {
    await open(page, "/", width, height);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    const lines = await headingLines(page);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^Sign in to APO( SDSU)? App$/);
  });
}

test("Confirm on a phone the sign-in heading stays on one line", async ({
  page,
}) => {
  await page.goto("/");
  await expect(
    page.getByRole("heading", { level: 1, name: /^Sign in to\s*\S/ }),
  ).toBeVisible();
  const lines = await headingLines(page);
  expect(lines).toHaveLength(1);
  expect(lines[0]).toMatch(/^Sign in to APO( SDSU)? App$/);
});
