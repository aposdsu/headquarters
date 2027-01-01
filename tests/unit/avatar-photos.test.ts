import { readdirSync, readFileSync, statSync } from "node:fs";
import ts from "typescript";
import { expect, test } from "vitest";

// A member's avatar shows their photo when they have one, and their initials
// when they don't. One component draws it, and each place that shows one loads
// the photo with the rest of what it shows. These checks keep it so: no use of
// the component leaves the photo out, no other component or raw circle draws
// initials.

const PARTS = ["app", "components"];
const SKIPPED = /^app\/test(\/|$)/;

const files = (path: string): string[] =>
  SKIPPED.test(path)
    ? []
    : statSync(path).isDirectory()
      ? readdirSync(path).flatMap((name) => files(`${path}/${name}`))
      : /\.tsx$/.test(path)
        ? [path]
        : [];

const all = PARTS.flatMap(files);
const parse = (path: string) =>
  ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );

/** Places that still leave the photo out of a MemberAvatar. Empty once each loads it. */
const NO_PHOTO_YET = [
  "app/(app)/(shell)/events/event-form.tsx",
  "app/(app)/(shell)/events/[id]/event-body.tsx",
  "app/(app)/(shell)/events/event-lifecycle.tsx",
  "app/(app)/(shell)/files/file-views.tsx",
  "app/(app)/(shell)/group-email/sent-list.tsx",
  "app/(app)/(shell)/groups/add-member.tsx",
  "app/(app)/(shell)/groups/holders.tsx",
  "app/(app)/(shell)/money/dialogs.tsx",
  "app/(app)/(shell)/money/who-owes.tsx",
  "app/(app)/(shell)/permissions/admins.tsx",
  "app/(app)/(shell)/permissions/parts.tsx",
  "app/(app)/(shell)/reports/profiles/profiles-view.tsx",
  "app/(app)/(shell)/reports/progress/progress-view.tsx",
  "app/(app)/(shell)/reports/whos-behind.tsx",
  "app/(app)/(shell)/settings/chapter/calendars/who-can-edit.tsx",
];

const AVATARS = new Set(["MemberAvatar", "PersonAvatar"]);

/** Where a MemberAvatar is written without a photoUrl prop. */
function withoutPhoto(path: string): number[] {
  const source = parse(path);
  const found: number[] = [];
  const visit = (node: ts.Node) => {
    if (
      (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) &&
      AVATARS.has(node.tagName.getText()) &&
      !node.attributes.properties.some(
        (p) =>
          ts.isJsxSpreadAttribute(p) ||
          (ts.isJsxAttribute(p) && p.name.getText() === "photoUrl"),
      )
    ) {
      found.push(source.getLineAndCharacterOfPosition(node.pos).line + 1);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

test("every member avatar is given the photo, or null for someone with none", () => {
  const missing = all
    .filter((f) => !NO_PHOTO_YET.includes(f))
    .flatMap((f) => withoutPhoto(f).map((line) => `${f}:${line}`));
  expect(missing).toEqual([]);
});

test("the list of places still without a photo has no place that has one", () => {
  const done = NO_PHOTO_YET.filter((f) => withoutPhoto(f).length === 0);
  expect(done).toEqual([]);
});

// A component named for an avatar draws it through the shared one, or draws
// something that isn't a member's.
const NOT_A_MEMBER = new Set(["app/(app)/system/people.tsx:WaitingAvatar"]);
const SHARED = /<(MemberAvatar|FormerMemberAvatar|SquareAvatar)\b/;

test("no other component draws an avatar of its own", () => {
  const own = all
    .filter((f) => f !== "components/ui/avatar.tsx")
    .flatMap((f) => {
      const found: string[] = [];
      const visit = (node: ts.Node) => {
        if (
          (ts.isFunctionDeclaration(node) ||
            (ts.isVariableDeclaration(node) &&
              node.initializer &&
              (ts.isArrowFunction(node.initializer) ||
                ts.isFunctionExpression(node.initializer)))) &&
          node.name &&
          /Avatar$/.test(node.name.getText()) &&
          !SHARED.test(node.getText()) &&
          !NOT_A_MEMBER.has(`${f}:${node.name.getText()}`)
        ) {
          found.push(`${f}:${node.name.getText()}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(parse(f));
      return found;
    });
  expect(own).toEqual([]);
});

// A circle of the avatar background is an avatar. A chat's stand-in icon, the
// waiting person's mail icon and the messages "about" icon show no member.
const CIRCLES = new Set([
  "components/ui/avatar.tsx",
  "app/(app)/system/people.tsx",
  "app/(app)/(shell)/messages/chat-photo.tsx",
  "app/(app)/(shell)/messages/about.tsx",
]);

test("no raw circle of the avatar background draws initials", () => {
  const found = all.filter(
    (f) =>
      !CIRCLES.has(f) &&
      readFileSync(f, "utf8")
        .split("\n")
        .some((l) => l.includes("rounded-full") && l.includes("bg-avatar-bg")),
  );
  expect(found).toEqual([]);
});
