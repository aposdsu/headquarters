# Messages

- Test HQ against the stand-in service (`lib/messages/stand-in.ts`), stubbed in as `fetch`, and assert on what it `held` after the outbox is carried out, because that's what members get, however HQ gets it there.
- Compare the whole answers when a chat can't be started for different reasons, because a difference in any of them tells a member why.
- Give message text, report notes and closing notes a marker of their own and check no audit entry or console line holds one, because a report is the one place HQ keeps them.
