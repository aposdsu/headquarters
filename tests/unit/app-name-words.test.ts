import { readdirSync, readFileSync, statSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "vitest";

// The app is never called HQ in words people read: it is "the app", or the
// name from settings. These are the parts where that holds; code names, stored
// values and the member file's "HQ ID" column are not words about the app.
const PARTS = [
  "app/(app)/(shell)/admin/audit",
  "app/(app)/(shell)/events",
  "app/(app)/(shell)/members",
  "app/(app)/(shell)/settings/chapter/account-types/builds-on-dialog.tsx",
  "app/(app)/(shell)/settings/chapter/events/events-form.tsx",
  "app/(app)/(shell)/settings/account",
  "app/(app)/(shell)/settings/notifications",
  "app/(app)/(shell)/settings/privacy",
  "app/(app)/_shell/failed.tsx",
  "app/(app)/system/logs",
  "app/check-in",
  "app/forgot-password",
  "app/offline",
  "app/reset-required",
  "app/sign-in",
  "components/app-failed.tsx",
  "components/email-state.tsx",
  "components/never-arrived.tsx",
  "components/two-step.tsx",
  "server/actions/preferences.ts",
  "server/admins-warning.ts",
  "server/audit-log.ts",
  "server/backups.ts",
  "server/database-hours.ts",
  "server/email",
  "server/google/calendar-sync.ts",
  "server/google/warning.ts",
  "server/meter-alerts.ts",
  "server/permissions/last-admin.ts",
  "server/subscribed-calendars.ts",
  "server/waitlist.ts",
];

// Not for members to read: a mail header, and an error the sender records.
const ALLOWED = [
  /^X-HQ-/,
  /HQ ID/,
  /^HQ's sending account isn't set up\.$/,
  /^HQ can't send email now\.$/,
  /HQ skips the oldest|reason HQ can read|^HQ left out delivery/,
];

const files = (path: string): string[] =>
  statSync(path).isDirectory()
    ? readdirSync(path).flatMap((name) => files(`${path}/${name}`))
    : /\.tsx?$/.test(path)
      ? [path]
      : [];

/** Text, strings and template pieces that name HQ; comments aren't nodes. */
function namesHq(path: string): string[] {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    path.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const found: string[] = [];
  const walk = (node: ts.Node) => {
    const text =
      ts.isStringLiteralLike(node) ||
      ts.isJsxText(node) ||
      ts.isTemplateHead(node) ||
      ts.isTemplateMiddle(node) ||
      ts.isTemplateTail(node)
        ? node.text.trim()
        : "";
    if (/\bHQ\b/.test(text) && !ALLOWED.some((a) => a.test(text))) {
      found.push(`${path}: ${text}`);
    }
    ts.forEachChild(node, walk);
  };
  walk(source);
  return found;
}

test("the finished parts call the app by its own name, never HQ", () => {
  expect(PARTS.flatMap(files).flatMap(namesHq)).toEqual([]);
});
