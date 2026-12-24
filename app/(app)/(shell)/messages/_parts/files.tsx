import { File, Image as Picture } from "lucide-react";
import { DropOnChat, FilesAboveBox } from "../files/adding";
import { DOCUMENTS, filesSay } from "../files/choose";
import { FilesInChat, isFile, isPhoto, PhotosInChat } from "../files/in-chat";
import { PHOTOS, pick } from "../files/pick";
import { filesOf, holdsSend, waitingIn } from "../files/waiting";
import type { ScreenPart } from "../part";

/** Photos and files in a message. */
export default {
  start: (model) => () => filesOf(model).stop(),
  plus: [
    { order: 10, label: "Photos", icon: Picture, accept: PHOTOS },
    { order: 20, label: "File", icon: File, accept: DOCUMENTS },
  ].map(({ accept, ...one }) => ({
    ...one,
    choose: ({ chat, model }) =>
      pick(accept, (files) => void filesOf(model).add(chat.chatId, files)),
  })),
  AboveBox: FilesAboveBox,
  OverMessages: DropOnChat,
  holdsSend: ({ chat, model }) => holdsSend(model.state, chat.chatId),
  sendsWith({ chat, model }) {
    const ready = waitingIn(model.state, chat.chatId).items.filter(
      (item) => item.state === "ready",
    );
    return ready.length > 0 ? { files: ready.map((item) => item.id) } : null;
  },
  afterSend: ({ chat, model }) => filesOf(model).sent(chat.chatId),
  holds: [
    {
      order: 10,
      place: "above",
      has: (message) => message.files.some(isPhoto),
      Show: PhotosInChat,
    },
    {
      order: 20,
      place: "above",
      has: (message) => message.files.some(isFile),
      Show: FilesInChat,
    },
  ],
  says({ text, files }) {
    if (text.trim()) return null;
    return filesSay(
      files.filter(isPhoto).length,
      files.find(isFile)?.name ?? null,
    );
  },
} satisfies ScreenPart as ScreenPart;
