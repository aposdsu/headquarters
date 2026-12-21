# Waiting list

- Waiting list: the chapter's waiting-list rows (`waitlistAskFirst`, `waitlistHoldHours`, `wakingHoursStart`, `wakingHoursEnd`) are shared by the whole run, so only `acceptance/waiting-list.alone.spec.ts` changes them and puts them back; every other spec leaves "ask me first" off. Members join in order through the real action, one second apart in Vitest (the clock is pinned), so the order is never a tie. Hold times are asserted in UTC beside the Pacific wall-clock time (February is UTC-8).
