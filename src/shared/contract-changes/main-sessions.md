# Main sessions

A project's main session is the captain's own conversation about it, and a general one serves work with no project (`docs/main-sessions.md`).
The new requests are `inf:main-sessions:list`, `inf:main-sessions:read`, `inf:main-sessions:send`, `inf:main-sessions:mark-read` and `inf:main-sessions:stop`, and the new push `inf:main-sessions` carries one session's summary with the entries to add or to replace by id.
A home from before refuses the requests and never sends the push, so a view that finds them refused keeps the first mate's own conversation.
A view from before never asks and ignores the push.
