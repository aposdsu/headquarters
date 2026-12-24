# Changing messages

- Other people's changes on the test-only page are `messages-test` events `react`, `edit` and `delete` that name a message by its words now, because a test can't know its id.
- A reaction under a message is a button named by its emoji and count, with ", including you" when one is yours ("❤️ 2, including you"), so a test and a screen reader can tell yours without its colors.
