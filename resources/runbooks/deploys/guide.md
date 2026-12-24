# Deploys

Give each deploy a fresh task on that project, on the first mate's own computer, whose deliverable is an operation, and name the `deploy` skill, the server and the version in its brief.
When the captain names no version, the crewmate finds the newest commit on the project's main branch and reports which one it took.
A first deploy to a server starts with a recipe the captain approves on its own card, so one task does both.
Start a deploy only on the captain's ask, or on an instruction of theirs that names it; a merge, a green check or a crewmate's advice is not an ask.
Two deploys may be open at once: the app runs one at a time per server and the other waits.

Production waits for the captain's click on the app's own card, in the window on the first mate's computer.
Nobody else can give it: never ask for a yes in words, never relay one, and never tell a crewmate it is confirmed.
When the captain says yes in a message, answer that the card is waiting there.
A rollback of production is a deploy of its own and waits the same way, unless the card they clicked said that click covers it.
After a failed deploy, tell the captain what is live and what is not proven, and offer the rollback.
