import { notFound } from "next/navigation";
import { connection } from "next/server";
import { FilesList } from "@/app/(app)/(shell)/files/files-list";
import type { SharedFileRow } from "@/server/shared-files/list";

// Test-only: the shared files list and its empty states, for the screenshot
// tests. Not inside the shell, so its fixed tab bar never covers an example.
export const instant = false;

const FILES: SharedFileRow[] = [
  {
    id: "a",
    name: "Rush week schedule",
    url: "https://docs.google.com/document/d/1",
    kind: "doc",
    site: "docs.google.com",
    addedBy: "Priya Raman",
    addedOn: "Mar 12",
    updatedOn: "Mar 10",
  },
  {
    id: "b",
    name: "Pledge handbook",
    url: "https://files.example.test/handbook.pdf",
    kind: "pdf",
    site: "dropbox.com",
    addedBy: "Marcus Brown",
    addedOn: "Mar 2",
    updatedOn: null,
  },
  {
    id: "c",
    name: "Spring formal flyer",
    url: "https://www.canva.com/design/1",
    kind: "page",
    site: "canva.com",
    addedBy: "Priya Raman",
    addedOn: "Feb 27",
    updatedOn: null,
  },
];

export default async function SharedFilesExamplesPage() {
  await connection();
  if (process.env.APP_TEST_PAGES !== "1") notFound();
  return (
    <main className="flex flex-col gap-6 p-4">
      <h1>Shared files components</h1>
      <div data-testid="files-list">
        <FilesList files={FILES} manage={false} />
      </div>
      <div data-testid="files-empty">
        <FilesList files={[]} manage={false} />
      </div>
      <div data-testid="files-empty-manage">
        <FilesList files={[]} manage />
      </div>
    </main>
  );
}
