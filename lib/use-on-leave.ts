import { useEffect, useEffectEvent } from "react";

/**
 * Runs `tidy` when the page is left. The app keeps a page it left and shows it
 * again as it was, so a dialog still open or a button still busy would be
 * there on the way back.
 */
export function useOnLeave(tidy: () => void) {
  const leave = useEffectEvent(tidy);
  useEffect(() => () => leave(), []);
}
