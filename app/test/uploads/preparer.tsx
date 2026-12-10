"use client";

import { useState } from "react";
import { prepareUpload, type Prepared } from "@/lib/prepare-upload";
import type { Level, UploadSettings } from "@/lib/uploads";

// Test-only (see page.tsx): shows what HQ would upload for a chosen file.
export function Preparer({ settings }: { settings: UploadSettings }) {
  const [result, setResult] = useState<(Prepared & { href?: string }) | null>(
    null,
  );

  async function prepare(form: FormData) {
    const file = form.get("file");
    if (!(file instanceof File) || !file.name) return;
    if (result && "href" in result && result.href) {
      URL.revokeObjectURL(result.href);
    }
    const prepared = await prepareUpload(
      file,
      form.get("level") as Level,
      settings,
    );
    setResult(
      prepared.ok
        ? { ...prepared, href: URL.createObjectURL(prepared.blob) }
        : prepared,
    );
  }

  return (
    <>
      <form action={prepare} className="flex flex-col items-start gap-2">
        <label htmlFor="file">Choose a file</label>
        <input id="file" name="file" type="file" />
        <label htmlFor="level">Level</label>
        <select id="level" name="level" defaultValue="photo">
          <option value="photo">Photo</option>
          <option value="graphic">Graphic</option>
        </select>
        <button type="submit" className="border px-2">
          Prepare
        </button>
      </form>
      {result && !result.ok && <p role="alert">{result.reason}</p>}
      {result?.ok && (
        <div role="status">
          <p>Type: {result.type}</p>
          <p>Size: {result.blob.size} bytes</p>
          {result.width !== undefined && <p>Width: {result.width}</p>}
          {result.height !== undefined && <p>Height: {result.height}</p>}
          <p>Original kept: {result.originalKept ? "yes" : "no"}</p>
          <a href={result.href} download="prepared">
            Download prepared file
          </a>
        </div>
      )}
    </>
  );
}
