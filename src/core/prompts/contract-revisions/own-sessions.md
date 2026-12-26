# A session is one the captain makes

A main session is a conversation the captain makes over repositories they choose, no longer one a project has (`docs/main-sessions.md`).

The notes that name a session, on a handover, on passed-on words and on a merge held by them, now give the session's own name: `the main session "Checkout issues"`, where they gave a project's.
The main session's own prompt names no repository: a `[repositories]` message lists them on the first turn after its model opens and again after they change, so the conversation outlives a change.
It gains one tool, `offer_session`, which puts a button under its reply that opens New session filled in; only the captain makes the session.

The first mate's and the crewmates' fixed context does not grow: their prompts and tools are unchanged.
