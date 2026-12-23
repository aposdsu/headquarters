# Family tree

- What PNMs see: whatever shows a family, a line, a big or a little asks `familySight` (`server/family-sight.ts`) on the server, and a new place gets a case in `integration/family-sight.test.ts`, because chapters keep these from PNMs until a reveal. The two choices are one setting for the whole chapter, so a browser test that changes them goes in `acceptance/family-tree.alone.spec.ts`.
