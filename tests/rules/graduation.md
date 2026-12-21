# Graduation

- Graduation order: the chapter has one, shared by the whole run, so an end-to-end test that reads or sets it holds the `graduation-order` database lock and puts back what it found (`holdOrder` in `acceptance/graduation.spec.ts`; move it to a helper file if a second spec needs it).
