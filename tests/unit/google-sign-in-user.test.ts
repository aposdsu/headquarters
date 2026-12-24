import { expect, it, vi } from "vitest";
import { googleSignInUser } from "../../server/google/sign-in.ts";
import { readSignedInAddress } from "../../server/shared-files/drive.ts";
import claims from "../../server/mocks/answers/google-sign-in/id-token-claims.json";
import userinfo from "../../server/mocks/answers/google-sign-in/userinfo.json";

// Who Google says signed in, for signing in and for picking a file from Drive.
// Google's published example gives email_verified as text, so both forms are
// taken, and nothing else is.

// Better Auth keeps this per request. Null is someone signing in, not a member
// connecting an account.
vi.mock("better-auth/api", async (original) => ({
  ...(await original<typeof import("better-auth/api")>()),
  getOAuthState: async () => null,
}));

const answering = (body: unknown) => {
  const google = vi.fn<typeof fetch>(async () => Response.json(body));
  return {
    google,
    who: () => googleSignInUser("at", { fetch: google, env: {} }),
    picker: () => readSignedInAddress("at", google),
  };
};

it("asks the address Google publishes, with the access token", async () => {
  const { google, who } = answering(userinfo);
  await who();
  expect(google).toHaveBeenCalledTimes(1);
  const [url, init] = google.mock.calls[0]!;
  expect(url).toBe("https://openidconnect.googleapis.com/v1/userinfo");
  expect(init?.headers).toEqual({ Authorization: "Bearer at" });
});

it.each([true, "true"])(
  "takes an address Google says is verified as %j",
  async (email_verified) => {
    const { who, picker } = answering({ ...userinfo, email_verified });
    expect(await who()).toMatchObject({
      sub: userinfo.sub,
      email: userinfo.email,
      emailVerified: true,
    });
    expect(await picker()).toBe(userinfo.email);
  },
);

it("takes the person in Google's own example", async () => {
  expect(await answering(claims).who()).toMatchObject({
    sub: claims.sub,
    email: claims.email,
  });
});

it.each([false, "false", "TRUE", " true", "", 1, null, [true], {}, undefined])(
  "refuses an address whose email_verified is %j",
  async (email_verified) => {
    const { who, picker } = answering({ ...userinfo, email_verified });
    expect(await who()).toBeNull();
    expect(await picker()).toBeNull();
  },
);
