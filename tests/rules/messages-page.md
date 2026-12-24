# Messages page

- Page behavior is tested on `/test/components/messages`, the whole page on a stand-in service with made-up people and no sign-in, because a test can then choose the chat, the moment (slow, failed, offline and so on) and what arrives.
- A `messages-test` event on the window makes things happen there (a message arriving, going offline, an answer to waiting sends); a feature that plugs into the page adds to it rather than adding another way in.
- The made-up chats and their words are shared by these tests, so a feature that adds made-up content keeps the existing chats' newest messages, order and unread counts.
- At the moment `older-slow`, each answer to a request for older messages waits for a `messages-test` event `{ kind: "answer" }`, so a test can see the loading line and the reader's place before and after without racing a timer.
- A signed-in test that needs a chat or a member to write to goes in `messages-live.spec.ts`, because signed-in Messages shows made-up chats only in runs without the messages service, and the merge queue runs with it.
