# Deploys have a runbook

The captain asked for a dedicated deploy agent that knows how each project reaches each server, by any method, with production always waiting for their own final confirm.
The Deploys runbook gives the First Mate one guide, read when an ask, a wake or a task is about a deploy: a fresh operation task per deploy with the `deploy` skill, a start only on the captain's ask, and no yes of any kind passed on for production.
Each rule's one home is that guide or the `deploy` skill; what the app refuses is said by its own refusals (`docs/deploys.md`).
The First Mate's prompt gains the guide's one retrieval line; the guide itself is read on demand.
No served sentence is removed or altered.
