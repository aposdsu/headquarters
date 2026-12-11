import { SignInPlaceholder } from "@/app/(app)/_shell/sign-in-placeholder";

// The sign-in screen, built once at deploy (ADR 0002). The proxy shows it at
// `/` to anyone with no session cookie, without changing the address.
export default function SignInPage() {
  return <SignInPlaceholder />;
}
