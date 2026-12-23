import { z } from "zod";

/**
 * Google vouches for an address with true, or with the text "true", as in its
 * own example. Anything else, or nothing, refuses it.
 */
export const EmailVerified = z.literal([true, "true"]);
