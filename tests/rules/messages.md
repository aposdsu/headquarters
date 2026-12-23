# Messages

- Test HQ against the stand-in service (`lib/messages/stand-in.ts`), stubbed in as `fetch`, and assert on what it `held` after the outbox is carried out, because that's what members get, however HQ gets it there.
- Compare the whole answers when a chat can't be started for different reasons, because a difference in any of them tells a member why.
- Live end-to-end tests (`messages-live`) run HQ against the messages service on the same computer and make members and chats known to it with `acceptance/messages-live-helpers.ts`, because a test run has no queue service to deliver what HQ queues for it.
