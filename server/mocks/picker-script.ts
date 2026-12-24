// What a page loads in place of Google's two scripts, for signing in to pick a
// file and for the file picker. Plain JavaScript, as it goes to the browser as
// it is. Its windows look nothing like Google's, so nobody takes one for the
// other. Each can also be blocked, closed, or never answer, as Google's can.

export const PICKER_SCRIPT = `
(() => {
  const FOLDER = "application/vnd.google-apps.folder";
  const google = (window.google = window.google || {});
  const gapi = (window.gapi = window.gapi || {});

  async function ask(what, body) {
    const answer = await fetch("/test/mocks/picker", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ what, ...body }),
    });
    if (!answer.ok) throw new Error(await answer.text());
    return answer.json();
  }

  function make(tag, text, style) {
    const element = document.createElement(tag);
    if (text) element.textContent = text;
    if (style) element.style.cssText = style;
    return element;
  }

  // Opens over whatever is there. The page behind never hears what's done in
  // it, as with a window of Google's own.
  function open(title, onClose) {
    const box = make("dialog", "", "pointer-events:auto;margin:auto;width:min(28rem,90vw);max-height:80vh;overflow:auto;padding:1rem;border:2px dashed #000;background:#fff;color:#000;font:16px/1.5 sans-serif");
    box.setAttribute("aria-label", title);
    for (const name of ["pointerdown", "mousedown", "click", "focusin", "focusout", "keydown"])
      box.addEventListener(name, (event) => event.stopPropagation());
    const heading = make("h2", title, "font-weight:bold");
    const says = make("p", "This is a mock, not Google.");
    const problem = make("p", "", "color:#a00");
    problem.setAttribute("role", "alert");
    const content = make("div", "", "display:flex;flex-direction:column;gap:.5rem;margin:1rem 0");
    const buttons = make("div", "", "display:flex;flex-wrap:wrap;gap:.5rem");
    box.append(heading, says, content, problem, buttons);
    const close = () => { box.close(); box.remove(); };
    const button = (text, act, where = buttons) => {
      const one = make("button", text, "border:1px solid #000;padding:.25rem .75rem;text-align:left");
      one.type = "button";
      one.onclick = async () => {
        problem.textContent = "";
        try { await act(); } catch (error) { problem.textContent = error.message; }
      };
      where.append(one);
      return one;
    };
    box.addEventListener("cancel", (event) => { event.preventDefault(); close(); onClose(); });
    document.body.append(box);
    box.showModal();
    return { content, button, close, problem };
  }

  google.accounts = google.accounts || {};
  google.accounts.oauth2 = {
    initTokenClient: (options) => ({
      requestAccessToken() {
        const failed = (type) => options.error_callback && options.error_callback({ type });
        const box = open("Mock sign-in", () => failed("popup_closed"));
        const label = make("label", "Made-up account", "display:flex;flex-direction:column");
        const email = make("input", "", "border:1px solid #000;padding:.25rem");
        email.type = "email";
        email.value = options.hint || "";
        label.append(email);
        box.content.append(label);
        box.button("Sign in", async () => {
          const given = await ask("sign-in", {
            clientId: options.client_id, scope: options.scope, email: email.value,
          });
          box.close();
          options.callback(given);
        });
        box.button("Close the window", () => { box.close(); failed("popup_closed"); });
        box.button("Be blocked by the browser", () => { box.close(); failed("popup_failed_to_open"); });
        box.button("Never answer", box.close);
      },
    }),
  };

  // Google's own values, which HQ passes back without reading them.
  const LISTS = { all: "DOCS", documents: "DOCUMENTS", folders: "FOLDERS" };

  class DocsView {
    constructor(id = "all") { this.id = id; }
    setIncludeFolders() { return this; }
    setSelectFolderEnabled(on) { this.folders = on; return this; }
    setEnableDrives(on) { this.drives = on; return this; }
  }
  class PickerBuilder {
    constructor() { this.views = []; this.title = "Mock file picker"; }
    addView(view) { this.views.push(view); return this; }
    enableFeature(feature) { this.drives = this.drives || feature === "sdr"; return this; }
    setOAuthToken(token) { this.token = token; return this; }
    setAppId(appId) { this.appId = appId; return this; }
    setTitle(title) { this.title = title; return this; }
    setCallback(callback) { this.callback = callback; return this; }
    build() {
      return { setVisible: (visible) => { if (visible) void show(this); } };
    }
  }

  async function show({ views, title, token, appId, drives, callback }) {
    const cancel = () => callback({ action: "cancel" });
    const box = open(title, cancel);
    box.button("Cancel", () => { box.close(); cancel(); });
    box.button("Never answer", box.close);
    try {
      for (const view of views) {
        // A view of the shared drives shows nothing else, and any other view
        // leaves them out.
        const files = (await ask("list", { token, lists: LISTS[view.id] })).filter(
          (file) => (file.driveId !== null) === !!(view.drives && drives),
        );
        const heading = make("h3", view.drives ? "Shared drives" : "Google Drive", "font-weight:bold");
        box.content.append(heading);
        if (files.length === 0) box.content.append(make("p", "Nothing here."));
        for (const file of files) {
          const choice = box.button(file.name, async () => {
            const picked = await ask("pick", { token, appId, id: file.id });
            box.close();
            callback({ action: "picked", docs: [picked] });
          }, box.content);
          choice.disabled = file.mimeType === FOLDER && !view.folders;
        }
      }
    } catch (error) {
      box.problem.textContent = error.message;
    }
  }

  gapi.load = (name, loaded) => {
    google.picker = {
      Action: { PICKED: "picked", CANCEL: "cancel" },
      Response: { ACTION: "action", DOCUMENTS: "docs" },
      Document: { ID: "id", NAME: "name", MIME_TYPE: "mimeType", URL: "url" },
      Feature: { SUPPORT_DRIVES: "sdr" },
      ViewId: { DOCS: "all", DOCUMENTS: "documents", FOLDERS: "folders" },
      DocsView,
      PickerBuilder,
    };
    setTimeout(loaded, 0);
  };
})();
`;
