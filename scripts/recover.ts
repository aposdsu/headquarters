// Creates the first system admin or resets one when nobody can get in, and
// adds a new chapter's first member. Run from a computer with the production
// database's address:
//   pnpm recover --email <address>           creates the first system admin
//   pnpm recover --reset --email <address>   resets that system admin's
//                                            password and two-step sign-in
//   pnpm recover --reset                     the same, while there's only one
// Prints a password once. Two-step sign-in is set up at the next sign-in.
// More system admins are added from the System admins page.
//
//   pnpm recover --first-member --first-name <name> --last-name <name> --email <address>
//                                    adds the first member, as an admin
//   pnpm recover --first-member --new-link
//                                    a new link, if theirs was lost or ran out
// Prints a link once, where they set their own password.

import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    email: { type: "string" },
    reset: { type: "boolean" },
    "first-member": { type: "boolean" },
    "first-name": { type: "string" },
    "last-name": { type: "string" },
    "new-link": { type: "boolean" },
  },
});

// Checked before anything connects, so nothing is changed.
if (!process.env.DATABASE_URL) {
  console.error(
    "Set DATABASE_URL to the database's address first. Nothing was changed.",
  );
  process.exit(1);
}
const forMember = values["first-member"];
if (forMember && !isAppAddress(process.env.BETTER_AUTH_URL)) {
  console.error(
    "Set BETTER_AUTH_URL to the app's own address first, the one members open, starting with https://, so the link leads there. Nothing was changed.",
  );
  process.exit(1);
}
const named = values["first-name"] ?? values["last-name"];
if (
  forMember
    ? values.reset || (values["new-link"] && (named ?? values.email))
    : values["new-link"] || named
) {
  console.error(
    "Those options don't go together. The top of scripts/recover.ts lists the ones that do. Nothing was changed.",
  );
  process.exit(1);
}

const { getDb } = await import("../server/db/index.ts");
const {
  addFirstMember,
  recoverSystemAdmin,
  RecoveryError,
  renewFirstMemberLink,
} = await import("../server/recovery.ts");

const db = getDb();

/** Whether a link can lead there: https, or HQ on this computer. */
function isAppAddress(address: string | undefined): boolean {
  if (!address || !URL.canParse(address)) return false;
  const { protocol, hostname, username, password } = new URL(address);
  // With a name before an "@", a link can start like HQ's and lead elsewhere.
  if (username || password) return false;
  return (
    protocol === "https:" || (protocol === "http:" && hostname === "localhost")
  );
}

async function firstMember() {
  const made = values["new-link"]
    ? await renewFirstMemberLink(db)
    : await addFirstMember(db, {
        firstName: values["first-name"],
        lastName: values["last-name"],
        email: values.email,
      });
  console.log(
    values["new-link"]
      ? `Made a new link for ${made.name}. The old one no longer works.`
      : `Added ${made.name} as the first member, and an admin.`,
  );
  console.log(`Email: ${made.email}`);
  console.log(`Link to set their password: ${made.link}`);
  // On its own line: a mistyped address is easy to miss inside the link.
  console.log(`The link's site: ${new URL(made.link).host}`);
  console.log(
    `It's shown only now, and works once, until ${made.expiresAt.toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" })} on this computer's clock. Turn on the Invitations feature switch before opening it.`,
  );
}

async function systemAdmin() {
  const result = await recoverSystemAdmin(db, values);
  console.log(
    result.created
      ? "Created the first system admin."
      : "Reset the system admin. Their sessions were signed out.",
  );
  console.log(`Email: ${result.email}`);
  console.log(`One-time password: ${result.password}`);
  console.log(
    "It's shown only now. Sign in at /system/sign-in, where two-step sign-in must be set up.",
  );
}

try {
  await (forMember ? firstMember() : systemAdmin());
} catch (error) {
  if (!(error instanceof RecoveryError)) throw error;
  console.error(`${error.message} Nothing was changed.`);
  process.exitCode = 1;
} finally {
  await db.$client.end();
}
