# Deploys

A crewmate deploys a project to a server by a recipe the captain approved, and the app holds the keys, the connection and the production lock.
The method does not matter: SSH commands, a CI run, compose or the project's own scripts are all commands in the same six steps.
`Deploys` in [`../src/core/deploys/deploys.ts`](../src/core/deploys/deploys.ts) is the one owner; `DeployStore` is the only writer of its tables.

## The recipe

One recipe says how one project reaches one server (`deployRecipeSchema`, [`../src/shared/deploys.ts`](../src/shared/deploys.ts)).
It holds the server's short name, whether it is production, how to connect, the references of the secrets it needs and the commands of six steps: check, build, deploy, watch, verify and rollback.
Deploy and verify need at least one command, and any other step may be empty.
A `server` command goes through the app's own SSH connection.
A `here` command runs on the first mate's computer in a clean copy of exactly the version, made by git apart from the crewmate's working copy, with the project's git hooks off and the recipe's named secrets in its environment.
A CI deploy is a `here` command that starts the run and one that waits for it.

`{version}` stands for the full commit id being deployed.
In a rollback command `{version}` is the version left and `{previous}` the one gone back to; the steps that run after a rollback look at the version gone back to.
Only full commit ids are filled in, so no branch, tag or other name from a repository reaches a shell.
A command is one line of visible text: control, invisible and reordering characters are refused, since a card could then read as something other than what runs.

A crewmate drafts the recipe from the project's files, which are untrusted text.
It becomes one that runs only when the captain approves the card that shows it whole, and any change to it, in any field, asks again.
The approved recipe stands while a change waits.
A recipe names only secrets the captain added; a hidden app sign-in is refused at the draft and again when the secrets open.

## The queue

One deploy runs at a time per server.
Recipes that name the same machine wait for each other whatever project or name they carry; a recipe with no SSH server waits only for itself.
The next deploy goes on by itself when the one before it ends.
A task has one deploy open at a time, and only an operation task on the first mate's own computer starts one, so each deploy gets a fresh crewmate.
Closing the task ends its deploy.

## The host key

The app reads the server's host key and hangs up before it signs in.
A key the captain has not trusted, or one that differs from the trusted key, stops the deploy and raises a card with the fingerprint, and with both when it changed.
The connection that signs in later accepts only the key that deploy was prepared with.
The connection never uses the computer's SSH agent, the person's own SSH folder, a password or forwarding.

## The production lock

The app holds the lock in code, and no instruction, setting or saved decision is part of it.
A production deploy signs in nowhere, opens no secret and runs none of its recipe's commands, on the server or here, until the captain clicks its card.
The card shows the project, the exact version, the server and its host key, each command with its versions filled in, what changed since the last deploy, the rollback and whether the click covers it, the secrets by reference and the earlier deploys.

- **One click, one deploy.**
  The click covers a digest of the deploy, project, server, recipe, version, version live now, host key, commands and rollback choice.
  `gate` compares it again right before every command, and before the secrets open and after.
  A changed version, recipe, host key or command set is another deploy with its own card.
- **Once.**
  Each button's pass is random, spent once, and dropped when its card is drawn again.
  Build, deploy and rollback run once under a click; check, watch and verify may repeat until the deploy ends.
- **Only the captain's own click.**
  A press counts only from Infinitary's own window on the first mate's computer.
  A call's voice, a card's own script, the captain's command, a phone and another computer's window are refused, and the card stays up.
- **In memory.**
  The confirm is never saved, so no row in the database allows a deploy, and a restart ends every open deploy as interrupted.
- **No second name for production.**
  A recipe not marked production waits for the click as well when an approved production recipe has the same address, the same host key or any of the same secrets.
- **The secrets stay with the deploy.**
  While an approved production recipe names a secret, no other crew program receives it, not even one set to Always allowed ("Deploy connections", `secrets.md`).

A rollback of production is a deploy of its own with its own card, unless the recipe says a failed deploy may roll back and the card the captain clicked said so.
Then the same deploy may roll back once a step after the click failed.
A staging deploy runs with no confirm once its recipe and host key are approved.
Secrets still asks about a secret with no saved decision, on its own card, for staging and production alike.

Recorded decision, and what this does about it: the captain has full control from another computer's Infinitary window (`principles.md`, 2026-12-20), and a deploy card is the exception until a press there can be signed as a Secrets approval is ("Remote decisions", `secrets.md`).

## What the app cannot stop

- A push or merge that starts a production deploy in CI by itself.
  Guard that where the CI runs, such as with a protected environment.
- A key left readable in the person's own SSH folder, or a command-line tool already signed in on the computer: a crewmate's shell is unrestricted and can use either.
- A production secret before its recipe is approved, or a second copy of the same value kept under another reference.
- A same-user program that changes the app's own files, database or memory.
- What an approved command does: it runs with the server account's full rights, and a script it names is whatever that script is at the approved version.
- A command cut off at its time limit, or by ending the deploy, may still run on the server.
- A production server reached by a recipe marked staging under a different address, until its host key has been read once, or one reached only by `here` commands with secrets of its own.

## What the crewmate reads

A step's output reaches its crewmate, which is a separate and narrow path from every other use of a secret ("Deploy connections", `secrets.md`).
`DeployOutput` ([`../src/core/deploys/output.ts`](../src/core/deploys/output.ts)) takes out every value the deploy opened: as it is, with whitespace or colours between its characters, as base64 or base64url at any offset, as hex, as a web address and as JSON text writes it, and each long line of a key on its own.
It holds back the end of what was printed until no value can still be growing there, on each stream apart.
A value shorter than six characters cannot be taken out safely, so its deploy shows no printed output.
Terminal sequences and hidden characters are dropped, the newest 200,000 characters are kept in memory only, and one read answers at most 16,000.

This is incomplete protection.
A program that reverses, encrypts, compresses or splits a value prints it in a form no list covers, so give a deploy a key that can do no more than deploy.
The output is untrusted text: every read says so, and nothing in it is read for a decision.
An outcome comes from exit codes alone: a deploy is live only when verify exits 0 after a deploy step that passed.

## The crewmate's commands

They are part of the task's secrets command (`infinitary-secrets-axi`, [`../src/core/axi/deployCommands.ts`](../src/core/axi/deployCommands.ts)).

- `deploy-recipe` proposes a recipe.
- `deploy-start` asks for one deploy, or one rollback, by a full commit id.
- `deploy-run` runs one step; the crewmate names the step and never types a command.
- `deploy-output` reads from a position on.
- `deploy-status` reads the deploy, the project's recipes, the version live on each server and the past deploys.
- `deploy-end` ends the deploy.

There is no command to approve, confirm or trust.
A refusal says which held fact refused and what passes.

## What the crewmate hears

The crewmate hears once, through its task's lane, when the captain answers a recipe, a host key or a confirm, when its deploy may run, when a step ends, and when a restart ended its deploy.

## History

Each deploy keeps its project, server, version, version before it, recipe, steps, times and outcome.
The version live on a server is the newest one a verify proved.
When a later deploy changed the server and proved nothing, the status and the card name both, and a rollback goes back to the proven one.
The history holds only deploys made through the app.

## A new method

A method needs no code when its commands exit 0 only on success: write it as commands in the six steps.
Start a CI run by its commit and wait for that run's own result; a command that only starts one proves nothing.
Make verify ask the running service which version it is.
