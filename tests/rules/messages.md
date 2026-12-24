# Messages

- Test HQ against the stand-in service (`lib/messages/stand-in.ts`), stubbed in as `fetch`, and assert on what it `held` after the outbox is carried out, because that's what members get, however HQ gets it there.
- Compare the whole answers when a chat can't be started for different reasons, because a difference in any of them tells a member why.
- Give message text, report notes and closing notes a marker of their own and check no audit entry or console line holds one, because a report is the one place HQ keeps them.
- Live end-to-end tests (`messages-live`) run HQ against the messages service on the same computer and make members and chats known to it with `acceptance/messages-live-helpers.ts`, because a test run has no queue service to deliver what HQ queues for it.
- A feature that shows or counts a person or what they wrote (a list, a preview, search, typing, who's online, a push) is tested with a block in place, both ways round, because each one is a new way to show what was blocked or to tell someone they were.
- A block hides what that person wrote and that they did something, never what belongs to the whole group (its name, photo and description, whoever set them) or who is in it, because whoever blocked them still has to know the group by the name everyone else uses.
- A test of what Messages does at computer width allows for the bar: find the open window as the region named Messages that has a Close button (Privacy settings has a region of that name too), and use a width under 1024px to reach the page from a profile's Message button.
