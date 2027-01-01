// What a tab knows about its member's chats, kept from what the messages
// service sends. One for a tab, whatever shows it: the page now, the small
// window later. It draws nothing, so it can be tested by itself.

export {
  type Unsent,
  type SendExtras,
  type Load,
  type Only,
  type Room,
  type State,
  type Asked,
} from "./model/model-state.ts";
export { type MessagesModel, createModel } from "./model/create-model.ts";
export { asSent, inOrder } from "./model/outgoing-message.ts";
