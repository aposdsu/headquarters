"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAuth } from "@/server/auth";
import { getSystemAuth } from "@/server/system-auth";

/** Sign out without JavaScript: the form posts here, then opens sign-in. */
export async function signOutAction() {
  await getAuth().api.signOut({ headers: await headers() });
  redirect("/");
}

/** The same for a system admin, with their own Better Auth: a member stays signed in. */
export async function systemSignOutAction() {
  await getSystemAuth().api.signOut({ headers: await headers() });
  redirect("/system/sign-in");
}
