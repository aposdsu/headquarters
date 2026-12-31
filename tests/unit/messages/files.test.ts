import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { freshAddresses } from "@/app/(app)/(shell)/messages/files/addresses";
import {
  filesSay,
  make,
  sorted,
} from "@/app/(app)/(shell)/messages/files/choose";
import {
  createWaiting,
  holdsSend,
  waitingIn,
} from "@/app/(app)/(shell)/messages/files/waiting";
import {
  createModel,
  type Asked,
  type MessagesModel,
} from "@/app/(app)/(shell)/messages/model";
import type { CommandOf, MessagesEvent } from "@/lib/messages/contract";

// What a tab does with photos and files before a message goes, without a
// service or a browser: files only, because a photo is drawn by the browser.

const CHAT = "0b8e4a52-0000-4000-8000-000000000001";
const pdf = (name = "notes.pdf", size = 20) =>
  new File([new Uint8Array(size)], name, { type: "application/pdf" });

type Attach = Omit<CommandOf<"attach">, "requestId">;

/** Uploads that wait for the test to end them. */
let uploads: Upload[] = [];
class Upload {
  upload: { onprogress?: (e: { loaded: number }) => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  status = 0;
  type = "";
  address = "";
  open(_: string, address: string) {
    this.address = address;
  }
  setRequestHeader(_: string, type: string) {
    this.type = type;
  }
  send() {
    uploads.push(this);
  }
  abort() {
    this.onabort?.();
  }
  end(status: number) {
    this.status = status;
    this.onload?.();
  }
}

beforeEach(() => {
  uploads = [];
  vi.stubGlobal("XMLHttpRequest", Upload);
});
afterEach(() => vi.unstubAllGlobals());

/** Gives every file a place, unless the test answers in its own way. */
function begin(
  answer: (command: Attach) => object | null = ({ files }) => ({
    type: "attached",
    requestId: CHAT,
    files: files.map(({ id }) => ({
      id,
      put: `https://service.test/${id}`,
      putSmall: null,
      until: 0,
    })),
  }),
) {
  const model = createModel();
  const asked: Attach[] = [];
  const ask = vi.spyOn(model, "ask").mockImplementation(async (command) => {
    asked.push(command as Asked as Attach);
    return answer(command as Asked as Attach) as MessagesEvent | null;
  });
  const files = createWaiting(model);
  const waiting = () => waitingIn(model.state, CHAT);
  return { model, asked, ask, files, waiting };
}
const settle = () => new Promise((resolve) => setTimeout(resolve));

describe("choosing", () => {
  it("leaves out only what can't be sent, and says why for each", () => {
    const { chosen, says } = sorted(
      [pdf("Report.pdf", 14 * 1024 * 1024), new File(["x"], "clip.mov"), pdf()],
      10,
    );
    expect(chosen.map(({ file }) => file.name)).toEqual(["notes.pdf"]);
    expect(says).toEqual([
      "Report.pdf is 14 MB. Files can be up to 10 MB.",
      "The app can't send clip.mov. You can send photos, PDFs, and Word, Excel and PowerPoint files.",
    ]);
  });

  it("knows a Word file by its name on a computer that gives it no type", () => {
    const { chosen } = sorted([new File(["PK"], "Plan.DOCX")], 10);
    expect(chosen[0]).toMatchObject({
      kind: "file",
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    });
  });

  it("counts what's already there towards the 10", () => {
    const { chosen, says } = sorted([pdf("a.pdf"), pdf("b.pdf")], 1);
    expect(chosen).toHaveLength(1);
    expect(says).toEqual([
      "You can send up to 10 at a time, so 1 was left out.",
    ]);
  });

  it("calls a message by its photos first", () => {
    expect(filesSay(1, "a.pdf")).toBe("Photo");
    expect(filesSay(3, null)).toBe("3 photos");
    expect(filesSay(0, "a.pdf")).toBe("a.pdf");
    expect(filesSay(0, null)).toBeNull();
  });
});

describe("a long name", () => {
  it("keeps its end, and never half of an emoji", async () => {
    const name = `${"a".repeat(50)}😀${"b".repeat(195)}.pdf`;
    const [chosen] = sorted([pdf(name)], 1).chosen;
    const made = await make(chosen!);
    // 200 from the end is in the middle of the emoji.
    expect(made).toMatchObject({ about: { name: `${"b".repeat(195)}.pdf` } });
  });
});

describe("uploading", () => {
  it("holds Send until every file is there, and sends the type it was signed for", async () => {
    const { model, files, waiting } = begin();
    await files.add(CHAT, [pdf("a.pdf"), pdf("b.pdf")]);
    expect(uploads.map(({ type }) => type)).toEqual([
      "application/pdf",
      "application/pdf",
    ]);
    uploads[0]!.end(200);
    await settle();
    expect(holdsSend(model.state, CHAT)).toBe(true);
    uploads[1]!.end(200);
    await settle();
    expect(holdsSend(model.state, CHAT)).toBe(false);
    expect(waiting().items.map(({ state }) => state)).toEqual([
      "ready",
      "ready",
    ]);
  });

  it("tries a failed one again under a new id, in place of the old one's", async () => {
    const { asked, files, waiting } = begin();
    await files.add(CHAT, [pdf()]);
    const first = waiting().items[0]!;
    uploads[0]!.end(409);
    await settle();
    expect(waiting().items[0]!.state).toBe("failed");
    await files.again(CHAT, first.key);
    const [again] = asked[1]!.files;
    expect(again!.insteadOf).toBe(first.id);
    expect(again!.id).not.toBe(first.id);
    expect(waiting().items[0]!.id).toBe(again!.id);
    uploads[1]!.end(200);
    await settle();
    expect(waiting().items[0]!.state).toBe("ready");
  });

  it("keeps one that got no answer, to try again without an old place", async () => {
    const { asked, ask, files, waiting } = begin();
    ask.mockResolvedValueOnce(null);
    await files.add(CHAT, [pdf()]);
    expect(waiting().items[0]!.state).toBe("failed");
    await files.again(CHAT, waiting().items[0]!.key);
    expect(asked[0]!.files[0]!.insteadOf).toBeUndefined();
  });

  it("takes off only the new ones when the space is full", async () => {
    const { ask, files, waiting } = begin();
    await files.add(CHAT, [pdf("a.pdf")]);
    ask.mockResolvedValueOnce({
      type: "refused",
      requestId: CHAT,
      why: "space-full",
    } as MessagesEvent);
    await files.add(CHAT, [pdf("b.pdf")]);
    expect(waiting().items.map(({ name }) => name)).toEqual(["a.pdf"]);
    expect(waiting().refused?.why).toBe("space-full");
  });

  it("stops the upload of one that's taken off, and it stays off", async () => {
    const { files, waiting } = begin();
    await files.add(CHAT, [pdf()]);
    files.remove(CHAT, waiting().items[0]!.key);
    await settle();
    expect(waiting().items).toEqual([]);
  });

  it("leaves what was on its way when the page went to be tried again", async () => {
    const { files, waiting } = begin();
    await files.add(CHAT, [pdf()]);
    files.stop();
    await settle();
    expect(waiting().items[0]!.state).toBe("failed");
  });
});

describe("addresses that ended", () => {
  it("are asked for in one question, and one that's gone says so", async () => {
    const model: MessagesModel = createModel();
    const addresses = { full: "/a", small: null, download: "/a?d", until: 9 };
    const ask = vi.spyOn(model, "ask").mockResolvedValue({
      type: "links",
      requestId: CHAT,
      files: [
        { id: "a", addresses },
        { id: "b", addresses: null },
      ],
    });
    const [a, b, c] = await Promise.all(
      ["a", "b", "c"].map((id) => freshAddresses(model, CHAT, id)),
    );
    expect(ask).toHaveBeenCalledTimes(1);
    expect(a).toEqual(addresses);
    expect(b).toBeNull();
    expect(c).toBeUndefined();
  });
});
