import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, expect, it, vi } from "vitest";
import InvitePage from "@/app/invite/[token]/page.tsx";
import type { InvitationLink } from "@/server/invitations.ts";

// What an invitation's link tells someone who can't use it to do next.

const read = vi.hoisted(() => vi.fn<() => Promise<InvitationLink>>());
vi.mock("next/server", () => ({ connection: async () => {} }));
vi.mock("next/navigation", () => ({ notFound: () => {} }));
vi.mock("@/server/db", () => ({ getDb: () => ({}) }));
vi.mock("@/server/app-icons", () => ({
  appLook: async () => ({ name: "Chapter App" }),
}));
vi.mock("@/server/onboarding", () => ({ invitationsOpen: async () => true }));
vi.mock("@/server/invitations", () => ({ readInvitationLink: read }));
// Its server action reaches the database.
vi.mock("@/app/invite/[token]/accept-form", () => ({ AcceptForm: () => null }));
beforeEach(() => read.mockReset());

async function page(state: "used" | "expired") {
  read.mockResolvedValue({ state });
  const props = { params: Promise.resolve({ token: "t" }) };
  return renderToStaticMarkup(
    await InvitePage(props as Parameters<typeof InvitePage>[0]),
  ).replaceAll("&#x27;", "'");
}

it("sends someone who has an account to sign in, not to an officer who can't invite them again", async () => {
  const html = await page("used");
  expect(html).toContain("You already have an account");
  expect(html).toContain(
    "Sign in with your email. It's the one your invitation went to, unless you've changed it since.",
  );
  expect(html).toMatch(/<a[^>]*href="\/"[^>]*>Sign in<\/a>/);
  expect(html).toMatch(
    /<a[^>]*href="\/forgot-password"[^>]*>Forgot password\?<\/a>/,
  );
  expect(html).not.toContain("officer");
});

it("sends someone whose link was replaced or ran out to their newest one, then to an officer", async () => {
  const html = await page("expired");
  expect(html).toContain("This invitation has expired");
  expect(html).toContain(
    "Open the newest invitation in your email. If that one doesn't work either, ask an officer to send another.",
  );
  expect(html).not.toContain("Sign in");
});
