import { useRef } from "react";

/**
 * Remembers the files a form uploaded before it was saved, so leaving the form
 * can delete them. Pass `discardAll` as the form's `onLeave`. The server keeps
 * any file a saved page or draft uses, so a form that saved first loses
 * nothing, and the daily clean-up catches what a closed tab leaves.
 */
export function useUnsavedUploads(
  discard: (input: { fileId: string }) => Promise<unknown>,
) {
  const ids = useRef(new Set<string>());
  return {
    track: (fileId: string) => void ids.current.add(fileId),
    discardAll: () => {
      for (const fileId of ids.current) {
        void discard({ fileId }).catch(() => undefined);
      }
      ids.current.clear();
    },
  };
}
