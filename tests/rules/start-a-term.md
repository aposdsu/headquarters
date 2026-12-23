# Starting a term

- HQ starts only a term that has a start record, made when it's added with `start-a-term` on for everyone. A test that expects a start adds the term through `createTerm`; one that inserts a term row gets a term HQ never starts.
- The end-to-end run has every switch on, so a term a spec adds through the app can start: one dated to include today starts when it's saved, takes the current mark and copies last term's records, which every other spec shares. A spec that isn't testing this inserts its terms straight into the database.
