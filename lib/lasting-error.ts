import { toast } from "sonner";

/**
 * An error a failed try leaves on screen until the next try starts. Clearing it
 * then means a second failure is a new message, seen and read out like the
 * first. Make it outside the form: the message outlives the form that raised
 * it, and the next try can be in one opened afresh.
 */
export function lastingError(message: string) {
  let shown: string | number | undefined;
  return {
    show() {
      shown = toast.error(message);
    },
    clear() {
      // With no id, sonner would dismiss every message on screen.
      if (shown !== undefined) toast.dismiss(shown);
      shown = undefined;
    },
  };
}
