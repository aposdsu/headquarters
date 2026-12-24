// How the mock Google keeps what a person has given one of HQ's two projects.
// Plain Node loads this file too, when the dev site's database is made.

export type Project = "internal" | "members";

export const CONSENT = "google-consent";

export type Consent = {
  /** Tokens carry it, so ones from before the person ended it stay dead. */
  id: string;
  project: Project;
  email: string;
  scopes: string[];
  /** When it ends, as a time in milliseconds. */
  endsAt?: number;
};

export const consentId = (project: Project, email: string) =>
  `${project}:${email}`;
