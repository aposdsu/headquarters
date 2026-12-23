# Starting a term

- HQ starts only a term it recorded as one to carry: one added with `start-a-term` on for everyone, or one not yet begun nor current whose box was ticked when the switch was turned on. A test that expects a start adds the term through `createTerm` or turns the switch on through its save action; setting the switch's row by hand records nothing.
- Turning the switch on records, for good, what HQ does with every term there. A spec that turns it on puts the `term_starts` rows and the term-start jobs back as it found them.
- The end-to-end run has every switch on, so a term a spec adds through the app can start: one dated to include today starts when it's saved, takes the current mark and copies last term's records, which every other spec shares. A spec that isn't testing this inserts its terms straight into the database.
