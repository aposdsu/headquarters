// Google's file picker, run in the browser: Google's own sign-in window for
// the position's account, then Google's own screen listing its Drive. Both
// come from Google's scripts, loaded the first time they're needed. The
// permission Google gives is short-lived and goes to HQ only to check this one
// file; HQ keeps none.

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
  /** The file's address in Drive. */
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
    Document: { URL: string };
    Feature: { SUPPORT_DRIVES: string };
    ViewId: { DOCS: string };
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
const TITLE = "Choose a file to share with the chapter";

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

/** Opens Google's sign-in with `account` suggested, then its file picker. */
export async function pickFromDrive(
  setup: PickerSetup,
  account: string,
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
    const view = new picker.DocsView(picker.ViewId.DOCS);
    view.setIncludeFolders(false);
    view.setSelectFolderEnabled(false);
    view.setEnableDrives(true);
    new picker.PickerBuilder()
      .addView(view)
      .enableFeature(picker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(token)
      // The project's number is the start of its OAuth client's id; drive.file
      // gives the picked file to the project it names.
      .setAppId(setup.clientId.split("-")[0]!)
      .setTitle(TITLE)
      .setCallback((data) => {
        const action = data[picker.Response.ACTION];
        if (action === picker.Action.PICKED) {
          const docs = data[picker.Response.DOCUMENTS] as Doc[];
          const url = docs[0]?.[picker.Document.URL];
          resolve(
            url
              ? { picked: { accessToken: token, url } }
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
