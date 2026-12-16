// The chapter's Google Workspace domain, as typed. Shared so the form can
// judge it before asking to confirm a change, and the server when it saves.

/** Trimmed, lowercased, and without a leading "@". */
export const normalizeDomain = (value: string) =>
  value.trim().toLowerCase().replace(/^@/, "");

export const DOMAIN = /^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$/;

export const DOMAIN_ERROR =
  "Enter a domain like yourchapter.org, without the @.";
