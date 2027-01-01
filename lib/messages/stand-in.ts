// A messages service that answers from memory, for building and testing screens
// and HQ's side without the real one. It keeps to the same contract, asks the
// same `may` and checks the same signatures. It does what every chat needs:
// lists, opening, older messages, sending and reading, reacting to a message, polls,
// editing or deleting your own, replying, pinning a message, searching a chat and
// listing its links, arranging your own list, and HQ's calls about reports. Any other command is refused.
//
// It never goes to the live site: screens reach it through load-stand-in.ts.

export { STAND_IN_SECRETS } from "./stand-in/stand-in-secrets.ts";
export {
  type Behavior,
  type CallBehavior,
  type StandIn,
} from "./stand-in/stand-in-types.ts";
export { createStandIn } from "./stand-in/create-stand-in.ts";

export { CHATS, MEMBERS } from "./stand-in-chats.ts";
