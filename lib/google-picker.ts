// Google's file picker, run in the browser: Google's own sign-in window for
// one account, then Google's own screen listing its Drive. Both come from
// Google's scripts, loaded the first time they're needed. The permission
// Google gives is short-lived; HQ keeps none.

export type PickerSetup = {
  /** The internal Google project's OAuth client id. */
  clientId: string;
  /** Where Google's scripts load from. */
  apiScript: string;
  signInScript: string;
};

export type Picked = {
  /** Google's short-lived permission. */
  accessToken: string;
  id: string;
  /** Its address in Drive. */
  url: string;
};

export type PickResult =
  { picked: Picked } | { picked: null; why: "closed" | "blocked" };

type Doc = Record<string, string | undefined>;
type PickerData = Record<string, unknown>;
type TokenClient = { requestAccessToken: () => void };
type GoogleGlobals = {
  accounts: {
    oauth2: {
      initTokenClient: (options: {
        client_id: string;
        scope: string;
        hint?: string;
        callback: (response: { access_token?: string; error?: string }) => void;
        error_callback: (error: { type?: string }) => void;
      }) => TokenClient;
    };
  };
  picker: {
    Action: { PICKED: string };
    Response: { ACTION: string; DOCUMENTS: string };
    Document: { ID: string; URL: string };
    Feature: { SUPPORT_DRIVES: string };
    ViewId: { DOCS: string; DOCUMENTS: string; FOLDERS: string };
    DocsView: new (id: string) => {
      setIncludeFolders: (on: boolean) => unknown;
      setSelectFolderEnabled: (on: boolean) => unknown;
      setEnableDrives: (on: boolean) => unknown;
    };
    PickerBuilder: new () => PickerBuilder;
  };
};
type PickerBuilder = {
  addView: (view: unknown) => PickerBuilder;
  enableFeature: (feature: string) => PickerBuilder;
  setOAuthToken: (token: string) => PickerBuilder;
  setAppId: (id: string) => PickerBuilder;
  setTitle: (title: string) => PickerBuilder;
  setCallback: (callback: (data: PickerData) => void) => PickerBuilder;
  build: () => { setVisible: (visible: boolean) => void };
};
type Globals = {
  google?: GoogleGlobals;
  gapi?: { load: (name: string, callback: () => void) => void };
};

// drive.file covers the files the person picks; openid and email tell HQ
// which account signed in, so it can check it's the position's own.
const SCOPE = "https://www.googleapis.com/auth/drive.file openid email";

const loading = new Map<string, Promise<void>>();

function loadScript(src: string): Promise<void> {
  let done = loading.get(src);
  if (!done) {
    done = new Promise<void>((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.onload = () => resolve();
      script.onerror = () => {
        loading.delete(src);
        reject(new Error("Google's script didn't load."));
      };
      document.head.append(script);
    });
    loading.set(src, done);
  }
  return done;
}

/** Loads Google's scripts, so the picker opens at once when it's chosen. */
export async function loadPicker(setup: PickerSetup): Promise<void> {
  await Promise.all([
    loadScript(setup.signInScript),
    loadScript(setup.apiScript),
  ]);
  const { gapi } = window as unknown as Globals;
  await new Promise<void>((resolve) => gapi!.load("picker", resolve));
}

/** Lets the member pick a file from the Drive of `account`. */
export const pickFromDrive = (setup: PickerSetup, account: string) =>
  pick(setup, account, "Choose a file to share with the chapter", "DOCS");

/** Lets the member pick a Google Doc from the Drive of `account`; the picker lists nothing else. */
export const pickMinutes = (setup: PickerSetup, account: string) =>
  pick(setup, account, "Choose the minutes", "DOCUMENTS");

/** Lets the system admin pick a folder in the Drive of `account`. */
export const pickFolder = (setup: PickerSetup, account: string) =>
  pick(setup, account, "Choose where the app keeps uploaded files", "FOLDERS");

/** Opens Google's sign-in with `account` suggested, then its picker. */
async function pick(
  setup: PickerSetup,
  account: string,
  title: string,
  lists: keyof GoogleGlobals["picker"]["ViewId"],
): Promise<PickResult> {
  await loadPicker(setup);
  const { google } = window as unknown as Globals;
  const g = google!;

  const token = await new Promise<string | "closed" | "blocked">((resolve) => {
    g.accounts.oauth2
      .initTokenClient({
        client_id: setup.clientId,
        scope: SCOPE,
        hint: account,
        callback: (response) => resolve(response.access_token ?? "closed"),
        error_callback: (error) =>
          resolve(error.type === "popup_failed_to_open" ? "blocked" : "closed"),
      })
      .requestAccessToken();
  });
  if (token === "closed" || token === "blocked") {
    return { picked: null, why: token };
  }

  return new Promise<PickResult>((resolve) => {
    const { picker } = g;
    const folders = lists === "FOLDERS";
    const view = (sharedDrives: boolean) => {
      const one = new picker.DocsView(picker.ViewId[lists]);
      one.setIncludeFolders(folders);
      one.setSelectFolderEnabled(folders);
      if (sharedDrives) one.setEnableDrives(true);
      return one;
    };
    new picker.PickerBuilder()
      // A view with shared drives shows nothing else, so their own Drive needs
      // one too.
      .addView(view(false))
      .addView(view(true))
      .enableFeature(picker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(token)
      // The project's number is the start of its OAuth client's id; drive.file
      // gives the picked file to the project it names.
      .setAppId(setup.clientId.split("-")[0]!)
      .setTitle(title)
      .setCallback((data) => {
        const action = data[picker.Response.ACTION];
        if (action === picker.Action.PICKED) {
          const docs = data[picker.Response.DOCUMENTS] as Doc[];
          const id = docs[0]?.[picker.Document.ID];
          const url = docs[0]?.[picker.Document.URL];
          resolve(
            id && url
              ? { picked: { accessToken: token, id, url } }
              : { picked: null, why: "closed" },
          );
        } else if (action === "cancel") {
          resolve({ picked: null, why: "closed" });
        }
      })
      .build()
      .setVisible(true);
  });
}
