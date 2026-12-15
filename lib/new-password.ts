// The new-password fields' checks, the same limits Better Auth applies
// (server/auth.ts). In lib, so the browser can check before sending.

export const MIN_PASSWORD_LENGTH = 8;
export const MAX_PASSWORD_LENGTH = 128;

export type NewPasswordErrors = { password?: string; confirm?: string };

export function checkNewPassword(
  { password, confirm }: { password: string; confirm: string },
  mismatch = "The two passwords don't match.",
): NewPasswordErrors {
  const errors: NewPasswordErrors = {};
  if (password.length < MIN_PASSWORD_LENGTH) {
    errors.password = "Use at least 8 characters.";
  } else if (password.length > MAX_PASSWORD_LENGTH) {
    // Placeholder copy, not yet worded by the designer.
    errors.password = "Use 128 characters or fewer.";
  } else if (confirm !== password) {
    errors.confirm = mismatch;
  }
  return errors;
}
