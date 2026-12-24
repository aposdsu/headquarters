import { notFound } from "next/navigation";
import { connection } from "next/server";
import { Button } from "@/components/ui/button";
import { loadMocks } from "@/server/mocks/load";

// Where HQ sends the browser in place of Google's permission screen, where
// mocks are on. It's a page of the mock's own and looks nothing like Google's,
// so nobody takes one for the other, and it never asks for a password. A plain
// placeholder: this screen has no design yet.

export const instant = false;

export default async function MockConsentPage({
  searchParams,
}: PageProps<"/test/mocks/google">) {
  await connection();
  const mocks = await loadMocks();
  if (!mocks) notFound();
  const query = new URLSearchParams(
    Object.entries(await searchParams).flatMap(([name, value]) =>
      typeof value === "string" ? [[name, value]] : [],
    ),
  );
  const asked = mocks.googleSignIn.consent(query);
  if ("stopped" in asked)
    return (
      <Page>
        <h2 className="text-lg font-semibold">Google would stop here</h2>
        <p>
          <code>{asked.stopped.error}</code>: {asked.stopped.why}
        </p>
        <p>
          Google says so on a page of its own, and the person never comes back
          to HQ.
        </p>
      </Page>
    );
  const { app, accounts, identity, permissions, boxes } = asked;
  return (
    <Page>
      {/* A form the browser sends by itself: the answer is an address to go to,
          which has to be opened once, as a code works once. */}
      <form
        action="/test/mocks/google/decide"
        method="post"
        className="flex flex-col gap-6"
      >
        <input type="hidden" name="asked" value={query.toString()} />
        <p>{app}, asks for access to a made-up account.</p>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-semibold">Made-up account</legend>
          {accounts.map(({ email, name }, i) => (
            <label key={email} className="flex items-center gap-2">
              <input
                type="radio"
                name="email"
                value={email}
                defaultChecked={i === 0}
              />
              {name}, {email}
            </label>
          ))}
          <label className="flex flex-col gap-1">
            Or another made-up address
            <input
              name="another"
              autoComplete="off"
              pattern="[^\s@]+@example\.test"
              title="An address that ends in @example.test"
              className="h-9 rounded-md border border-border-default px-2"
            />
          </label>
        </fieldset>
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 font-semibold">What HQ asks for</legend>
          {identity && <p>To know who this is</p>}
          {permissions.map(({ scope, label }) =>
            boxes ? (
              <label key={scope} className="flex items-center gap-2">
                <input
                  type="checkbox"
                  name="allowed"
                  value={scope}
                  defaultChecked
                />
                {label}
              </label>
            ) : (
              <p key={scope}>{label}</p>
            ),
          )}
        </fieldset>
        <div className="flex gap-3">
          <Button type="submit" name="decision" value="allow" variant="primary">
            Allow
          </Button>
          <Button type="submit" name="decision" value="cancel" formNoValidate>
            Cancel
          </Button>
        </div>
      </form>
    </Page>
  );
}

function Page({ children }: { children: React.ReactNode }) {
  return (
    <main className="mx-auto flex max-w-xl flex-col gap-6 p-4">
      <h1 className="text-xl font-semibold">Mock of connecting an account</h1>
      <p className="rounded-md border border-border-default p-3">
        This is a mock, not Google. Nothing here reaches a real account. Never
        type a password or a real person&apos;s address.
      </p>
      {children}
    </main>
  );
}
