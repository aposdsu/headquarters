import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AuthScreen, panelClass } from "@/components/auth-screen";
import { Flash } from "@/components/ui/flash";
import { Field, fieldClass } from "@/components/ui/field";
import { SignInForm } from "@/app/sign-in/sign-in-form";

// Test-only: the signed-out screens' parts (#42) for the screenshot tests:
// the sign-in screen as it's built, the text field in each state, and the
// success and danger flashes. Like ../page.tsx, only served when
// APP_TEST_PAGES=1.

export const instant = false;
export default async function SignInExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <>
      <div data-testid="sign-in-screen">
        <AuthScreen heading="Sign in to APO HQ">
          <SignInForm />
        </AuthScreen>
      </div>
      <section
        data-testid="input-field"
        aria-label="Text field examples"
        className="mx-4 mb-8"
      >
        <div className={panelClass}>
          <Field id="plain" label="Email">
            {(props) => (
              <input
                {...props}
                type="email"
                readOnly
                className={fieldClass()}
              />
            )}
          </Field>
          <Field
            id="with-hint"
            label="New password"
            hint="At least 8 characters."
          >
            {(props) => (
              <input
                {...props}
                type="password"
                readOnly
                className={fieldClass()}
              />
            )}
          </Field>
          <Field
            id="with-link"
            label="Current password"
            aside={
              <a href="/forgot-password" className="text-link">
                Forgot password?
              </a>
            }
          >
            {(props) => (
              <input
                {...props}
                type="password"
                readOnly
                className={fieldClass()}
              />
            )}
          </Field>
          <Field
            id="with-error"
            label="Confirm new password"
            error="The two passwords don't match."
          >
            {(props) => (
              <input
                {...props}
                type="password"
                readOnly
                className={fieldClass("The two passwords don't match.")}
              />
            )}
          </Field>
        </div>
      </section>
      <section
        data-testid="flashes"
        aria-label="Flash examples"
        className="mx-4 mb-8 flex flex-col gap-4"
      >
        <Flash variant="success">
          Your password is set. Sign in with it now.
        </Flash>
        <Flash variant="danger">Incorrect email or password.</Flash>
      </section>
    </>
  );
}
