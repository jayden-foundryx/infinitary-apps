# Main sessions

A main session is where the captain discusses a product, weighs ideas and tries things out before any of it is work for the crew.
Every project has one, a project being a product that may hold several repositories, and a general one serves ideas with no project.
When something is ready the session hands it to the first mate, which files the tasks, orders them and runs the crew in the background; what comes of them returns to the same conversation.

`src/core/mainSession/` owns it: `mainSessions.ts` is the service, `conversation.ts` one running conversation, `store.ts` the only writer of its tables, `preset.ts` its role on the session seam, and `mainSessionTools.ts` what its model can do.
Its shapes are `src/shared/mainSession.ts` and its requests `src/shared/channels/mainSessions.ts`.

## The conversation

A session exists from the moment its project does and saves nothing until the captain first writes to it.
An archived project and the personal workspace have none.
The record is a list of entries in the order they happened: the captain's messages, the session's replies, handovers, results, and references to cards.
A reply is prose, saved as it is written, and one still being written when the app quits is closed as it stands at the next start.
Nothing prunes the record; only the Settings purge (`inf:retention:purge`) removes it, with the transcripts and scratch copies.

A view reads it a page at a time (`inf:main-sessions:read`), and `inf:main-sessions` pushes the entries that changed with the session's summary.
Unread counts what the session wrote since the captain last looked; the captain's own messages are read as they are sent.

## A turn

Each session has a lane of its own in the durable inbox (`docs/inbox.md`), named `main-session-<id>`.
The captain's message is saved to the record and the lane together, so neither a quit nor a failed turn loses it.
A message sent while a turn runs steers it; one the turn never read gets a turn of its own.
Results wait for the running turn to end and open the next.

A turn the provider fails keeps its messages and tries again on the inbox's own schedule, and the session shows `paused` with the reason.
Writing again tries at once.
Stop ends the reply being written, keeps what it said and does not answer the same message again.

The session runs on the first mate's model and account, at high thinking and with longer time limits, since a discussion reads more than a dispatch does (`preset.ts`).
While that account cannot serve, messages wait.
Changing the first mate's model opens the conversation on the new one at its next turn.
Each backend keeps its own transcript, so a model that does not hold the conversation is first told its recent entries.

## What it is told

`mainSessionPrompt` (`src/core/prompts/mainSession.ts`) names the project, its repositories by folder and the session's scratch folder, how to talk, when to hand work over, and what a result is.
It is stamped with a contract version of its own, apart from the first mate's.

## What it can reach

It reads every repository of its project where it stands on this computer; one that stands only on another computer is named as unreadable.
The general session names no repository.
It has the backend's coding tools under the captain's approval mode, and three of its own:

- `hand_over` gives work to the first mate.
- `scratch_copy` makes a copy of a repository to try things in.
- `handed_over` lists what it handed over with where each task stands, and reads a whole report.

A scratch copy is a clone under `main-session-scratch/<id>/copies` in the app's data folder with no remote, so nothing in it can merge or be pushed by name.
Copies stay on the computer that made them when the home moves (`docs/devices.md`).
That it writes only there is an instruction, not a fence: under Full access its shell can reach what the captain's can.

## Handing over

`hand_over` takes a kind (`change`, `validate`, `answer` or `deploy`), a title, a goal, what the conversation settled, the repositories, and the ids of the captain's messages that ask for the work.
The host reads those messages from its own record and refuses an id that is not the captain's in this conversation.
A project with several repositories must name which.

The first mate receives the captain's words as their message, verbatim, with the session's fields beneath it as a note (`handoverNote`, `src/core/orchestrator/handoverNote.ts`).
Its authority for the turn reads only the message, so what a session writes is never the captain's consent, approval or direction.
The session does choose which of the captain's messages ride, and the note says where they came from.

The first mate files one task for each repository and links them.
A task belongs to a handover when the first mate files or starts it for that message, and one that replaces it takes its place.
A `deploy` handover reaches the first mate as an operation, never a code change.

### A bug

A bug goes in two steps.
A `validate` handover has a crewmate reproduce it and find the cause under a read-only constraint.
Its findings return, the session tells the captain, and the captain answers.
Only then can a `change` name it with `validated_by`: the host refuses until the validation has come back finished and the handover carries a message the captain sent after that.
Whether that message agrees is the session's to judge; the first mate gives the fix the validation as its basis (`docs/delivery-rigor.md`).

## What comes back

- **A result.**
  When a task closes, or a validation or question reports finished, the session gets one result: an entry, and a turn that tells the captain what came of it.
  A close after such a report adds nothing.
- **A card.**
  A card on a handed-over task is one `card` entry that names it.
  The card stays the task's, and the captain answers it there.

Results are read from the task record, so one that closed while the app was off is told at the next start, once.
When every task of a handover is closed and told, the handover is settled; a task reopened after that is not told again.
