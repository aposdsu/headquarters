import { afterEach, expect, it, vi } from "vitest";
import { pickFolder, pickFromDrive, pickMinutes } from "@/lib/google-picker.ts";

// A view that shows shared drives shows nothing else, so the picker needs one
// for the person's own files and one for shared drives.

const setup = {
  clientId: "123-hq.apps.example.test",
  apiScript: "https://google.example.test/api.js",
  signInScript: "https://google.example.test/sign-in.js",
};

class DocsView {
  drives = false;
  folders = false;
  constructor(readonly lists: string) {}
  setIncludeFolders() {}
  setSelectFolderEnabled(on: boolean) {
    this.folders = on;
  }
  setEnableDrives(on: boolean) {
    this.drives = on;
  }
}

/** Google's scripts, whose picker is closed at once. Answers the views it was given. */
function google() {
  const views: DocsView[] = [];
  let close = (_: object) => {};
  const builder = {
    addView: (view: DocsView) => (views.push(view), builder),
    enableFeature: () => builder,
    setOAuthToken: () => builder,
    setAppId: () => builder,
    setTitle: () => builder,
    setCallback: (callback: typeof close) => ((close = callback), builder),
    build: () => ({ setVisible: () => close({ action: "cancel" }) }),
  };
  vi.stubGlobal("document", {
    createElement: () => ({}),
    head: { append: (script: { onload: () => void }) => script.onload() },
  });
  vi.stubGlobal("window", {
    gapi: { load: (_: string, loaded: () => void) => loaded() },
    google: {
      accounts: {
        oauth2: {
          initTokenClient: (options: {
            callback: (given: object) => void;
          }) => ({
            requestAccessToken: () =>
              options.callback({ access_token: "made-up" }),
          }),
        },
      },
      picker: {
        Action: { PICKED: "picked" },
        Response: { ACTION: "action", DOCUMENTS: "docs" },
        Document: { ID: "id", URL: "url" },
        Feature: { SUPPORT_DRIVES: "sdr" },
        ViewId: { DOCS: "all", DOCUMENTS: "documents", FOLDERS: "folders" },
        DocsView,
        PickerBuilder: function () {
          return builder;
        },
      },
    },
  });
  return views;
}

afterEach(() => vi.unstubAllGlobals());

it.each([
  ["a file", pickFromDrive, "all", false],
  ["the minutes", pickMinutes, "documents", false],
  ["a folder", pickFolder, "folders", true],
])(
  "lists the person's own files and shared drives when they choose %s",
  async (_, pick, lists, folders) => {
    const views = google();
    expect(await pick(setup, "files@example.test")).toEqual({
      picked: null,
      why: "closed",
    });
    expect(views).toEqual([
      expect.objectContaining({ lists, folders, drives: false }),
      expect.objectContaining({ lists, folders, drives: true }),
    ]);
  },
);
