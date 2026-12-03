# Ready for a phone app, without building its API now

- **Status:** Proposed
- **Decided by:** tech lead, in the plan review
- **Date:** 2026-12-02

## In plain English

The brief asked for every feature to go through an API that a future phone app could call. The phone app is parked in Later, and January 1 is four weeks away, so building and testing a second way into every feature now would cost time the launch needs. Instead, every feature is built in one server-side layer that the web app uses today. When the phone app is built, its API is a thin layer on top of the same code, and nothing has to be rewritten.

## Context

- The React Native (Expo) app is in Later. The brief says the web app should be ready for it.
- Next.js lets pages and forms call server code directly (Server Components and Server Actions). A separate API for every feature would double the endpoints to build, secure and test.
- Better Auth has a bearer-token plugin and an Expo integration, so sign-in from a phone app can be added later without changing how accounts work.

## Decision

- Every action lives in one server-side function that takes who is asking and what they sent, checks the input, checks permission, and does the work in one transaction. Examples: `signUpForEvent(member, input)`, `closeEvent(member, input)`.
- Pages, Server Actions and route handlers only call these functions. They hold no business rules of their own.
- Inputs and outputs are described with zod schemas next to each function, so a later API can reuse them as its contract.
- No public REST API, API versioning or API documentation is built for launch. Route handlers exist only where something outside HQ calls in: QStash jobs, sign-in callbacks, and private calendar feeds if they're kept.
- When the phone app starts, the API is added as versioned route handlers (`/api/v1/...`) over the same functions, with Better Auth's bearer tokens.

## Consequences

- The phone app needs a short piece of API work before it starts, mostly wiring.
- Engineers must keep rules out of pages and components. The reviewer checks this, since a rule that lives in a page would be missing from the phone app later.
- The brief's requirement changes from "every feature goes through an API a phone app can call later" to "every feature is built so a phone app can use it later".

## Alternatives considered

- **Build the API first and have the web app call it.** The brief's original wording. Rejected for launch: about twice the endpoints to build and test in the busiest month, for an app that isn't scheduled yet.
