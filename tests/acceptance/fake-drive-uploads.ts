// What the upload tests ask and tell the fake Google about Drive uploads, for
// Vitest and Playwright alike (fake-google-server.ts describes each route). Not a
// test file. Nothing here reaches Google.
import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";

export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const FOLDER = "application/vnd.google-apps.folder";
export const MB = 1024 * 1024;

export const sha256 = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

/** A resumable session as the fake saw it. */
export type SeenUpload = {
  id: string;
  name: string;
  /** The Drive file it made or changes; null until a new file is finished. */
  fileId: string | null;
  version: boolean;
  parents: string[];
  startedBy: string;
  origin: string | null;
  declaredLength: number | null;
  declaredType: string | null;
  received: number;
  state: "open" | "done" | "cancelled";
  puts: { start: number; end: number; total: number }[];
};

/** A Drive file as the fake keeps it. */
export type SeenFile = {
  id: string;
  name: string;
  mimeType: string;
  anyone: boolean;
  trashed: boolean;
  modifiedTime: string;
  createdTime: string;
  resourceKey?: string;
  parents?: string[];
  driveId?: string;
  size?: number;
  sha256?: string;
  /** The marks HQ keeps on the file, which only HQ can read. */
  appProperties?: Record<string, string>;
};

/** The fake at `base`, seen from a test. */
export function fakeDrive(base: string) {
  const post = async (path: string, body: object) => {
    const response = await fetch(`${base}${path}`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    if (!response.ok)
      throw new Error(`The fake Google answered ${response.status}.`);
  };
  const get = async <T>(path: string) =>
    (await (await fetch(`${base}${path}`)).json()) as T;
  /** What the app holds for this account, in place of what it asked for. */
  const grant = (address: string, scopes: string[]) =>
    post("/__fake/grant", { address, scopes });
  /** A file put straight into the fake Drive, over the one with its id if there is one. Answers its id. */
  const put = async (settings: Record<string, unknown>) => {
    const id = `1${randomUUID().replace(/-/g, "")}`;
    await post("/__fake/drive-file", { id, ...settings });
    return id;
  };
  return {
    grant,
    put,
    /** A folder in a shared drive, as the system admin's "HQ shared files" is. */
    folder: async (settings: Record<string, unknown> = {}) => {
      const driveId = `0A${randomUUID().replace(/-/g, "").slice(0, 17)}`;
      return put({
        name: "HQ shared files",
        mimeType: FOLDER,
        anyone: false,
        driveId,
        parents: [driveId],
        ...settings,
      });
    },
    file: (id: string) =>
      get<SeenFile | null>(`/__fake/drive-file?id=${encodeURIComponent(id)}`),
    /** The sessions for files whose name contains this, or that change this file. */
    uploads: (name: string) =>
      get<SeenUpload[]>(`/__fake/uploads?name=${encodeURIComponent(name)}`),
    /** Makes uploads of files whose name contains `key`, or the file with that id, go wrong. */
    mode: (
      key: string,
      mode: "stop" | "hold" | "unavailable" | "sharing-too-fast" | "ok",
      after = 0,
    ) => post("/__fake/upload-mode", { key, mode, after }),
  };
}

/** A fake Google of this test file's own, on a free port. */
export async function startFakeGoogle() {
  const child = spawn(
    process.execPath,
    [
      "--disable-warning=MODULE_TYPELESS_PACKAGE_JSON",
      // From the project root, where Vitest runs. Playwright, which loads this
      // file too, has no import.meta.
      "tests/acceptance/fake-google-server.ts",
    ],
    {
      env: { ...process.env, PORT: "0" },
      stdio: ["ignore", "pipe", "inherit"],
    },
  );
  const port = await new Promise<string>((resolve, reject) => {
    let said = "";
    child.stdout.on("data", (chunk) => {
      said += String(chunk);
      const found = /Fake Google on (\d+)/.exec(said)?.[1];
      if (found) resolve(found);
    });
    child.on("error", reject);
    child.on("exit", (code) =>
      reject(new Error(`The fake Google stopped with ${code}.`)),
    );
  });
  return {
    url: `http://localhost:${port}`,
    close: async () => {
      const gone = new Promise((resolve) => child.on("exit", resolve));
      child.kill();
      await gone;
    },
  };
}
