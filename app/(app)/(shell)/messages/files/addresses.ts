import { useEffect } from "react";
import { toast } from "sonner";
import { leaveFor } from "@/lib/leave";
import type { FileView } from "@/lib/messages/shapes";
import { now } from "@/server/clock";
import { useMessages, useModel } from "../context";
import type { MessagesModel, State } from "../model";
import { knownFile } from "./known";
import { NOT_DOWNLOADED } from "./tile";

// A photo's or file's addresses. The service signs them for some hours, so ones
// that have ended are asked for again.

type Addresses = FileView["addresses"];
const KEPT = "file addresses";
const none = {};
const freshIn = (state: State) =>
  (state.kept[KEPT] ?? none) as Readonly<Record<string, Addresses>>;

/** This long before they end, new ones are asked for. */
const AHEAD_MS = 5 * 60_000;
/** Those asked for together go in one question, at most this many. */
const TOGETHER_MS = 50;
const MOST = 100;

type Asking = Map<string, ((answer: Addresses | undefined) => void)[]>;
const asking = new WeakMap<MessagesModel, Map<string, Asking>>();

async function askNow(model: MessagesModel, chatId: string, files: Asking) {
  const ids = [...files.keys()];
  for (let i = 0; i < ids.length; i += MOST) {
    const fileIds = ids.slice(i, i + MOST);
    const answer = await model.ask({ type: "links", chatId, fileIds });
    const found =
      answer?.type === "links"
        ? Object.fromEntries(
            answer.files.map(({ id, addresses }) => [id, addresses]),
          )
        : null;
    if (found) model.keep(KEPT, { ...freshIn(model.state), ...found });
    for (const id of fileIds)
      for (const tell of files.get(id)!) tell(found?.[id]);
  }
}

/** New addresses for one: null once it's no longer available, undefined without an answer. */
export function freshAddresses(
  model: MessagesModel,
  chatId: string,
  fileId: string,
): Promise<Addresses | undefined> {
  const chats = asking.get(model) ?? new Map<string, Asking>();
  asking.set(model, chats);
  let files = chats.get(chatId);
  if (!files) {
    const together: Asking = new Map();
    files = together;
    chats.set(chatId, together);
    setTimeout(() => {
      chats.delete(chatId);
      void askNow(model, chatId, together);
    }, TOGETHER_MS);
  }
  return new Promise((resolve) => {
    files.set(fileId, [...(files.get(fileId) ?? []), resolve]);
  });
}

/** The newest of what came with the message and what was asked for since. */
export function useAddresses(
  chatId: string,
  { id, addresses: came }: FileView,
  /** It asks before they end, for one that's opened by a link. */
  ahead = false,
): Addresses {
  const { model } = useMessages();
  const fresh = useModel((state) => freshIn(state)[id]);
  // This page's own copy, let go since: like one whose address has ended.
  const given =
    came?.until === Number.MAX_SAFE_INTEGER && !knownFile(id)
      ? { ...came, until: 0 }
      : came;
  const addresses =
    given === null || fresh === null
      ? null
      : fresh && fresh.until > given.until
        ? fresh
        : given;
  const until = addresses?.until;
  const isOpen = useModel((state) => state.connection.is === "open");
  useEffect(() => {
    // One of this page's own has no end.
    if (!ahead || !isOpen || !until || until === Number.MAX_SAFE_INTEGER)
      return;
    const left = until - AHEAD_MS - now().getTime();
    const timer = setTimeout(
      () => void freshAddresses(model, chatId, id),
      Math.max(0, left),
    );
    return () => clearTimeout(timer);
  }, [ahead, isOpen, until, model, chatId, id]);
  return addresses;
}

/**
 * Saves one to the device. It's asked for first: a page can't tell that a
 * download failed, and one that isn't there would open in this page's place.
 */
export async function saveToDevice(
  model: MessagesModel,
  chatId: string,
  fileId: string,
): Promise<boolean> {
  const addresses = await freshAddresses(model, chatId, fileId);
  if (!addresses) {
    toast.error(NOT_DOWNLOADED);
    return false;
  }
  // The page stays, so nothing typed on it is lost.
  leaveFor(() => window.location.assign(model.fileUrl(addresses.download)));
  return true;
}
