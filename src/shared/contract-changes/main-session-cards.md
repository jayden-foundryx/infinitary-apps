# Cards in the main sessions

Every card stands in one main session, and a reply on it may go there (`docs/main-sessions.md`, "Cards").
The new request `inf:main-sessions:card-reply` sends the captain's reply on a card, with its notes, picks and attachments, to the session the card stands in, and answers with that session's id.
A session's summary gains the optional `takesCards`, a captain entry the optional `about` and `passed`, and a card entry the optional `lifecycleId`.
A home from before has no `takesCards` in its summaries, so a view sends the reply to the card's author with `inf:cards:reply`, as before.
A view from before never asks the new request and drops the new fields, and its replies go on reaching the author.
