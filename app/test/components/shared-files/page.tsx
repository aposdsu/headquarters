import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TooltipProvider } from "@/components/ui/tooltip";
import { FilesList } from "@/app/(app)/(shell)/files/files-list";
import { parseAddress } from "@/server/shared-files/address";
import type { SharedFolderRow } from "@/server/shared-files/folders";
import type { FilesScreen, ScreenRow } from "@/server/shared-files/screen";
import type { ListItem } from "@/server/shared-files/stars";
import { UploadExamples } from "./uploads";

// Test-only: the shared files list, its empty states and uploads, for the
// screenshot tests. Not inside the shell, so its fixed tab bar never covers an example.
export const instant = false;

const FILE = {
  title: "",
  resourceKey: null,
  uploaded: false,
  hasPicture: false,
  picture: null,
  unavailable: false,
  driveFileId: null,
  addedById: "member",
  slug: "",
  folderId: null,
  folderName: null,
  starred: false,
  starredForEveryone: null,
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

// A drawn stand-in for a thumbnail, so the pictures' cropping shows.
const PICTURE = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" width="480" height="640"><rect width="480" height="640" fill="#cfe3f5"/><rect y="0" width="480" height="120" fill="#3b82c4"/><rect x="48" y="200" width="384" height="24" fill="#fff"/><rect x="48" y="260" width="300" height="24" fill="#fff"/></svg>',
)}`;
const WITH_PICTURES = FILES.map((f) =>
  f.unavailable ? f : { ...f, picture: PICTURE },
);

const address = { ...parseAddress({}), view: "list" } as const;
const icons = { ...address, view: "icons" } as const;
const FOLDER = {
  parentId: null,
  folderName: null,
  starred: false,
  starredForEveryone: null,
  allFiles: 0,
  allFolders: 0,
  addedBy: "Priya Raman",
  addedByInitials: "PR",
  addedOn: "Mar 1",
} as const;
const FOLDERS: SharedFolderRow[] = [
  {
    ...FOLDER,
    id: "rush",
    slug: "rush-week",
    name: "Rush week",
    fileCount: 6,
    folderCount: 1,
    updatedOn: "Mar 14",
  },
  {
    ...FOLDER,
    id: "forms",
    slug: "forms",
    name: "Forms",
    fileCount: 0,
    folderCount: 0,
    updatedOn: null,
  },
];
const EVERYONE = { starredForEveryone: { by: "Priya Raman" } } as const;
const STARRED: ListItem[] = [
  { type: "folder", ...FOLDERS[0]!, ...EVERYONE },
  { type: "file", ...FILES[1]!, ...EVERYONE, folderName: "Rush week" },
  { type: "file", ...FILES[2]!, starred: true },
  { type: "folder", ...FOLDERS[1]!, starred: true, folderName: "Rush week" },
];
const step = (id: string, name: string) => ({ id, slug: id, name });
const FLYERS = {
  ...step("flyers", "Flyers"),
  path: [step("rush", "Rush week"), step("flyers", "Flyers")],
};
const screen = (rows: ScreenRow[], total = rows.length): FilesScreen => ({
  folder: null,
  folders: [],
  places: [],
  total,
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
    <TooltipProvider>
      <main className="flex flex-col gap-6 p-4">
        <h1>Shared files components</h1>
        <div data-testid="files-list">
          <FilesList {...props} manage={false} screen={screen(FILES)} />
        </div>
        <div data-testid="files-pictures">
          <FilesList {...props} manage={false} screen={screen(WITH_PICTURES)} />
        </div>
        <div data-testid="files-tiles">
          <FilesList
            {...props}
            address={icons}
            manage={false}
            screen={screen(WITH_PICTURES)}
          />
        </div>
        <div data-testid="files-tiles-manage">
          <FilesList
            {...props}
            address={icons}
            manage
            screen={screen(WITH_PICTURES)}
          />
        </div>
        <div data-testid="files-manage">
          <FilesList {...props} manage screen={screen(FILES)} />
        </div>
        <div data-testid="files-filtered">
          <FilesList
            {...props}
            address={{ ...address, kind: "pdf", by: "other" }}
            manage={false}
            screen={screen([FILES[1]!])}
          />
        </div>
        <div data-testid="files-no-match">
          <FilesList
            {...props}
            address={{ ...address, q: "retreat" }}
            manage={false}
            screen={{ ...screen([]), anyFiles: true }}
          />
        </div>
        <div data-testid="files-empty">
          <FilesList {...props} manage={false} screen={screen([])} />
        </div>
        <div data-testid="files-empty-manage">
          <FilesList {...props} manage screen={screen([])} />
        </div>
        <div data-testid="files-folders">
          <FilesList
            {...props}
            manage={false}
            screen={{ ...screen(FILES.slice(0, 1)), folders: FOLDERS }}
          />
        </div>
        <div data-testid="files-folders-manage">
          <FilesList
            {...props}
            manage
            screen={{ ...screen(FILES.slice(0, 1)), folders: FOLDERS }}
          />
        </div>
        <div data-testid="files-folders-tiles">
          <FilesList
            {...props}
            address={icons}
            manage={false}
            screen={{ ...screen(WITH_PICTURES.slice(0, 1)), folders: FOLDERS }}
          />
        </div>
        <div data-testid="files-folder-empty" className="pt-3">
          <FilesList
            {...props}
            manage={false}
            screen={{ ...screen([]), anyFiles: true, folder: FLYERS }}
          />
        </div>
        <div data-testid="files-folder-search">
          <FilesList
            {...props}
            address={{ ...address, q: "schedule" }}
            manage={false}
            screen={screen([
              { ...FILES[0]!, folderId: "rush", folderName: "Rush week" },
            ])}
          />
        </div>
        <div data-testid="files-starred">
          <FilesList
            {...props}
            manage={false}
            screen={screen(FILES.slice(0, 1))}
            starred={STARRED}
          />
        </div>
        <div data-testid="files-starred-tiles">
          <FilesList
            {...props}
            address={icons}
            manage={false}
            canStarForEveryone
            screen={screen(WITH_PICTURES.slice(0, 1))}
            starred={STARRED}
          />
        </div>
        <UploadExamples />
      </main>
    </TooltipProvider>
  );
}
