/** What follows the chapter's name in the app's name. Renaming the app is a change to this line. */
export const APP_NAME_ENDING = "App";

/** The app's full name, from the chapter's name: "[chapter name] App". */
export const fullAppName = (chapterName: string) =>
  `${chapterName} ${APP_NAME_ENDING}`;
