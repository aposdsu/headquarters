import Link from "next/link";
import { Flash } from "@/components/ui/flash";
import { TYPE } from "@/components/ui/type";
import { cn } from "@/lib/utils";
import { getDb } from "@/server/db";
import { addressHref, parseAddress } from "@/server/shared-files/address";
import { listSharedFiles } from "@/server/shared-files/list";
import { reportBlockError } from "@/server/home-block-errors";
import { Box, MutedRow } from "../groups/parts";
import { TryAgain } from "../requirements/try-again";
import { HomeFileRow } from "./home-row";

const SHOWN = 3;

/** Home's Recently shared files box: the newest files, each opening its preview. */
export async function SharedFilesBox() {
  let files: Awaited<ReturnType<typeof listSharedFiles>>;
  try {
    // With nothing asked for, the list is newest first.
    files = await listSharedFiles(getDb(), parseAddress({}), SHOWN);
  } catch (error) {
    reportBlockError(error);
    // Only this box failed: the rest of Home still works.
    return (
      <Box title="Recently shared files">
        <li className="p-4">
          <Flash variant="danger" action={<TryAgain />}>
            Couldn&rsquo;t load shared files.
          </Flash>
        </li>
      </Box>
    );
  }
  return (
    <Box
      title="Recently shared files"
      aside={
        <Link href="/files" className={cn("text-link", TYPE.small)}>
          All files
        </Link>
      }
    >
      {files.length === 0 && <MutedRow>No shared files yet.</MutedRow>}
      {files.map((f) => (
        <HomeFileRow
          key={f.id}
          file={f}
          href={addressHref("/files", { file: f.slug })}
        />
      ))}
    </Box>
  );
}
