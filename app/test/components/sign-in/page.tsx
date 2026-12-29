import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AuthScreen, panelClass } from "@/components/auth-screen";
import { Button } from "@/components/ui/button";
import { Flash } from "@/components/ui/flash";
import { Field, fieldClass } from "@/components/ui/field";
import { SignInForm } from "@/app/sign-in/sign-in-form";
import { BackupCodes, CodeToCopy } from "@/components/codes";
import { QrCode } from "@/components/qr-code";

// Test-only: the signed-out screens' parts for the screenshot tests:
// the sign-in screen as it's built, the text field in each state, the
// success and danger flashes, and the two-step setup's codes. Like
// ../page.tsx, only served when APP_TEST_PAGES=1.

const EXAMPLE_URI =
  "otpauth://totp/APO%20HQ:sysadmin%40example.test?secret=JBSWY3DPEHPK3PXP&issuer=APO%20HQ";
const EXAMPLE_BACKUP_CODES = [
  "a1b2c-d3e4f",
  "g5h6i-j7k8l",
  "m9n0o-p1q2r",
  "s3t4u-v5w6x",
  "y7z8a-b9c0d",
  "e1f2g-h3i4j",
  "k5l6m-n7o8p",
  "q9r0s-t1u2v",
  "w3x4y-z5a6b",
  "c7d8e-f9g0h",
];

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
        <Flash
          variant="danger"
          action={<Button size="small">Try again</Button>}
        >
          HQ couldn&rsquo;t load this page. Check your connection and try again.
        </Flash>
        <Flash
          variant="info"
          action={
            <>
              <Button size="small">Try again</Button>
              <Button size="small">Discard draft</Button>
            </>
          }
        >
          Picking up where you left off.
        </Flash>
      </section>
      <section
        data-testid="codes"
        aria-label="Code examples"
        className="mx-4 mb-8"
      >
        <div className={panelClass}>
          <QrCode value={EXAMPLE_URI} className="mx-auto" />
          <CodeToCopy
            code="JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP"
            label="Copy key"
          />
          <BackupCodes codes={EXAMPLE_BACKUP_CODES} />
        </div>
      </section>
    </>
  );
}
