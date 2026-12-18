import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FilesList } from "@/app/(app)/(shell)/files/files-list";
import { parseAddress } from "@/server/shared-files/address";
import type { FilesScreen, ScreenRow } from "@/server/shared-files/screen";

// Test-only: the shared files list and its empty states, for the screenshot
// tests. Not inside the shell, so its fixed tab bar never covers an example.
export const instant = false;

const FILE = {
  title: "",
  resourceKey: null,
  hasPicture: false,
  picture: null,
  unavailable: false,
  driveFileId: null,
  addedById: "member",
  slug: "",
} as const;

const FILES: ScreenRow[] = [
  {
    ...FILE,
    id: "a",
    slug: "rush-week-schedule",
    name: "Rush week schedule",
    url: "https://docs.google.com/document/d/1",
    kind: "doc",
    site: "docs.google.com",
    addedBy: "Priya Raman",
    addedByInitials: "PR",
    addedOn: "Mar 12",
    updatedOn: "Mar 10",
    driveFileId: "1",
  },
  {
    ...FILE,
    id: "b",
    slug: "pledge-handbook",
    name: "Pledge handbook",
    url: "https://files.example.test/handbook.pdf",
    kind: "pdf",
    site: "dropbox.com",
    addedBy: "Marcus Brown",
    addedByInitials: "MB",
    addedOn: "Mar 2",
    updatedOn: null,
  },
  {
    ...FILE,
    id: "c",
    slug: "spring-formal-flyer",
    name: "Spring formal flyer",
    url: "https://www.canva.com/design/1",
    kind: "page",
    site: "canva.com",
    addedBy: "Priya Raman",
    addedByInitials: "PR",
    addedOn: "Feb 27",
    updatedOn: null,
  },
  {
    ...FILE,
    id: "d",
    slug: "old-roster",
    name: "Old roster",
    url: "https://docs.google.com/spreadsheets/d/2",
    kind: "sheet",
    site: "docs.google.com",
    addedBy: "Marcus Brown",
    addedByInitials: "MB",
    addedOn: "Jan 9",
    updatedOn: "Jan 9",
    unavailable: true,
    driveFileId: "2",
  },
];

const address = { ...parseAddress({}), view: "list" } as const;
const screen = (rows: ScreenRow[]): FilesScreen => ({
  total: rows.length,
  rows,
  adders: [
    { id: "member", name: "Priya Raman" },
    { id: "other", name: "Marcus Brown" },
  ],
  anyFiles: rows.length > 0,
  opened: null,
});

export default async function SharedFilesExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  const props = { path: "/files", address, saveView: null } as const;
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Shared files components</h1>
      <div data-testid="files-list">
        <FilesList {...props} manage={false} screen={screen(FILES)} />
      </div>
      <div data-testid="files-empty">
        <FilesList {...props} manage={false} screen={screen([])} />
      </div>
      <div data-testid="files-empty-manage">
        <FilesList {...props} manage screen={screen([])} />
      </div>
    </main>
  );
}
