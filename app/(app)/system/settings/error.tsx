"use client";

import { errorPage, FailedFlash } from "@/app/(app)/_shell/failed";

// A Settings page that failed to load. The Settings frame around it still has
// its title and sub-navigation, so this is only the flash.
export default errorPage(FailedFlash);
